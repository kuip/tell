import {recognize} from './recognition.js'
import {retryAnswer} from './answers.js'

let session, recording, retrying
function partial(text) { if (!retrying) postMessage({type:'partial', recording, text}) }

// The GPU can suspend tell_step. Serialize incoming frames, Stop, Cancel
// and subsequent recordings so none can re-enter a suspended decoder.
let pending = Promise.resolve()
self.onmessage = ({data}) => {
  pending = pending.then(() => handle(data))
}
async function handle(data) {
  try {
    switch (data.type) {
      case 'load':
        session = await recognize(data, partial)
        postMessage({type: 'ready', gpu:session.stats})
        break
      case 'start':
        recording = data.recording
        session.start(data.language)
        break
      case 'cancel': session.cancel(); break
      case 'audio': {
        // The worker and the page have different time origins. Keep all audio
        // but skip speculative work while more than three frames behind.
        const lag = performance.timeOrigin + performance.now() - data.captured
        await session.push(data.chunk, lag <= 120)
        break
      }
      case 'stop': {
        let text = await session.finish()
        if (data.retry) {
          retrying = true
          try { text = await retryAnswer(session,text,data.retry) }
          finally { retrying = false }
        }
        postMessage({type:'final', recording, text, gpu:session.stats})
        break
      }
    }
  } catch (error) {
    postMessage({type: 'error', recording, message: error.message})
  }
}
