import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {gunzipSync} from 'node:zlib'
import {ggufPacks, detector} from '../docs/engine/catalog.js'
import {runtime, blood, bloodFile, hasDot} from '../docs/engine/runtimes.js'

const wasm = readFileSync(new URL('../docs/vendor/blood-stt/stt.wasm', import.meta.url))
const dot = hasDot && readFileSync(new URL('../docs/vendor/blood-stt/stt-dot.wasm', import.meta.url))
const selected = bloodFile() === 'blood-stt/stt-dot' ? dot : wasm
test('all Blood engines use relaxed SIMD when available, with a portable fallback', () => {
  assert.equal(bloodFile(false),'blood-stt/stt')
  assert.equal(bloodFile(true),'blood-stt/stt-dot')
  assert.equal(bloodFile(),bloodFile(hasDot))
  if (hasDot) {
    const portable = new WebAssembly.Module(wasm)
    const fast = new WebAssembly.Module(dot)
    assert.deepEqual(WebAssembly.Module.imports(fast), WebAssembly.Module.imports(portable))
    assert.deepEqual(WebAssembly.Module.exports(fast), WebAssembly.Module.exports(portable))
  }
})
test('a malformed GGUF reaches the Blood model reader and reports an error', async () => {
  const x = await runtime(wasm)
  const model = Buffer.alloc(64)
  model.write('GGUF')
  assert.throws(() => blood(x,{model,vad:Buffer.alloc(16)},()=>{}), /GGUF/i)
})

const {TELL_TEST_GGUF:dir, TELL_TEST_PACKS:packs} = process.env
function verified(folder, pack) {
  const data = readFileSync(folder+'/'+pack.file)
  assert.equal(data.length,pack.size)
  assert.equal(createHash('sha256').update(data).digest('hex'),pack.sha256)
  return data
}

for (const pack of ggufPacks.filter(pack=>pack.engine!=='qwen')) {
  test(pack.title+' reuses the parsed model after cancel and finish', {skip:!dir}, async () => {
    const x = await runtime(selected)
    const vad = gunzipSync(verified(packs || dir,detector))
    const decoder = blood(x,{model:verified(dir,pack),vad},assert.fail)
    const pcm = new Float32Array(640)
    const language = pack.engine === 'parakeet' ? 'auto' : 'en'
    decoder.start(language)
    decoder.push(pcm)
    decoder.cancel()
    for (const lang of [language,language === 'auto' ? language : 'fr']) {
      decoder.start(lang)
      decoder.push(pcm)
      assert.equal(decoder.finish(),'')
    }
  })
}

const speech = process.env.TELL_TEST_SPEECH
for (const pack of ggufPacks.filter(pack=>pack.engine!=='qwen')) {
  test(pack.title+' previews during speech, discards canceled audio and preserves final decoding',
  {skip:!dir || !speech}, async () => {
    const vad = gunzipSync(verified(packs || dir,detector))
    const model = verified(dir,pack)
    const language = pack.engine === 'parakeet' ? 'auto' : 'en'
    const bytes = readFileSync(speech)
    const samples = Float32Array.from(new Int16Array(bytes.buffer,bytes.byteOffset,bytes.length/2), n=>n/32768)
    const drafts = []
    const decoder = blood(await runtime(selected),{model,vad},text=>drafts.push(text))
    const feed = (end,allowDraft=true) => {
      decoder.start(language)
      for (let i=0; i<end; i+=640) decoder.push(samples.subarray(i,Math.min(i+640,end)),allowDraft)
    }
    feed(Math.floor(samples.length/2))
    assert.ok(drafts.some(Boolean),'expected a preview in the first half')
    decoder.cancel()
    decoder.start(language)
    assert.equal(decoder.finish(),'')
    drafts.length = 0
    feed(samples.length)
    const text = decoder.finish()
    assert.ok(text && drafts.some(draft=>draft && draft!==text))
    // Send identical audio without drafts, reusing the same loaded weights.
    feed(samples.length,false)
    assert.equal(text,decoder.finish())
    if (selected !== wasm) {
      const portable = blood(await runtime(wasm),{model,vad,live:false},()=>{})
      portable.start(language)
      for (let i=0; i<samples.length; i+=640) portable.push(samples.subarray(i,i+640))
      assert.equal(text,portable.finish())
    }
  })
}

test('a large verified pack reloads offline and rejects corrupt parts', {skip:!dir}, async t => {
  const {modelUrl, ggufFor} = await import('../docs/engine/catalog.js')
  const {loadPack, stored} = await import('../docs/engine/models.js')
  const pack = ggufFor('canary')
  const saved = new Map()
  const cache = {
    async match(url) { if (saved.has(url)) return new Response(saved.get(url)) },
    async put(url, response) { saved.set(url, await response.arrayBuffer()) },
    async delete(url) { return saved.delete(url) }
  }
  const previous = globalThis.caches
  globalThis.caches = {open:async()=>cache}
  t.after(()=>{ globalThis.caches = previous })
  const fetch = t.mock.method(globalThis,'fetch', async url => {
    if (url === modelUrl(detector)) return new Response(verified(packs || dir,detector))
    assert.equal(url,modelUrl(pack))
    return new Response(verified(dir,pack))
  })
  const load = () => loadPack(pack,new AbortController().signal,()=>{})
  await load()
  assert.equal(await stored(pack),true)
  const parts = [...saved.keys()].filter(k=>k.startsWith(modelUrl(pack)))
  assert.ok(parts.length > 1)
  assert.equal((await load()).model.byteLength,pack.size)
  assert.equal(fetch.mock.callCount(),2)
  new Uint8Array(saved.get(parts[1]))[0] ^= 1
  await assert.rejects(load,/verification failed/)
  assert.equal(await stored(pack),false)
  assert.deepEqual([...saved.keys()],[modelUrl(detector)])
})
