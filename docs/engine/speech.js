import { loadPack } from './models.js'
import { answerCapture } from './answers.js'
import { packFor } from './catalog.js'

export function speech({state, partial, result, level, fail, readModel}) {
  let recording = 0, answer, pendingSelection, isolated, afterChatPause=false
  let worker, selection, abort, context, stream, timer, phase = 'idle'
  function set(next) {
    phase = next
    state(next)
    if (next === 'idle' && pendingSelection) {
      const apply = pendingSelection
      pendingSelection = null
      apply()
    }
  }
  function release() {
    answer = null
    clearTimeout(timer)
    stream?.getTracks().forEach(track => track.stop())
    context?.close()
    context = stream = null
  }
  function discard(message) {
    const old=selection
    selection=null
    old?.controller.abort()
    worker?.terminate()
    worker=null
    old?.notify(null,message)
  }
  function cancel(dispose = false) {
    afterChatPause=false
    abort?.abort()
    if (dispose) {
      pendingSelection = null
      discard()
    }
    else if (phase === 'live') worker?.postMessage({type:'cancel'})
    abort = null
    release()
    set('idle')
  }
  function error(message) {
    cancel()
    fail(message)
  }

  // Selection owns the transfer. Starting or canceling a recording must
  // never initiate a second request or throw away another field's download.
  function prepare(pack, notify) {
    // A change from another window must not discard the current utterance.
    if (phase !== 'idle') {
      pendingSelection = () => prepare(pack, notify)
      return
    }
    if (selection?.pack === pack) return selection.ready
    discard()
    const request={pack,notify,controller:new AbortController()}
    selection=request
    const {signal}=request.controller
    notify(0)
    request.ready=loadPack(pack,signal,ratio=>{
      if (!signal.aborted && ratio<1) notify(ratio)
    },readModel).then(data=>{
      if (signal.aborted) return
      request.data=data
      notify(1)
    }).catch(e=>{
      if (signal.aborted) return
      request.error=e.message==='Failed to fetch'?'Download failed. Check your connection.':e.message
      discard(request.error)
    })
    return request.ready
  }

  function initialize(request,engine,backend) {
    if (worker && request.backend===backend) return request.initializing
    worker?.terminate()
    worker=new Worker(new URL('./worker.js',import.meta.url),{type:'module'})
    request.backend=backend
    request.initializing=new Promise((resolve,reject)=>{
      const {signal}=request.controller
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
      worker.onerror=()=>reject(Error('Cannot start the speech worker.'))
      worker.onmessage=({data})=>data.type==='ready'?resolve():reject(Error(data.message))
      const {model,vad}=request.data
      // TinyASR switches between GPU dictation and WASM URL recognition.
      // Retain its small pack for that switch. Transfer larger files once.
      worker.postMessage({type:'load',engine,model,vad,backend},engine==='blood'?[]:[model,vad])
    })
    return request.initializing
  }
  function stop() {
    if (phase !== 'live') return
    set('finishing')
    isolated=answer?.isolated(afterChatPause)
    afterChatPause=false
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
      const request=selection
      if (!pack || request?.pack!==pack) throw Error('Download the selected model first.')
      // The TinyASR GPU decoder can lose the end of short spoken domains.
      // Use the portable decoder for the panel's address field only.
      const backend = answerType==='address' && engine==='blood' ? 'wasm' : undefined
      set('loading')
      context = new AudioContext()
      await context.resume()
      if (signal.aborted) return
      await context.audioWorklet.addModule(new URL('./mic.js', import.meta.url))
      if (signal.aborted) return
      await request.ready
      if (signal.aborted) return
      if (request.error) throw Error(request.error)
      try {
        await initialize(request,engine,backend)
      } catch(e) {
        if (selection===request) discard(e.message)
        throw e
      }
      if (signal.aborted) return
      let draft = false, pausedAfterSpeech = false
      // The English UI option uses the multilingual detector on every pass.
      const code=engine==='parakeet'?'auto':language
      if (answerType) answer = answerCapture(answerType,code)
      worker.onerror = () => {
        if (selection!==request) return
        discard('Speech worker stopped.')
        error('Speech worker stopped. Try again.')
      }
      worker.onmessage = ({data}) => {
        if (signal.aborted || data.recording !== recording) return
        if (data.type === 'error') error(data.message)
        if (data.type === 'partial') {
          draft = !!data.text.trim()
          partial(data.text)
        }
        if (data.type === 'final') {
          set('idle')
          // The previous automatic stop already measured a full second
          // of silence if the next word starts as soon as we reopen.
          afterChatPause=answerType==='chat' && pausedAfterSpeech
          result(data.text,pausedAfterSpeech,isolated)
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
      worker.postMessage({type:'start', language:code, recording})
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
  return {
    prepare, start, stop, cancel,
    get idle(){ return phase==='idle' },
    get hasSpeech(){ return answer?.hasSpeech },
    get ready(){ return !!selection?.data },
    get downloading(){ return !!selection && !selection.data }
  }
}
