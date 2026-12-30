const decoder = new TextDecoder()
const samplesPerMs = 16
const draftInterval = 800 * samplesPerMs

// Minimal module containing i32x4.relaxed_dot_i8x16_i7x16_add_s.
export const hasDot = WebAssembly.validate(Uint8Array.of(
  0,97,115,109,1,0,0,0,1,6,1,96,1,123,1,123,3,2,1,0,
  10,13,1,11,0,32,0,32,0,32,0,253,147,2,11
))
export function bloodFile(supported = hasDot) {
  return supported ? 'blood-stt/stt-dot' : 'blood-stt/stt'
}

export async function runtime(bytes) {
  const {instance} = await WebAssembly.instantiate(bytes, {
    env: { now: () => performance.now() / 1000 }
  })
  const x = instance.exports
  x.__wasm_call_ctors?.()
  return x
}

function copy(x, data) {
  const ptr = x.blood_alloc(data.byteLength, 16)
  if (!ptr) throw Error('Not enough memory to load this model.')
  new Uint8Array(x.memory.buffer, ptr, data.byteLength).set(new Uint8Array(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength))
  return [ptr, data.byteLength]
}

// Each runtime is owned by a dedicated worker. Dropping that worker releases
// the complete WASM heap, including the model and fixed scratch buffers.
export function blood(x, {model, vad, live = true}, partial) {
  const prefix = decoder.decode(new Uint8Array(model.buffer ?? model, model.byteOffset ?? 0, 4)) === 'GGUF'
    ? 'tell_gguf_' : 'tell_'
  const load = x[prefix+'load'], start = x[prefix+'start']
  const advance = x[prefix+'step'], cancel = x[prefix+'cancel']
  const capacity = 16384
  const output = x.blood_alloc(capacity, 16)
  const pcm = x.blood_alloc(640 * Float32Array.BYTES_PER_ELEMENT, 16)
  if (!output || !pcm) throw Error('Cannot allocate recognition buffers.')
  const weights = copy(x, model)
  const detector = copy(x, vad)
  const handle = load(...weights, ...detector, output, capacity)
  x.blood_free(...weights)
  x.blood_free(...detector)
  if (!handle) {
    const err = new Uint8Array(x.memory.buffer, output, capacity)
    throw Error(decoder.decode(err.subarray(0, err.indexOf(0))) || 'Cannot read speech model.')
  }
  const preview = live && prefix === 'tell_gguf_' ? x.tell_gguf_preview : null
  let previous, untilPreview
  function read(n, last) {
    if (n < 0) return
    if (n > capacity) throw Error('Transcript too long. Try a shorter phrase.')
    // Model and decoder allocations can grow memory and detach previous views.
    const text = decoder.decode(new Uint8Array(x.memory.buffer, output, n))
    if (!last && text !== previous) partial(text)
    previous = text
    return text
  }
  function step(length, last, allowDraft) {
    const n = advance(handle, pcm, length, last, output, capacity)
    if (last || n >= 0) {
      untilPreview = draftInterval
      return read(n, last)
    }
    if (!preview) return
    untilPreview -= length
    if (untilPreview > 0 || !allowDraft) return
    const begin = performance.now()
    const draft = preview(handle, output, capacity)
    // Poll the voice detector every 40 ms until enough speech is available.
    // Leave room to catch up on audio queued during a slow decode.
    const decodeMs = performance.now() - begin
    // For multi-second drafts, reserve more time for a pause or Stop.
    const spacing = decodeMs * (decodeMs >= 1000 ? 3 : 2)
    untilPreview = draft < 0 ? 640 : Math.max(draftInterval, Math.ceil(spacing * samplesPerMs))
    if (draft > 0) read(draft, false)
  }
  return {
    start(language) {
      const code = copy(x, new TextEncoder().encode(language).buffer)
      const ok = start(handle, ...code)
      x.blood_free(...code)
      if (!ok) throw Error('Unsupported language for this pack.')
      previous = ''
      untilPreview = 640 * samplesPerMs
    },
    push(chunk, allowDraft = true) {
      if (chunk.length > 640) throw Error('Expected at most 40 ms of audio.')
      new Float32Array(x.memory.buffer, pcm, chunk.length).set(chunk)
      step(chunk.length, false, allowDraft)
    },
    cancel() { cancel(handle) },
    finish() { return step(0, true) }
  }
}
