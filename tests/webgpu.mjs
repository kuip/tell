import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {recoverable} from '../docs/engine/recognition.js'
import {readZipformer,encode,search,unpack} from '../docs/engine/zipformer.js'
import {hasDot} from '../docs/engine/runtimes.js'

test('only the GPU binaries import the asynchronous bridge',{skip:!hasDot},()=>{
  for (const name of ['stt','stt-dot','stt-gpu','stt-decode']) {
    const bytes=readFileSync(new URL('../docs/vendor/blood-stt/'+name+'.wasm',import.meta.url))
    const mod=new WebAssembly.Module(bytes)
    assert.equal(WebAssembly.Module.imports(mod).some(i=>i.name==='gpu_pass'),name==='stt-gpu' || name==='stt-decode')
  }
})

for (const failing of ['push','finish']) {
  test('GPU failure at '+failing+' replays only the active recording, once',async t=>{
    t.mock.method(console,'warn',()=>{})
    const text=[],frames=[]
    let dropped=0,loads=0,language
    const old={start(){},cancel(){},push(){},finish(){}}
    old[failing]=async frame=>{if(!frame || frame[0]===3) throw Error('lost')}
    const session=recoverable(old,{destroy(){dropped++}},async partial=>{
      loads++
      return {
        start(code){language=code},
        push(frame){frames.push(frame[0]);partial(String(frame[0]))},
        finish(){return frames.join(',')}
      }
    },s=>text.push(s))
    session.start('en')
    await session.push([1])
    session.cancel()
    session.start('uk')
    await session.push([2])
    await session.push([3])
    assert.equal(await session.finish(),'2,3')
    assert.equal(language,'uk')
    assert.deepEqual(text,[])
    session.start('en')
    await session.push([4])
    assert.deepEqual(text,['4'])
    assert.equal(dropped,1)
    assert.equal(loads,1)
    assert.equal(session.stats,undefined)
  })
}

test('beam backtracking keeps token frames and rejects bad links and masked tokens',()=>{
  const state=new Float32Array(9+8*3), tokens=new Uint32Array(8)
  state.set([2,1,9,0,0,-2,-1])
  state.set([4,0],9)
  state.set([17,1],25)
  unpack(state,tokens,3,[0,4,17])
  assert.deepEqual([...tokens],[0,2,4,0,17,2,0,0])
  assert.throws(()=>unpack(state,tokens,3,[0,4]),/Invalid beam/)
  state[26]=9
  assert.throws(()=>unpack(state,tokens,3,[0,4,17]),/Invalid beam/)
})

test('TinyASR beam projection starts on a vector boundary after any vocabulary',()=>{
  const model={cfg:{context:2},tensor:()=>({offset:0})}
  for(let n=4;n<8;n++){
    const ids=Uint32Array.from({length:n},(_,i)=>i+10)
    const commands=[]
    const beam=search(model,3,ids,(name,x,y,args)=>commands.push({name,args}))
    const projected=commands[0].args[2]
    assert.equal(projected%4,0)
    assert.ok(projected>=beam.state+beam.initial.length)
    assert.deepEqual([...beam.initial.slice(beam.count)],[...ids])
    const joints=commands.filter(c=>c.name==='joint')
    assert.deepEqual(joints.map(c=>c.args[5]),[projected,projected+512,projected+1024])
  }
})

const packs=process.env.TELL_TEST_PACKS
test('English pack uses the duration decoder, language offsets and bounded scratch',{skip:!packs},()=>{
  const bytes=gunzipSync(readFileSync(packs+'/en-ru-uk.tzf.gz'))
  const m=readZipformer(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength))
  assert.equal(m.beam,false)
  const languages=[]
  for(const lang of [0,1,2]){
    const {peak,frames}=encode(m,3200,lang,(name,x,y,params)=>{
      if(name==='biasnorm' && !params[4]) languages.push(params[5])
      if(name==='mm'){
        for(const index of [0,1,2,4,5]) assert.equal(params[index]%4,0)
        if(params[6]!==0xffffffff) assert.equal(params[6]%4,0)
      }
      assert.ok(x>0 && x<=65535 && y>0 && y<=65535)
      assert.ok(params.length<=16 && params.every(Number.isInteger))
    })
    assert.ok(peak*4<128*1024*1024)
    assert.ok(frames<=800)
  }
  assert.equal(new Set(languages).size,3)
})
