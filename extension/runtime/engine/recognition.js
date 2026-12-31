import {runtime, blood, bloodFile, hasDot} from './runtimes.js'

async function load(data, partial, gpu) {
  const file = gpu?.stats.decoder ? 'blood-stt/stt-decode' : gpu ? 'blood-stt/stt-gpu' : bloodFile()
  const response = await fetch(new URL('../vendor/' + file + '.wasm', import.meta.url))
  if (!response.ok) throw Error('Cannot load the speech runtime.')
  const x = await runtime(await response.arrayBuffer(), gpu)
  return blood(x, data, partial)
}

// Keep the verified pack and up to one minute of PCM in the worker while
// WebGPU is active. A failed GPU pass may leave the suspended WASM instance
// unusable. Replay the utterance once on a clean copy of the original runtime.
export function recoverable(session, gpu, fallback, partial) {
  let frames = [], language, replaying = false
  async function recover(error) {
    if (!gpu) throw error
    console.warn('WebGPU stopped. Replaying locally in WASM.', error)
    gpu.destroy()
    gpu = session = null
    replaying = true
    try {
      session = await fallback(text => { if (!replaying) partial(text) })
      session.start(language)
      for (const frame of frames) await session.push(frame,false)
    } finally {
      replaying = false
      frames = []
      fallback = null
    }
  }
  return {
    get stats() { return gpu?.stats },
    start(code) {
      language = code
      frames = []
      session.start(code)
    },
    cancel() {
      frames = []
      session.cancel()
    },
    async push(frame, allowDraft) {
      if (gpu) frames.push(frame)
      try { await session.push(frame, allowDraft) }
      catch (error) { await recover(error) }
    },
    async finish() {
      try { return await session.finish() }
      catch (error) {
        await recover(error)
        return session.finish()
      } finally { frames = [] }
    }
  }
}

export async function recognize(data, partial) {
  if(data.engine==='qwen'){
    const {qwen}=await import('./qwen.js')
    return qwen(data,partial)
  }
  const cpu = () => load(data, partial)
  const header = data.model.byteLength >= 4 && new DataView(data.model).getUint32(0)
  const tiny = header === 0x545a4633, gguf = header === 0x47475546
  if ((!tiny && !gguf) || data.backend === 'wasm' || !hasDot || !navigator.gpu ||
      !WebAssembly.Suspending || !WebAssembly.promising) return cpu()
  let gpu
  try {
    const {createGPU} = await (tiny ? import('./webgpu.js') : import('./gguf-gpu.js'))
    gpu = await createGPU(data.model, data.backend !== 'encoder')
    const session = await load(data, partial, gpu)
    return recoverable(session, gpu, emit => load(data, emit), partial)
  } catch (error) {
    gpu?.destroy()
    console.warn('WebGPU unavailable. Using WASM.', error)
    return cpu()
  }
}
