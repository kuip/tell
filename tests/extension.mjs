import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runtimeFiles} from '../extension/assets.mjs'
import {fieldReader,systemVoice} from '../extension/reader.js'

test('the unpacked extension contains the current Pages styles and speech runtime', () => {
  for (const file of runtimeFiles) {
    const source = readFileSync(new URL('../docs/'+file,import.meta.url))
    const copy = readFileSync(new URL('../extension/runtime/'+file,import.meta.url))
    assert.ok(copy.equals(source), file+' is out of date. Run npm run build:extension.')
  }
})

test('field reading matches the language and excludes network and extension voices', () => {
  const online={voiceName:'Online',lang:'de-DE',remote:true}
  const plugin={voiceName:'Plugin',lang:'de-DE',remote:false,extensionId:'other'}
  const local={voiceName:'English',lang:'en-US',remote:false}
  const german={voiceName:'German',lang:'de-AT',remote:false}
  assert.equal(systemVoice([online,plugin],'de-DE'),undefined)
  assert.equal(systemVoice([online,plugin,local,german],'de-DE'),german)
  assert.equal(systemVoice([local,german],'de-AT'),german)
  assert.equal(systemVoice([local,german],'es'),local)
})

test('starting dictation during voice lookup cancels the pending announcement', async () => {
  let resolve
  const voices=new Promise(done=>{resolve=done})
  const events=[]
  const reader=fieldReader({
    getVoices:()=>voices,
    speak:text=>events.push(text),
    stop:()=>events.push('stop')
  },active=>events.push(active))
  const reading=reader.speak({lang:'en',label:'First name'})
  reader.stop()
  resolve([{voiceName:'Local',lang:'en',remote:false}])
  await reading
  assert.deepEqual(events,[true,false])
})
