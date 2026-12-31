import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {gunzipSync} from 'node:zlib'
import {packFor, detector} from '../docs/engine/catalog.js'
import {qwen, tokenizer, utterance} from '../docs/engine/qwen.js'
import {indexGGUF} from '../docs/engine/gguf.js'
import {qwenGraph} from '../docs/engine/qwen-graph.js'
import {hasDot} from '../docs/engine/runtimes.js'

const pack=packFor('en','qwen')
const read=path=>readFileSync(new URL('../docs/engine/'+path,import.meta.url))
test('Qwen uses the 511 MB Q4_K file for all 30 language prompts',()=>{
  assert.equal(pack.size,511168128)
  assert.equal(pack.languages.length,30)
  assert.equal(packFor('ro','qwen'),pack)
  assert.equal(packFor('yue','qwen'),pack)
  assert.equal(packFor('auto','qwen'),undefined)
  assert.ok(WebAssembly.validate(read('qwen.wasm')))
  if(hasDot) assert.ok(WebAssembly.validate(read('qwen-dot.wasm')))
  assert.ok(WebAssembly.validate(read('../vendor/blood-stt/vad.wasm')))
})

test('Qwen joins split UTF-8 byte tokens before decoding',()=>{
  const vocab=tokenizer({'qwen3-asr.tokenizer.tokens':['Ġcaf','Ã','©','!','Ċ','hi']})
  assert.equal(vocab.text([0,1,2,3,4,5,151645,0]),'café!\nhi')
})

test('Qwen discards canceled previews and silence, and accepts one short answer',async()=>{
  const drafts=[],calls=[]
  const s=utterance(p=>p[0],async (pcm,ids)=>{
    calls.push([pcm.length,ids])
    return pcm.length===10240?'Draft':'Two.'
  },lang=>lang,d=>drafts.push(d),true,true)
  const frame=new Float32Array(640).fill(1)
  s.start('en')
  for(let i=0;i<16;i++) await s.push(frame)
  assert.deepEqual(drafts,['Draft'])
  s.cancel()
  s.start('ro')
  await s.push(new Float32Array(640))
  assert.equal(await s.finish(),'')
  s.start('en')
  for(let i=0;i<5;i++) await s.push(frame)
  assert.equal(await s.finish(),'Two.')
  assert.deepEqual(calls,[[10240,'en'],[3200,'en']])
})

test('Qwen bounds the encoder window and carries the tail into the next phrase',async()=>{
  const parts=[]
  const s=utterance(()=>1,async pcm=>{
    parts.push(pcm.length)
    return String(parts.length)
  },s=>s,()=>{},false,false)
  s.start('en')
  for(let i=0;i<250;i++) await s.push(new Float32Array(640).fill(0.5))
  assert.equal(await s.finish(),'1 2')
  assert.equal(parts.reduce((x,y)=>x+y),160000)
  assert.ok(parts.every(n=>n<=128000))
})

const {TELL_TEST_GGUF:dir,TELL_TEST_PACKS:packs,TELL_TEST_SPEECH:speech}=process.env
function verified(){
  const bytes=readFileSync(dir+'/'+pack.file)
  assert.equal(bytes.length,pack.size)
  assert.equal(createHash('sha256').update(bytes).digest('hex'),pack.sha256)
  return bytes.buffer
}
test('Qwen GPU graph covers the pinned encoder, prompt prefill and KV decoding',{skip:!dir},()=>{
  const model=indexGGUF(verified(),true)
  assert.deepEqual(model.cfg['general.languages'],pack.languages)
  const vocab=tokenizer(model.cfg)
  assert.throws(()=>vocab.prompt('xx'),/Unsupported/)
  for(const code of pack.languages) assert.ok(vocab.prompt(code).length>=18)
  const ids=vocab.prompt('en')
  assert.deepEqual(ids,[151644,8948,198,151645,198,151644,872,198,151669,151670,151645,198,151644,77091,198,11528,6364,151704])
  assert.ok(model.groups.every(g=>g.size>0 && g.size<=128*1024*1024))
  for(const [frames,t] of [[50,7],[100,13],[101,14],[553,72],[800,104]]){
    const g=qwenGraph(model,frames,ids)
    assert.equal(g.prefix,ids.length+t)
    assert.equal(g.state[0],g.prefix-1)
    assert.equal(g.state[8+9+t],151670)
    assert.ok(g.peak*4<=128*1024*1024)
    assert.equal(g.init.filter(a=>a[1]==='scores').length,18)
    for(const list of [g.init,g.step]) assert.equal(list.filter(a=>a[1]==='qwen_cache').length,28)
    const jobs=[...g.init,...g.step,...g.head]
    assert.ok(jobs.length<=1536)
    for(const [group,,n,m,args] of jobs){
      assert.ok(model.groups[group] && n>0 && n<=65535 && m>0 && m<=65535)
      assert.ok(args.length<=16 && args.every(v=>Number.isInteger(v) && v>=0))
    }
  }
  assert.throws(()=>qwenGraph(model,801,ids),/length/)
})

test('Qwen WASM reuses a real model and clears VAD, prompts and drafts',{skip:!dir || !packs},async()=>{
  const vad=gunzipSync(readFileSync(packs+'/'+detector.file))
  const drafts=[]
  const s=await qwen({model:verified(),vad,backend:'wasm'},text=>drafts.push(text),read)
  const silent=new Float32Array(640)
  s.start('ro')
  await s.push(silent)
  assert.equal(await s.finish(),'')
  if(!speech) return
  const bytes=readFileSync(speech)
  const samples=Float32Array.from(new Int16Array(bytes.buffer,bytes.byteOffset,bytes.length/2),v=>v/32768)
  async function feed(end,preview){
    s.start('en')
    for(let i=0;i<end;i+=640) await s.push(samples.subarray(i,i+640),preview)
  }
  await feed(samples.length/2,true)
  assert.ok(drafts.some(Boolean))
  s.cancel()
  s.start('en')
  assert.equal(await s.finish(),'')
  drafts.length=0
  await feed(samples.length,true)
  const final=await s.finish()
  assert.ok(final && drafts.some(text=>text!==final))
  await feed(samples.length,false)
  assert.equal(await s.finish(),final)
})
