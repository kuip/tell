import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {indexGGUF,encoderGraph} from '../docs/engine/gguf.js'
import {ggufPacks} from '../docs/engine/catalog.js'
import {blood} from '../docs/engine/runtimes.js'

test('async GGUF previews slow down immediately and recover gradually without dropping audio',async t=>{
  let now=0, address=16, frames=0, attempts=0
  const updates=[]
  t.mock.method(performance,'now',()=>now)
  const memory=new WebAssembly.Memory({initial:1})
  function write(ptr,text){
    return new TextEncoder().encodeInto(text,new Uint8Array(memory.buffer,ptr,128)).written
  }
  const fake={
    gpu:true,memory,
    blood_alloc(n){const p=address;address+=Math.ceil(n/16)*16;return p},
    blood_free(){},tell_gguf_load:()=>1n,tell_gguf_start:()=>true,tell_gguf_cancel(){},
    async tell_gguf_step(handle,pcm,n,last,out){
      if(last) return write(out,'Final')
      frames++
      return -1
    },
    async tell_gguf_preview(handle,out){
      await Promise.resolve()
      attempts++
      if(attempts===1) return -1
      now+=attempts===3 ? 400 : 40
      return write(out,'Draft '+attempts)
    }
  }
  const session=blood(fake,{model:Buffer.from('GGUF'),vad:Buffer.alloc(8)},s=>updates.push(s))
  const frame=new Float32Array(640)
  const feed=async(n,allow=true)=>{for(let i=0;i<n;i++) await session.push(frame,allow)}
  session.start('en')
  await feed(16)
  assert.equal(attempts,1)
  await feed(1)
  assert.deepEqual(updates,['Draft 2'])
  await feed(7)
  assert.equal(attempts,2)
  await feed(1) // 320 ms when fast
  assert.equal(attempts,3)
  await feed(19)
  assert.equal(attempts,3)
  await feed(1) // 800 ms after a 400 ms decode
  assert.equal(attempts,4)
  await feed(13)
  assert.equal(attempts,4)
  await feed(1) // recovery to a 548 ms interval, rounded up to a frame
  assert.equal(attempts,5)
  await feed(30,false)
  assert.equal(attempts,5)
  assert.equal(frames,89)
  assert.equal(await session.finish(),'Final')
  session.start('en')
  await feed(24)
  assert.equal(attempts,7)
  session.cancel()
})

test('non-GGUF data is rejected before GPU allocation',()=>{
  assert.throws(()=>indexGGUF(new ArrayBuffer(64)),/GGUF/)
})

const folder=process.env.TELL_TEST_GGUF
for(const pack of ggufPacks.filter(pack=>pack.engine!=='qwen')){
  test(pack.title+' builds valid short and full-length WebGPU graphs',{skip:!folder},()=>{
    const data=readFileSync(folder+'/'+pack.file)
    const m=indexGGUF(data.buffer)
    const sizes=m.groups.map(g=>g.size)
    assert.ok(sizes.every(s=>s>0 && s<=128*1024*1024))
    assert.ok(sizes.reduce((a,b)=>a+b,0)<data.byteLength)
    for(const frames of [88,597+(m.whisper?1:0),3000]){
      const names=new Set()
      let jobs=0,projections=0
      const {peak,output}=encoderGraph(m,frames,(group,name,n,y,args,z=1)=>{
        jobs++
        names.add(name)
        assert.ok(sizes[group] && n>0 && y>0 && y<=65535)
        assert.ok(args.length<=16 && args.every(a=>Number.isInteger(a)&&a>=0))
        if(name.startsWith('mm')){
          assert.equal(args[0]%4,0)
          assert.equal(args[2]%4,0)
          assert.equal(args[4]%32,0)
          assert.equal(args[5]%16,0)
          if(z!==1){
            assert.equal(z,3)
            assert.equal(name,'mm12')
            assert.equal(args.length,14)
            assert.equal(new Set([args[1],args[10],args[12]]).size,3)
            projections++
          }
        }
      })
      assert.ok(jobs<=1024 && peak*4<=128*1024*1024)
      assert.equal(projections,m.layers)
      assert.equal(output,Math.ceil(frames/(m.whisper?2:8))*m.d)
      assert.equal(names.has('rotate'),m.rotary)
      assert.equal(names.has('waves'),!m.rotary && !m.whisper)
      assert.ok(names.has('mm12') && names.has('softmax'))
    }
  })
}
