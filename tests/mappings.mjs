import test from 'node:test'
import assert from 'node:assert/strict'
import {applyMappings,loadMappings,saveMappings} from '../extension/mappings.js'
import {modeCommand} from '../docs/core/commands.js'

const rule=(from,to,engine='')=>({from,to,engine})

test('general and per-model corrections share the same processing order',()=>{
  const rules=[rule('say it','tell'),rule('tell','Tell Voice','blood'),rule('voice','Speech')]
  assert.equal(applyMappings('Say it twice. Say it!','blood',rules),'Tell Speech twice. Tell Speech!')
  assert.equal(applyMappings('Say it twice.','whisper',rules),'tell twice.')
  assert.equal(applyMappings('Say it twice.','blood',rules.toReversed()),'tell twice.')
  assert.equal(applyMappings('One.','blood',[rule('one','one one')]),'one one.')
})

test('mappings use whole words, literal punctuation and replacement text',()=>{
  const rules=[rule('lume','World'),rule('C++','$1'),rule('chat gpt','ChatGPT'),rule('a.b','a+b')]
  assert.equal(applyMappings('LUME, glume, lumeț. C++! CHAT   GPT. A.B, axb.','blood',rules),
    'World, glume, lumeț. $1! ChatGPT. a+b, axb.')
  assert.equal(applyMappings('My um friend.','cohere',[rule('um','')]),'My friend.')
  assert.equal(applyMappings('Um.','cohere',[rule('um','')]),'')
})

test('the initial TinyASR corrections are editable and deleting all of them persists',async t=>{
  const local={async get(){return this.data || {}},async set(data){this.data=data}}
  globalThis.chrome={storage:{local}}
  t.after(()=>delete globalThis.chrome)
  const initial=await loadMappings()
  for (const mode of ['navigation','dictation','chat']) {
    const phrase='Change the mode '+mode+'.'
    assert.equal(modeCommand(applyMappings(phrase,'blood',initial)),mode)
    assert.equal(applyMappings(phrase,'qwen',initial),phrase)
    const longer='Please '+phrase
    assert.equal(applyMappings(longer,'blood',initial),longer)
    for (const misheard of ['Pay job.', 'Put a job.']) {
      assert.equal(applyMappings(misheard,'blood',initial,mode),mode==='navigation'?'page up':misheard)
      assert.equal(applyMappings(misheard,'whisper',initial,mode),misheard)
      assert.equal(applyMappings('Put a job on hold.','blood',initial,mode),'Put a job on hold.')
    }
  }
  await saveMappings([])
  assert.deepEqual(await loadMappings(),[])
  const edited=[rule('test','demo'),rule('test','demo','canary-v2')]
  await saveMappings(edited)
  assert.deepEqual(await loadMappings(),edited)
})
