// Sources under docs/ are canonical. Keep the browser runtime together so
// Chrome can load extension/ directly as well as the distribution folder.
export const runtimeFiles = [
  'style.css', 'core/fields.js',
  'engine/catalog.js', 'engine/mic.js', 'engine/models.js', 'engine/runtimes.js',
  'engine/speech.js', 'engine/worker.js',
  'vendor/NOTICE.txt', 'vendor/blood-stt/BLOOD-LICENSE', 'vendor/blood-stt/LICENSE',
  'vendor/blood-stt/NOTICE', 'vendor/blood-stt/THIRD-PARTY.md', 'vendor/blood-stt/UNICODE-LICENSE.txt',
  'vendor/blood-stt/stt.wasm', 'vendor/blood-stt/stt-dot.wasm'
]
