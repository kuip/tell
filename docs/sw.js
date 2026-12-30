// Cache only this project's static shell. The model loader owns verified weights.
const prefix = 'tell-shell-' + self.registration.scope
const name = prefix + 'v8'
const files = ['./','index.html','mark.svg','manifest.webmanifest','style.css','app.js',
  'core/fields.js','engine/catalog.js','engine/mic.js','engine/models.js','engine/speech.js',
  'engine/worker.js','engine/runtimes.js','vendor/blood-stt/stt.wasm',
  'vendor/blood-stt/stt-dot.wasm']
const urls = files.map(path => new URL(path, self.registration.scope).href)
self.addEventListener('install', e => e.waitUntil(caches.open(name).then(cache => cache.addAll(urls))))
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(
  keys.filter(key => key.startsWith(prefix) && key !== name).map(key => caches.delete(key))
))))
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !urls.includes(e.request.url)) return
  e.respondWith(caches.open(name).then(async cache => {
    try {
      const response = await fetch(e.request)
      if (response.ok) await cache.put(e.request, response.clone())
      return response
    } catch { return cache.match(e.request) }
  }))
})
