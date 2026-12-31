import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync, statSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {bloodFile} from '../docs/engine/runtimes.js'

const site = new URL('../docs/', import.meta.url)
const read = path => readFileSync(new URL(path, site), 'utf8')

test('the Pages demo can install its offline cache under a repository path', async () => {
  const scope = 'https://example.github.io/tell/'
  const handlers = {}
  const cached = new Set()
  runInNewContext(read('sw.js'), {
    URL,
    self: {
      registration: {scope},
      addEventListener(name, handler) { handlers[name] = handler }
    },
    caches: {async open() {
      return {addAll(urls) {
        for (const url of urls) {
          assert.ok(url.startsWith(scope), url)
          const path = url.slice(scope.length) || 'index.html'
          assert.ok(statSync(new URL(path, site)).isFile(), path)
          cached.add(url)
        }
      }}
    }}
  })
  let installation
  handlers.install({waitUntil(promise) { installation = promise }})
  await installation

  const manifest = JSON.parse(read('manifest.webmanifest'))
  const assets = [...read('index.html').matchAll(/(?:href|src)="([^"#]+)"/g)].map(m => m[1])
  for (const path of [manifest.start_url, ...manifest.icons.map(icon => icon.src), ...assets,
    'engine/shared.js','engine/preferences.js','engine/selection.js','engine/speech.js','engine/answers.js','engine/worker.js', 'engine/mic.js','engine/recognition.js','engine/webgpu.js','engine/zipformer.js',
    'engine/gguf.js','engine/gguf-gpu.js','engine/gguf.wgsl',
    'engine/qwen.js','engine/qwen-graph.js','engine/qwen-cpu.js','engine/qwen.wgsl',
    'engine/qwen.wasm','engine/qwen-dot.wasm','vendor/blood-stt/vad.wasm',
    'engine/decoder.js', 'engine/decoder.wgsl', 'vendor/blood-stt/stt-decode.wasm',
    'engine/zipformer.wgsl','engine/rnnt.wgsl','vendor/blood-stt/stt-gpu.wasm', ...[true,false].map(simd => 'vendor/'+bloodFile(simd)+'.wasm')]) {
    assert.ok(cached.has(new URL(path, scope).href), path)
  }
})
