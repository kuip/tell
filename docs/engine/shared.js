import {readBytes, savedBlob, stored, verified} from './models.js'

// Use the extension's storage partition even when the panel is closed.
// No extension installed means no frame, timer or additional network request.
export async function sharedModels() {
  if (window !== top || location.origin !== 'https://kuip.github.io') return
  document.dispatchEvent(new Event('tell-model-store'))
  const url = document.documentElement.dataset.tellStore
  if (!/^chrome-extension:\/\/[a-p]{32}\/models\.html$/.test(url)) return
  const origin = url.slice(0, url.lastIndexOf('/'))
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.src = url
  let settings, initial
  const hashes = await new Promise(resolve => {
    const timeout = setTimeout(() => finish(null), 3000)
    function finish(hashes) {
      clearTimeout(timeout)
      window.removeEventListener('message', connected)
      if (!hashes) frame.remove()
      resolve(hashes)
    }
    function connected(event) {
      if (event.source === frame.contentWindow && event.origin === origin &&
          event.data?.type === 'tell-store' && Array.isArray(event.data.hashes)) {
        settings = event.ports[0]
        initial = event.data.selection
        finish(new Set(event.data.hashes))
      }
    }
    window.addEventListener('message', connected)
    document.body.append(frame)
  })

  if (!hashes) return

  function request(data, signal, progress) {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted()
      const {port1, port2} = new MessageChannel()
      const timeout = () => stop(Error('Model storage unavailable. Reload Tell.'))
      let timer = setTimeout(timeout, 5000)
      function cleanup() {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        port1.close()
      }
      function stop(error) {
        port1.postMessage('cancel')
        cleanup()
        reject(error)
      }
      function abort() { stop(signal.reason) }
      signal?.addEventListener('abort', abort, {once:true})
      port1.onmessage = ({data}) => {
        if (data.progress != null) {
          clearTimeout(timer)
          timer = setTimeout(timeout, 600000)
          return progress(data.progress)
        }
        cleanup()
        if (data.error) reject(Error(data.error))
        else resolve(data)
      }
      frame.contentWindow.postMessage({type:'tell-model', ...data}, origin, [port2])
    })
  }

  return {
    settings, initial,
    async read(pack, signal, progress) {
      signal.throwIfAborted()
      if (!hashes.has(pack.sha256)) return readBytes(pack, signal, progress)
      // Avoid reading a large legacy file again after its first import.
      let existing
      if (await stored(pack) && !(await request({check:pack.sha256}, signal)).stored) {
        existing = await savedBlob(pack)
      }
      const {bytes} = await request({hash:pack.sha256, existing}, signal, progress)
      if (!(bytes instanceof ArrayBuffer) || !await verified(pack, bytes)) throw Error('Model verification failed. Please retry.')
      signal.throwIfAborted()
      return bytes
    },
    async saved() {
      return new Set((await request({})).saved)
    }
  }
}
