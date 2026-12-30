import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, controller } from '../docs/core/fields.js'
import { allPacks, ggufPacks, modelUrl, packFor } from '../docs/engine/catalog.js'
import { readFileSync } from 'node:fs'

test('local calendar boundaries and ambiguous dates', () => {
  const date = text => parse({type:'date'}, text, new Date(2025,11,31,23))
  assert.equal(date('Tomorrow!'), '2026-01-01')
  assert.equal(date('Next Friday.'), '2026-01-02')
  assert.equal(date('2028-02-29'), '2028-02-29')
  assert.equal(date('2027-02-29'), null)
  assert.equal(date('1/2/30'), null)
})
test('only an exact choice or explicit checkbox command modifies a control', () => {
  const field = {type:'select-one', options:[{value:'NY', text:'New York'}]}
  assert.equal(parse(field,'New York.'), 'NY')
  assert.equal(parse(field,'York'), null)
  assert.equal(parse({type:'checkbox'}, 'Uncheck.'), false)
  assert.equal(parse({type:'checkbox'}, 'maybe'), null)
  assert.equal(parse({type:'password'}, 'text'), null)
})
test('spoken email, passenger limits and punctuation', () => {
  const travelers = {type:'number',min:1,max:12}
  assert.equal(parse(travelers, 'Two travelers.'), '2')
  assert.equal(parse(travelers, '13'), null)
  assert.equal(parse({type:'email'},'Alex at example dot com.'),'alex@example.com')
  assert.equal(parse({type:'textarea'}, 'Yes.'),'Yes.')
})
test('commands move focus, reject invalid input, and undo in the right field', () => {
  const field = (name,type,value) => ({type,value,labels:[{firstChild:{textContent:name}}],dataset:{},
    focus(){},classList:{add(){},remove(){}},dispatchEvent(){}})
  const fields = [field('Email','email',''),field('Dates','checkbox','')]
  fields[1].checked = false
  const ctrl = controller({elements:fields,addEventListener(){},reset(){}},()=>{})
  assert.throws(()=>ctrl.apply('not an email'))
  ctrl.apply('Alice at example dot com.')
  ctrl.apply('Next field.')
  ctrl.apply('check')
  ctrl.apply('go to email')
  ctrl.apply('Undo.')
  assert.equal(fields[1].checked,false)
  assert.equal(fields[0].value,'alice@example.com')
  ctrl.apply('undo')
  assert.equal(fields[0].value,'')
})
test('language packs are shared and verifiable', () => {
  assert.equal(packFor('ro'),packFor('sq'))
  assert.equal(packFor('en'),packFor('uk'))
  assert.equal(packFor('en','blood'),packFor('en'))
  assert.equal(packFor('en','tiny'),undefined)
  for (const pack of allPacks) {
    assert.match(pack.sha256,/^[0-9a-f]{64}$/)
    assert.match(modelUrl(pack),/^https:\/\/huggingface\.co\/[^/]+\/[^/]+\/resolve\/[a-f0-9]{40}\//)
    assert.ok(modelUrl(pack).endsWith('/'+pack.file))
  }
})
test('multilingual model choices use a single pinned file per engine', () => {
  assert.equal(ggufPacks.length,5)
  for (const pack of ggufPacks) {
    assert.equal(packFor(pack.engine === 'parakeet' ? 'auto' : 'en',pack.engine),pack)
    assert.equal(packFor('xx',pack.engine),undefined)
    assert.equal(new Set(pack.languages).size,pack.languages.length)
  }
  assert.equal(packFor('ro','canary'),undefined)
  assert.equal(packFor('ro','canary-v2').engine,'canary-v2')
  assert.equal(packFor('ja','cohere'),packFor('en','cohere'))
  assert.equal(packFor('en','parakeet'),undefined)
  assert.equal(packFor('en','unknown'),undefined)
})
test('the portable runtime exposes both TinyASR and GGUF worker APIs', () => {
  const mod = new WebAssembly.Module(readFileSync(new URL('../docs/vendor/blood-stt/stt.wasm',import.meta.url)))
  const exports = WebAssembly.Module.exports(mod).map(e=>e.name)
  for (const name of ['tell_load','tell_start','tell_step','tell_cancel',
    'tell_gguf_load','tell_gguf_start','tell_gguf_step','tell_gguf_cancel','tell_gguf_preview']) {
    assert.ok(exports.includes(name), name)
  }
  assert.deepEqual(WebAssembly.Module.imports(mod), [{module:'env',name:'now',kind:'function'}])
})
