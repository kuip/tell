import {runtime, blood, bloodFile} from './runtimes.js'

let session, recording
function partial(text) { postMessage({type:'partial', recording, text}) }

async function load(data) {
  const response = await fetch(new URL('../vendor/' + bloodFile() + '.wasm', import.meta.url))
  if (!response.ok) throw Error('Cannot load the speech runtime.')
  const x = await runtime(await response.arrayBuffer())
  return blood(x, data, partial)
}

self.onmessage = async ({data}) => {
  try {
    switch (data.type) {
      case 'load':
        session = await load(data)
        postMessage({type: 'ready'})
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
        session.push(data.chunk, lag <= 120)
        break
      }
      case 'stop': postMessage({type: 'final', recording, text: session.finish()}); break
    }
  } catch (error) {
    postMessage({type: 'error', recording, message: error.message})
  }
}
