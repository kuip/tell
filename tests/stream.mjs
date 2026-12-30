import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {runtime, blood, bloodFile, hasDot} from '../docs/engine/runtimes.js'

test('one Blood handle serves multiple recordings and survives memory growth', () => {
  const memory = new WebAssembly.Memory({initial:1})
  let next = 16, loads = 0, frames = 0, cancelled = 0
  const freed = [], partials = []
  const fake = {
    memory,
    blood_alloc(n) { const p=next; next+=Math.ceil(n/16)*16; return p },
    blood_free(p) { freed.push(p) },
    tell_load() { loads++; return 37n },
    tell_start(handle) { assert.equal(handle,37n); frames=0; return true },
    tell_cancel(handle) { assert.equal(handle,37n); cancelled++ },
    tell_step(handle, ptr, n, last, out) {
      assert.equal(handle,37n)
      if (last) return 0
      assert.equal(n,640)
      assert.equal(new Float32Array(memory.buffer,ptr,n)[10],0.25)
      if (++frames === 1) memory.grow(1)
      return new TextEncoder().encodeInto('Héllo',new Uint8Array(memory.buffer,out,32)).written
    }
  }
  const decoder = blood(fake,{model:new ArrayBuffer(8),vad:new ArrayBuffer(8)},s=>partials.push(s))
  const chunk = new Float32Array(640).fill(0.25)
  assert.equal(freed.length,2)
  decoder.start('en')
  decoder.push(chunk)
  decoder.push(chunk)
  decoder.cancel()
  decoder.start('uk')
  decoder.push(chunk)
  assert.equal(decoder.finish(),'')
  assert.deepEqual(partials,['Héllo','Héllo'])
  assert.equal(loads,1)
  assert.equal(cancelled,1)
})

test('GGUF drafts are throttled, reset between recordings and never used as final text', t => {
  const memory = new WebAssembly.Memory({initial:1})
  const drafts = []
  let next = 16, calls = 0, frames = 0, now = 0
  t.mock.method(performance,'now',()=>now)
  function write(ptr, value) {
    return new TextEncoder().encodeInto(value,new Uint8Array(memory.buffer,ptr,32)).written
  }
  const fake = {
    memory,
    blood_alloc(n) { const p=next; next+=Math.ceil(n/16)*16; return p },
    blood_free() {},
    tell_gguf_load() { return 1n },
    tell_gguf_start() { return true },
    tell_gguf_step(handle, ptr, n, last, out) {
      if (last) return write(out,'Final')
      frames++
      return -1
    },
    tell_gguf_cancel() {},
    tell_gguf_preview(handle, out) {
      calls++
      if (calls === 1) return -1 // waiting for voice
      if (calls === 4) now += 1000
      return calls === 3 ? 0 : write(out,'Draft')
    }
  }
  const pack = {engine:'cohere',model:Buffer.from('GGUF'),vad:new ArrayBuffer(8)}
  const decoder = blood(fake,pack,s=>drafts.push(s))
  const frame = new Float32Array(640)
  function push(n) { for (let i=0; i<n; i++) decoder.push(frame) }
  decoder.start('en')
  push(15)
  decoder.push(frame,false) // stale audio still reaches the decoder
  assert.equal(calls,0)
  assert.equal(frames,16)
  push(2)
  assert.deepEqual(drafts,['Draft'])
  push(19)
  assert.equal(calls,2)
  push(1)
  assert.equal(calls,3)
  assert.deepEqual(drafts,['Draft'])
  decoder.cancel()
  decoder.start('en')
  push(16)
  assert.deepEqual(drafts,['Draft','Draft'])
  push(74)
  assert.equal(calls,4)
  push(1) // wait three seconds after the one-second decode
  assert.equal(calls,5)
  assert.equal(decoder.finish(),'Final')
  const baseline = blood(fake,{...pack,live:false},assert.fail)
  baseline.start('en')
  for (let i=0; i<50; i++) baseline.push(frame)
  assert.equal(baseline.finish(),'Final')
  assert.equal(calls,5)
})

const dir = process.env.TELL_TEST_PACKS
const speech = process.env.TELL_TEST_SPEECH
const read = name => gunzipSync(readFileSync(dir+'/'+name+'.gz'))
const tinyPack = () => ({model:read('en-ru-uk.tzf'),vad:read('silero_vad.onnx')})
const loadBlood = file => runtime(readFileSync(new URL('../docs/vendor/'+file+'.wasm', import.meta.url)))

test('Blood discards decoder state while keeping a real English pack', {skip:!dir}, async () => {
  const x = await loadBlood(bloodFile())
  const partials = []
  const decoder = blood(x,tinyPack(),s=>partials.push(s))
  const pcm = new Float32Array(640)
  decoder.start('en')
  decoder.push(pcm)
  decoder.cancel()
  assert.throws(()=>decoder.start('fr'),/Unsupported language/)
  for (const lang of ['uk','en','en']) {
    decoder.start(lang)
    decoder.push(pcm)
    assert.equal(decoder.finish(),'')
  }
  assert.deepEqual(partials,[])
})

test('TinyASR SIMD and portable builds agree on drafts and final text at equal cadence',
  {skip:!dir || !speech || !hasDot}, async t => {
    const bytes = readFileSync(speech)
    const samples = Float32Array.from(new Int16Array(bytes.buffer,bytes.byteOffset,bytes.length/2), n=>n/32768)
    const pack = tinyPack()
    // TinyASR adapts its revision schedule to decode cost. Give both builds
    // the same audio clock so they revise the same windows of speech.
    let ms = 0
    t.mock.method(performance,'now',()=>ms)
    async function transcribe(file) {
      ms = 0
      const drafts = []
      const decoder = blood(await loadBlood(file),pack,text=>drafts.push(text))
      decoder.start('en')
      for (let i=0; i<samples.length; i+=640) {
        const frame = samples.subarray(i,i+640)
        ms += frame.length/16
        decoder.push(frame)
      }
      const final = decoder.finish()
      assert.ok(final && drafts.some(text=>text && text!==final))
      return {drafts,final}
    }
    assert.deepEqual(await transcribe(bloodFile(true)),await transcribe(bloodFile(false)))
  })
