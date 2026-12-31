import { loadPack } from './models.js'
import { answerCapture } from './answers.js'
import { packFor } from './catalog.js'

export function speech({state, progress, partial, result, level, fail}) {
  let recording = 0, answer
  let worker, loaded, abort, context, stream, timer, phase = 'idle'
  function set(next) {
    phase = next
    state(next)
  }
  function release() {
    answer = null
    clearTimeout(timer)
    stream?.getTracks().forEach(track => track.stop())
    context?.close()
    context = stream = null
  }
  function cancel(dispose = false) {
    abort?.abort()
    if (dispose || phase === 'loading' || phase === 'idle') {
      worker?.terminate()
      worker = loaded = null
    } else if (phase === 'live') {
      worker.postMessage({type:'cancel'})
    }
    abort = null
    release()
    set('idle')
  }
  function error(message) {
    cancel(true)
    fail(message)
  }
  function stop() {
    if (phase !== 'live') return
    set('finishing')
    const retry = answer?.retry()
    release()
    worker.postMessage({type:'stop', retry}, retry ? [retry.samples.buffer] : [])
  }
  async function start(engine, language, answerType, autoStop=false) {
    if (phase !== 'idle') return
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
      return fail('Microphone unavailable. Use HTTPS or localhost, or type a phrase.')
    }
    recording++
    abort = new AbortController()
    const {signal} = abort
    try {
      const pack = packFor(language, engine)
      if (!pack) throw Error('Choose a supported language for this engine.')
      // The TinyASR GPU decoder can lose the end of short spoken domains.
      // Use the portable decoder for the panel's address field only.
      const backend = answerType==='address' && engine==='blood' ? 'wasm' : undefined
      const key = engine + pack.file + (backend || '')
      set('loading')
      context = new AudioContext()
      await context.resume()
      if (signal.aborted) return
      await context.audioWorklet.addModule(new URL('./mic.js', import.meta.url))
      if (signal.aborted) return
      if (loaded !== key) {
        worker?.terminate()
        const {model,vad} = await loadPack(pack, signal, ratio => {
          if (!signal.aborted) progress(ratio)
        })
        if (signal.aborted) return
        worker = new Worker(new URL('./worker.js', import.meta.url), {type:'module'})
        await new Promise((resolve,reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), {once:true})
          worker.onerror = () => reject(Error('Cannot start the speech worker.'))
          worker.onmessage = ({data}) => data.type === 'ready' ? resolve() : reject(Error(data.message))
          worker.postMessage({type:'load', model, vad, backend}, [model,vad])
        })
        loaded = key
      }
      if (signal.aborted) return
      let draft = false, pausedAfterSpeech = false
      if (answerType) answer = answerCapture(answerType,language)
      worker.onerror = () => error('Speech worker stopped. Try again.')
      worker.onmessage = ({data}) => {
        if (signal.aborted || data.recording !== recording) return
        if (data.type === 'error') error(data.message)
        if (data.type === 'partial') {
          draft = !!data.text.trim()
          partial(data.text)
        }
        if (data.type === 'final') {
          set('idle')
          result(data.text,pausedAfterSpeech)
        }
      }
      set('permission')
      const input = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}})
      if (signal.aborted) return input.getTracks().forEach(t => t.stop())
      stream = input
      stream.getAudioTracks()[0].onended = stop
      const node = new AudioWorkletNode(context, 'tell-microphone', {channelCount:1})
      node.onprocessorerror = () => {
        if (!signal.aborted && phase === 'live') error('Audio capture failed. Try recording again.')
      }
      worker.postMessage({type:'start', language, recording})
      node.port.onmessage = ({data:chunk}) => {
        if (phase !== 'live' || signal.aborted) return
        const rms = Math.sqrt(chunk.reduce((sum,v) => sum + v*v, 0) / chunk.length)
        level(rms)
        const paused = answer?.push(chunk,rms,draft)
        const captured = performance.timeOrigin + performance.now()
        worker.postMessage({type:'audio', chunk, captured}, [chunk.buffer])
        if (paused && autoStop) {
          pausedAfterSpeech = true
          stop()
        }
      }
      context.createMediaStreamSource(stream).connect(node)
      node.connect(context.destination) // The processor emits silence.
      set('live')
      timer = setTimeout(stop, 60000)
    } catch (e) {
      if (signal.aborted) return
      const message = {NotAllowedError:'Allow microphone access or type a phrase.',
        NotFoundError:'No microphone found. Connect one or type a phrase.',
        NotReadableError:'Cannot use the microphone. Check your device.'}[e.name]
      error(message || (e.message === 'Failed to fetch' ? 'Download failed. Check your connection and try again.' : e.message))
    }
  }
  return {start, stop, cancel}
}
