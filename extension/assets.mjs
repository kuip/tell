// Sources under docs/ are canonical. Keep the browser runtime together so
// Chrome can load extension/ directly as well as the distribution folder.
export const runtimeFiles = [
  'style.css', 'core/fields.js', 'core/address.js', 'core/commands.js',
  'engine/catalog.js', 'engine/mic.js', 'engine/models.js', 'engine/runtimes.js',
  'engine/speech.js','engine/preferences.js','engine/selection.js', 'engine/answers.js','engine/worker.js', 'engine/recognition.js',
  'engine/webgpu.js', 'engine/zipformer.js', 'engine/gguf.js', 'engine/gguf-gpu.js', 'engine/gguf.wgsl',
  'engine/qwen.js','engine/qwen-graph.js','engine/qwen-cpu.js','engine/qwen.wgsl',
  'engine/qwen.wasm','engine/qwen-dot.wasm','vendor/blood-stt/vad.wasm',
  'engine/decoder.js', 'engine/decoder.wgsl', 'vendor/blood-stt/stt-decode.wasm',
  'engine/zipformer.wgsl', 'engine/rnnt.wgsl',
  'vendor/blood-stt/stt-gpu.wasm', 'vendor/tinyasr.NOTICE',
  'vendor/NOTICE.txt', 'vendor/blood-stt/BLOOD-LICENSE', 'vendor/blood-stt/LICENSE',
  'vendor/blood-stt/NOTICE', 'vendor/blood-stt/THIRD-PARTY.md', 'vendor/blood-stt/UNICODE-LICENSE.txt',
  'vendor/blood-stt/stt.wasm', 'vendor/blood-stt/stt-dot.wasm'
]
