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

export async function runtime(bytes,gpu) {
  const env = {now: () => performance.now()/1000}
  let memory
  if (gpu) {
    env.gpu_pass = new WebAssembly.Suspending(async (a,na,b,nb,c,nc,d,nd,lang) => {
      const buffer = memory.buffer
      await gpu.run(new Float32Array(buffer,a,na), new Uint32Array(buffer,b,nb),
        new Float32Array(buffer,c,nc), new Uint32Array(buffer,d,nd), lang)
    })
  }
  const {instance} = await WebAssembly.instantiate(bytes, {env})
  const x = instance.exports
  x.__wasm_call_ctors?.()
  if (gpu) {
    memory = x.memory
    return {...x, gpu:true, tell_step:WebAssembly.promising(x.tell_step),
      tell_gguf_step:WebAssembly.promising(x.tell_gguf_step),
      tell_gguf_preview:WebAssembly.promising(x.tell_gguf_preview)}
  }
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
  let previous, untilPreview, estimate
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
    if (n instanceof Promise) return n.then(size=>afterStep(size,length,last,allowDraft))
    return afterStep(n,length,last,allowDraft)
  }
  function afterStep(n, length, last, allowDraft) {
    if (last || n >= 0) {
      untilPreview = x.gpu ? 320*samplesPerMs : draftInterval
      return read(n, last)
    }
    if (!preview) return
    untilPreview -= length
    if (untilPreview > 0 || !allowDraft) return
    const begin = performance.now()
    const draft = preview(handle, output, capacity)
    if (draft instanceof Promise) return draft.then(size=>afterPreview(size,begin))
    return afterPreview(draft,begin)
  }
  function afterPreview(draft,begin) {
    // Poll every frame until voice is present. A skipped attempt should
    // never be counted as a cheap decode.
    if (draft < 0) { untilPreview = 640; return }
    const ms = performance.now() - begin
    // Back off immediately on expensive phrases and recover gradually.
    estimate = Math.max(ms, 0.65*estimate + 0.35*ms)
    const cost = x.gpu ? estimate : ms
    const floor = x.gpu ? 320 : 800
    const spacing = Math.max(floor,cost*(cost>=1000 ? 3 : 2))
    untilPreview = Math.ceil(spacing*samplesPerMs)
    if (draft > 0) read(draft, false)
  }
  return {
    start(language) {
      const code = copy(x, new TextEncoder().encode(language).buffer)
      const ok = start(handle, ...code)
      x.blood_free(...code)
      if (!ok) throw Error('Unsupported language for this pack.')
      estimate = 0
      previous = ''
      untilPreview = 640 * samplesPerMs
    },
    push(chunk, allowDraft = true) {
      if (chunk.length > 640) throw Error('Expected at most 40 ms of audio.')
      new Float32Array(x.memory.buffer, pcm, chunk.length).set(chunk)
      return step(chunk.length, false, allowDraft)
    },
    cancel() { cancel(handle) },
    finish() { return step(0, true) }
  }
}
