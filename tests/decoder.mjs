import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {ggufPacks} from '../docs/engine/catalog.js'
import {indexGGUF,encoderGraph} from '../docs/engine/gguf.js'
import {decoderGraph,collect} from '../docs/engine/decoder.js'

test('the decoder stops a repeated sequence spanning two GPU batches',()=>{
  const g={prefix:2,limit:12,vocab:64,end:3}
  const state=new Uint32Array(22), result=new Uint32Array(14)
  state.set([42,43,42,43,42,43],10)
  state[2]=6
  assert.equal(collect(g,state,result,0),false)
  assert.equal(result[0],6)
  state.set([42,43,44,45],16)
  state[2]=10
  assert.equal(collect(g,state,result,6),true)
  assert.equal(result[0],8)
  assert.deepEqual([...result.slice(2,10)],[42,43,42,43,42,43,42,43])
})

test('Whisper validates auto language, token bounds and device errors before spelling',()=>{
  const g={prefix:4,limit:4,vocab:100,end:80,firstLanguage:82,languages:5,whisper:true}
  const state=new Uint32Array(16), result=new Uint32Array(6)
  state[1]=1
  state[2]=2
  state.set([81,83,90,91,34,55],8)
  assert.equal(collect(g,state,result,0),true)
  assert.deepEqual([...result],[2,83,34,55,0,0])
  for(const [index,value] of [[9,81],[9,87],[13,80],[13,99],[2,5],[7,1]]){
    const bad=state.slice()
    bad[index]=value
    assert.throws(()=>collect(g,bad,result,0),/Invalid/)
  }
})

test('TDT keeps frame ties and rejects blank IDs, backwards frames and out-of-range times',()=>{
  const g={prefix:0,limit:20,tdt:true,t:4,vocab:8198,end:8192}
  const state=new Uint32Array(48),result=new Uint32Array(42)
  state.set([9,1,10,1,11,3],8)
  state[1]=1
  state[2]=3
  assert.equal(collect(g,state,result,0),true)
  assert.deepEqual([...result.slice(0,8)],[3,0,9,1,10,1,11,3])
  for(const [index,value] of [[12,8192],[12,8194],[13,0],[13,4]]){
    const bad=state.slice()
    bad[index]=value
    assert.throws(()=>collect(g,bad,result,0),/Invalid/)
  }
})

const folder=process.env.TELL_TEST_GGUF
for(const pack of ggufPacks.filter(pack=>pack.engine!=='qwen')){
  test(pack.title+' builds a bounded GPU decoder for short and full audio',{skip:!folder},()=>{
    const m=indexGGUF(readFileSync(folder+'/'+pack.file).buffer,true)
    const tdt=m.arch==='parakeet'
    const prompt=tdt?[]:m.whisper?[50258,0,50359,50363]:[4,7,2]
    for(const frames of [88,3000]){
      let jobs=0
      const {output}=encoderGraph(m,frames,()=>jobs++)
      const g=decoderGraph(m,output/m.d,prompt)
      const ops=[...g.init,...g.step,...g.head,...g.advance]
      assert.ok(jobs+ops.length<=1536)
      assert.ok(g.peak*4<=128*1024*1024 && g.state.byteLength<=256*1024)
      assert.deepEqual([...g.state.slice(8,8+g.prefix)],prompt)
      const selection=tdt?g.step:g.head
      const candidates=selection.at(-2), choice=selection.at(-1)
      assert.equal(candidates[1],'candidates')
      assert.equal(choice[1],'choose')
      assert.equal(candidates[2],Math.ceil((m.whisper||tdt?g.end+1:g.vocab)/512))
      assert.equal(choice[4][9],candidates[2])
      assert.ok(choice[4][8]+2*candidates[2]<=g.peak)
      for(const [group,name,n,y,args,z=1] of ops){
        assert.ok(m.groups[group].size<=128*1024*1024)
        assert.ok(n>0 && n<=65535 && y>0 && y<=65535)
        assert.ok(args.length<=16 && args.every(a=>Number.isInteger(a) && a>=0))
        if(name.startsWith('mm')){
          assert.equal(args[0]%4,0)
          assert.equal(args[2]%4,0)
          if(z===2) assert.equal(args.length,12)
        }
        if(name.startsWith('mv')){
          assert.equal(args[3]%128,0)
          if(name==='mv12' || name==='mv13') assert.equal(args[3]%256,0)
          if(y===3){
            assert.equal(args[8],n)
            assert.equal(args[9],m.rotary?n/2:n)
            assert.equal(args.length,14)
          }
        }
      }
      if(tdt){
        assert.equal(g.step.filter(([,name])=>name==='lstm').length,2)
        assert.equal(g.limit,g.t*5)
      }else{
        const layers=m.groups.length-m.decoderGroup-1
        assert.equal(g.step.filter(([,name])=>name==='attend').length,2*layers)
        assert.equal(g.step.filter(([,name,,y])=>name==='mv12' && y===3).length,layers)
        assert.equal(g.init.filter(([,name,,,,z])=>name==='mm12' && z===2).length,layers)
      }
      if(m.whisper){
        assert.equal(g.state[g.words+220],1)
        assert.equal(g.state[g.words+g.end],1)
        assert.equal(g.state[g.words+1],3)
        assert.equal(g.languages,99)
      }
    }
  })
}
