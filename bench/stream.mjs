// Compare the exact worker adapters without microphone permissions or network I/O.
// Input audio is signed little-endian 16-bit mono PCM at 16 kHz.
import {ggufFor} from '../docs/engine/catalog.js'
import {basename} from 'node:path'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {runtime, blood, bloodFile, hasDot} from '../docs/engine/runtimes.js'

const args = process.argv.slice(2)
const flags = new Set()
while (['--pauses','--portable'].includes(args[0])) flags.add(args.shift())
const pauses = flags.has('--pauses')
const [modelPath, vadPath, language, ...paths] = args
if (!paths.length) throw Error('Usage: node bench/stream.mjs [--pauses] [--portable] MODEL VAD LANGUAGE AUDIO.raw ...')
function read(path) {
  const bytes = readFileSync(path)
  return bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes
}
const pack = {model: read(modelPath), vad: read(vadPath), live: !pauses}
const now = () => performance.now()
const median = values => values.toSorted((a,b) => a-b)[Math.floor(values.length / 2)]
const gguf = pack.model.toString('ascii',0,4) === 'GGUF'
if (pauses && !gguf) throw Error('--pauses is only available with GGUF models')
const isQwen = gguf && pack.model.length===ggufFor('qwen').size
const dot = hasDot && !flags.has('--portable')
const file = isQwen ? (dot?'qwen-dot':'qwen') : bloodFile(dot)
console.log('Model',basename(modelPath),pauses ? '(pause-only)' : '')
console.log('Runtime',file+'.wasm')
const wasm = isQwen ? null : await runtime(readFileSync(new URL('../docs/vendor/' + file + '.wasm', import.meta.url)))
let previews, previous
const start = now()
function partial(text){
  if (text && text !== previous) previews++
  previous = text
}
const decoder = isQwen
  ? await (await import('../docs/engine/qwen.js')).qwen({
      ...pack,model:pack.model.buffer,backend:'wasm',portable:!dot
    },partial,path=>readFileSync(new URL('../docs/engine/'+path,import.meta.url)))
  : blood(wasm,pack,partial)
console.log('One-time model load (ms)', (now()-start).toFixed(1))

async function run(samples) {
  const begin = now()
  previews = 0
  previous = ''
  decoder.start(language)
  let first, pending = 0, firstReady
  for (let offset=0; offset<samples.length; offset+=640) {
    const frame = samples.subarray(offset, offset+640)
    const arrived = (offset + frame.length) / 16
    const before = now()
    await decoder.push(frame)
    // Estimate a serial worker's queue at normal playback speed.
    pending = Math.max(pending,arrived) + (now()-before)
    if (previews && first === undefined) {
      first = arrived
      firstReady = pending
    }
  }
  const stop = now()
  const updates = previews
  const text = await decoder.finish()
  const end = now()
  return {ms:end-begin, finishMs:end-stop, updates, first, firstReady, tail:pending-samples.length/16+end-stop, text, heapMiB:(wasm??decoder).memory.buffer.byteLength/1048576}
}

for (const path of paths) {
  const bytes = readFileSync(path)
  if (bytes.length % 2) throw Error('Incomplete PCM sample')
  const samples = Float32Array.from(new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength/2), n => n/32768)
  const duration = samples.length/16
  console.log(path, 'audio (ms)', duration)
  await run(samples)
  const runs = []
  for(let i=0;i<5;i++) runs.push(await run(samples))
  const ms = median(runs.map(v => v.ms))
  console.log({
    processingMs: +ms.toFixed(1),
    audioSecondsPerSecond: +(duration/ms).toFixed(2),
    previewUpdates: median(runs.map(v => v.updates)),
    audioMsToFirstPreview: median(runs.map(v => v.first)),
    estimatedFirstPreviewMs: runs.every(v=>v.firstReady) ? Math.round(median(runs.map(v=>v.firstReady))) : null,
    estimatedStopToTextMs: Math.round(median(runs.map(v=>v.tail))),
    finishCallMs: +median(runs.map(v => v.finishMs)).toFixed(2),
    linearMemoryMiB: runs.at(-1).heapMiB,
    transcripts: [...new Set(runs.map(v => v.text))]
  })
}
