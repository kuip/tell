import { revision, detector, modelUrl } from './catalog.js'

const cacheName = 'tell-packs-' + revision

// Chromium can reject a single large cache entry even with several GB free.
// Keep small packs at the original URL, and require every part for a cache hit.
const partSize = 64 * 1024 * 1024
function keys(pack) {
  const url = modelUrl(pack)
  if (pack.size <= partSize) return [url]
  return Array.from({length:Math.ceil(pack.size / partSize)}, (_,i) => url + '?tell-offset=' + i * partSize)
}

async function lookup(cache, urls) {
  const parts = await Promise.all(urls.map(url => cache.match(url)))
  return parts.every(Boolean) ? parts : null
}

export async function stored(pack) {
  try {
    return !!(await lookup(await caches.open(cacheName), keys(pack)))
  } catch {
    return false
  }
}

export async function removePacks() {
  await caches.delete(cacheName)
}

async function discard(cache, urls) {
  if (cache) await Promise.allSettled(urls.map(url => cache.delete(url)))
}

// A previously standalone page can supply a local file when the extension
// hasn't saved this pack yet. Blobs pass between frames without JSON encoding.
export async function savedBlob(pack) {
  try {
    const parts = await lookup(await caches.open(cacheName), keys(pack))
    if (parts) return new Blob(await Promise.all(parts.map(part => part.blob())))
  } catch { /* No readable local copy. */ }
}

export async function verified(pack, bytes) {
  if (bytes.byteLength !== pack.size) return false
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, n => n.toString(16).padStart(2, '0')).join('') === pack.sha256
}

// The panel and any Tell tabs can select the same file simultaneously.
// Check the cache *inside* the lock so only the first reader downloads it.
export function readBytes(pack, signal, progress, existing) {
  const read = () => readFile(pack, signal, progress, existing)
  if (globalThis.location?.protocol === 'chrome-extension:' && navigator.locks) {
    return navigator.locks.request('tell-model-' + pack.sha256, {signal}, read)
  }
  return read()
}

async function readFile(pack, signal, progress, existing) {
  const urls = keys(pack)
  let cache, parts
  try {
    cache = await caches.open(cacheName)
    parts = await lookup(cache, urls)
  } catch { /* Private browsing can disable storage. */ }
  signal.throwIfAborted()
  const cached = !!parts
  if (!cached) {
    const response = existing ? new Response(existing) :
      await fetch(modelUrl(pack), { signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' })
    if (!response.ok) throw Error('Model download failed (' + response.status + '). Try again.')
    parts = [response]
  }
  const bytes = new Uint8Array(pack.size)
  let offset = 0
  for (const response of parts) {
    const reader = response.body.getReader()
    while (true) {
      signal.throwIfAborted()
      const {done, value} = await reader.read()
      if (done) break
      if (value.length + offset > bytes.length) {
        await reader.cancel()
        await discard(cache, urls)
        throw Error('Unexpected model size.')
      }
      bytes.set(value, offset)
      offset += value.length
      progress(offset)
    }
  }
  signal.throwIfAborted()
  const valid = offset === pack.size && await verified(pack, bytes)
  signal.throwIfAborted()
  if (!valid) {
    await discard(cache, urls)
    throw Error('Model verification failed. Please retry.')
  }
  if (!cached && cache) {
    try {
      for (const [i, url] of urls.entries()) {
        signal.throwIfAborted()
        await cache.put(url, new Response(bytes.subarray(i * partSize, (i+1) * partSize)))
      }
    } catch {
      await discard(cache, urls) // Keep the verified model usable in memory.
    }
  }
  signal.throwIfAborted()
  return bytes.buffer
}

async function decode(pack, bytes) {
  if (pack.repo) return bytes
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).arrayBuffer()
}

export async function loadPack(pack, signal, progress, read = readBytes) {
  const total = detector.size + pack.size
  const vad = await decode(detector, await read(detector, signal, n => progress(n / total)))
  const model = await decode(pack, await read(pack, signal, n => progress((detector.size + n) / total)))
  return {model, vad}
}
