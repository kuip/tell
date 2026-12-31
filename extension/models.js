import {savedSelection, saveSelection, watchSelection} from './runtime/engine/preferences.js'
import {allPacks} from './runtime/engine/catalog.js'
import {readBytes, stored} from './runtime/engine/models.js'

// Only serve pinned public models. The page cannot supply a URL, choose a
// cache key, delete extension data or access audio, transcripts or unrelated settings.
const site = 'https://kuip.github.io'
const catalog = new Map(allPacks.map(pack => [pack.sha256, pack]))

async function respond(port, {hash, existing, check}) {
  const controller = new AbortController()
  port.onmessage = () => controller.abort()
  try {
    if (check !== undefined) {
      return port.postMessage({stored:catalog.has(check) && await stored(catalog.get(check))})
    }
    if (hash === undefined) {
      const saved = await Promise.all(allPacks.map(async pack => await stored(pack) && pack.sha256))
      return port.postMessage({saved:saved.filter(Boolean)})
    }
    const pack = catalog.get(hash)
    if (!pack || (existing && (!(existing instanceof Blob) || existing.size !== pack.size))) {
      throw Error('Invalid model request.')
    }
    let last = 0
    port.postMessage({progress:0})
    const bytes = await readBytes(pack, controller.signal, n => {
      if (n - last < 512 * 1024 && n !== pack.size) return
      last = n
      port.postMessage({progress:n})
    }, existing)
    port.postMessage({bytes}, [bytes])
  } catch (error) {
    port.postMessage({error:error.message})
  } finally {
    port.close()
  }
}

async function isPlayground() {
  const tab = await chrome.tabs.getCurrent()
  if (!tab || tab.incognito) return false
  return chrome.tabs.sendMessage(tab.id, {kind:'confirmPlayground'}, {frameId:0}).catch(() => false)
}

if (parent === top && parent !== window && await isPlayground()) {
  window.addEventListener('message', event => {
    if (event.source !== parent || event.origin !== site || event.data?.type !== 'tell-model' || !event.ports[0]) return
    respond(event.ports[0], event.data)
  })
  // Only this validated top-level playground gets a settings channel.
  const {port1, port2} = new MessageChannel()
  port1.onmessage = event => saveSelection(event.data)
  watchSelection(pair => port1.postMessage(pair))
  parent.postMessage({type:'tell-store', hashes:[...catalog.keys()], selection:savedSelection()}, site, [port2])
}
