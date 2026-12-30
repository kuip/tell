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

async function read(pack, signal, progress) {
  const urls = keys(pack)
  let cache, parts
  try {
    cache = await caches.open(cacheName)
    parts = await lookup(cache, urls)
  } catch { /* Private browsing can disable storage. */ }
  const cached = !!parts
  if (!cached) {
    const response = await fetch(modelUrl(pack), { signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' })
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
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  if (offset !== bytes.length || Array.from(hash, n => n.toString(16).padStart(2, '0')).join('') !== pack.sha256) {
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
  if (pack.repo) return bytes.buffer
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).arrayBuffer()
}

export async function loadPack(pack, signal, progress) {
  const total = detector.size + pack.size
  const vad = await read(detector, signal, n => progress(n / total))
  const model = await read(pack, signal, n => progress((detector.size + n) / total))
  return {model, vad}
}
