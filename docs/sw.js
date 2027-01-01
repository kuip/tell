// Cache only this project's static shell. The model loader owns verified weights.
const prefix = 'tell-shell-' + self.registration.scope
const name = prefix + 'v36'
const files = ['./','index.html','extension.html','extension.css','mark.svg','manifest.webmanifest','style.css','app.js',
  'core/fields.js','core/address.js','core/commands.js','engine/catalog.js','engine/mic.js','engine/models.js','engine/speech.js','engine/shared.js','engine/preferences.js','engine/selection.js',
  'engine/recognition.js','engine/zipformer.js','engine/webgpu.js',
  'engine/gguf.js','engine/gguf-gpu.js','engine/gguf.wgsl',
  'engine/qwen.js','engine/qwen-graph.js','engine/qwen-cpu.js','engine/qwen.wgsl',
  'engine/qwen.wasm','engine/qwen-dot.wasm','vendor/blood-stt/vad.wasm',
  'engine/decoder.js', 'engine/decoder.wgsl', 'vendor/blood-stt/stt-decode.wasm',
  'engine/zipformer.wgsl','engine/rnnt.wgsl','vendor/blood-stt/stt-gpu.wasm',
  'engine/answers.js','engine/worker.js','engine/runtimes.js','vendor/blood-stt/stt.wasm',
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
