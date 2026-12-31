import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, controller, navigationCommand } from '../docs/core/fields.js'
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
  for (const text of ['Yes!', 'Checked.', 'check', 'on', 'True', 'tick']) {
    assert.equal(parse({type:'checkbox'},text),true)
  }
  for (const text of ['No...', 'Unchecked!', 'not checked', 'off', 'false', 'untick']) {
    assert.equal(parse({type:'checkbox'},text),false)
  }
  assert.equal(parse({type:'password'}, 'text'), null)
})
test('spoken email, passenger limits and punctuation', () => {
  const travelers = {type:'number',min:1,max:12}
  for (const phrase of ['two','Two.','Two...','TWO…','two travelers','2']) {
    assert.equal(parse(travelers,phrase),'2')
  }
  assert.equal(parse({type:'number'},'two'),'2')
  assert.equal(parse({type:'number',min:'',max:''},'unknown'),null)
  assert.equal(parse({type:'number',min:'',max:''},'-1.5.'),'-1.5')
  assert.equal(parse({type:'text'},'two'),'two')
  for (const type of ['text','search','tel','url']) {
    assert.equal(parse({type},'Paris...'),'Paris')
    assert.equal(parse({type},'Paris Paris.'),'Paris Paris')
  }
  assert.equal(parse(travelers,'zero'),null)
  assert.equal(parse(travelers,'thirteen'),null)
  assert.equal(parse(travelers, '13'), null)
  assert.equal(parse({type:'email'},'Alex at example dot com.'),'alex@example.com')
  assert.equal(parse({type:'textarea'}, 'Yes.'),'Yes.')
})
test('commands move focus, reject invalid input, and undo in the right field', () => {
  const field = (name,type,value) => ({type,value,labels:[{textContent:name,firstChild:{textContent:name}}],dataset:{},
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
test('skip and back move without validating, editing or creating undo entries',()=>{
  assert.equal(navigationCommand('Next field.'),'skip')
  assert.equal(navigationCommand('Previous field.'),'back')
  for (const phrase of ['back pain', 'skip this', 'type back', 'Backpack', 'Bag.']) {
    assert.equal(navigationCommand(phrase),null)
  }
  let target, edits=0
  const fields=['email','checkbox','text'].map(type=>({
    type,value:'original',checked:true,labels:[{textContent:type,firstChild:{textContent:type}}],
    dataset:{},focus(){},classList:{add(){},remove(){}},dispatchEvent(){edits++}
  }))
  const ctrl=controller({elements:fields,addEventListener(){},reset(){}},name=>{target=name})
  const prompts=[]
  const answer=text=>ctrl.apply(text,()=>prompts.push(target))
  assert.throws(()=>answer('Back!'),/first field/)
  answer(' SKIP... ')
  answer('skip')
  assert.throws(()=>answer('Skip.'),/last field/)
  answer('Back…')
  answer('back')
  assert.deepEqual(prompts,['checkbox','text','checkbox','email'])
  assert.equal(fields[1].checked,true)
  assert.ok(fields.every(f=>f.value==='original'))
  assert.equal(edits,0)
  assert.throws(()=>answer('undo'),/No voice edit/)
})
test('back keeps the old answer through skip and retries, then replaces it with one undoable edit',()=>{
  for (const type of ['text','textarea','email']) {
    const original=type==='email'?'old@example.org':'First answer'
    const fields=[type,'number'].map(type=>({
      type,value:original,selectionStart:original.length,selectionEnd:original.length,
      labels:[{firstChild:{textContent:type}}],dataset:{},focus(){},classList:{add(){},remove(){}},
      setRangeText(){assert.fail('Back must replace the whole answer')},dispatchEvent(){}
    }))
    const ctrl=controller({elements:fields,addEventListener(){},reset(){}},()=>{})
    ctrl.apply('skip')
    ctrl.apply('back')
    ctrl.apply('skip')
    assert.equal(fields[0].value,original)
    ctrl.apply('previous field')
    if (type==='email') assert.throws(()=>ctrl.apply('invalid'))
    assert.equal(fields[0].value,original)
    const answer=type==='email'?'new@example.org':'New answer'
    ctrl.apply(answer)
    assert.equal(fields[0].value,answer)
    ctrl.apply('undo')
    assert.equal(fields[0].value,original)
  }
})
test('guided answers advance once, including an unchecked box, and stop on the last field',()=>{
  const fields=['Email','Travel dates flexible','Next'].map((name,index)=>({
    type:index===0?'email':'checkbox',value:'',checked:true,
    labels:[{textContent:name,firstChild:{textContent:name}}],dataset:{},
    focus(){},classList:{add(){},remove(){}},dispatchEvent(){}
  }))
  let target
  const ctrl=controller({elements:fields,addEventListener(){},reset(){}},name=>{target=name})
  const prompts=[]
  const answer=text=>ctrl.apply(text,()=>prompts.push(target))
  assert.throws(()=>answer('wrong'))
  assert.equal(target,'Email')
  answer('sam at example dot com')
  assert.throws(()=>answer('unsure'))
  assert.equal(target,'Travel dates flexible')
  answer('No.')
  assert.equal(fields[1].checked,false)
  answer('yes')
  assert.equal(target,'Next')
  assert.deepEqual(prompts,['Travel dates flexible','Next'])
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
  assert.equal(ggufPacks.length,6)
  for (const pack of ggufPacks) {
    assert.equal(packFor(pack.engine === 'parakeet' ? 'auto' : 'en',pack.engine),pack)
    assert.equal(packFor('xx',pack.engine),undefined)
    assert.equal(new Set(pack.languages).size,pack.languages.length)
  }
  assert.equal(packFor('ro','canary'),undefined)
  assert.equal(packFor('ro','canary-v2').engine,'canary-v2')
  assert.equal(packFor('ja','cohere'),packFor('en','cohere'))
  assert.equal(packFor('en','parakeet'),packFor('auto','parakeet'))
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

test('spoken choices ignore unavailable and ambiguous options', () => {
  const field={type:'select-one', options:[
    {value:'',text:'Choose a seat'}, {value:'1',text:'One',disabled:true},
    {value:'2',text:'2'}, {value:'3',text:'Three',hidden:true},
    {value:'4',text:'Window seat'}, {value:'5',text:'Window seat'}
  ]}
  assert.equal(parse(field,'Choose a seat'),null)
  assert.equal(parse(field,'One'),null)
  assert.equal(parse(field,'Two.'),'2')
  assert.equal(parse(field,'Three'),null)
  assert.equal(parse(field,'window seat'),null)
  assert.equal(parse(field,'option two'),'4')
  assert.equal(parse(field,'option 4'),null)
})

test('spoken clock times and local date-time answers', () => {
  const now=new Date(2025,11,31,23)
  const clock=phrase=>parse({type:'time'},phrase,now)
  const appointment=phrase=>parse({type:'datetime-local'},phrase,now)
  assert.equal(clock('two thirty p.m.'),'14:30')
  assert.equal(clock('nine oh five'),'09:05')
  assert.equal(clock('12 AM'),'00:00')
  assert.equal(clock('noon'),'12:00')
  assert.equal(clock('23:59:40'),'23:59:40')
  for (const phrase of ['24:00','1:60','13 PM','8:00:61','sometime']) assert.equal(clock(phrase),null)
  assert.equal(appointment('Tomorrow at two thirty PM.'),'2026-01-01T14:30')
  assert.equal(appointment('Next Friday 2:30 pm'),'2026-01-02T14:30')
  assert.equal(appointment('May 1st, 2030 at one thirty PM'),'2030-05-01T13:30')
  assert.equal(appointment('2027-05-20T14:30'),'2027-05-20T14:30')
  assert.equal(appointment('February 29, 2027 at midnight'),null)
  assert.equal(appointment('Next Friday'),null)
  assert.equal(appointment('May 1, 2030'),null)
  assert.equal(parse({type:'month'},'May 2030'),'2030-05')
  assert.equal(parse({type:'week'},'Week five of 2030'),'2030-W05')
})

test('today and now use the local date and current minute', () => {
  for (const [now,day,time] of [
    [new Date(2028,1,29,23,59,58),'2028-02-29','23:59'],
    [new Date(2028,2,1,0,3,12),'2028-03-01','00:03']
  ]) {
    for (const phrase of ['Today.', 'Now...', 'now…']) {
      assert.equal(parse({type:'date'}, phrase, now),day)
      assert.equal(parse({type:'datetime-local'}, phrase, now),day+'T'+time)
    }
    assert.equal(parse({type:'time'}, 'Now!', now),time)
    assert.equal(parse({type:'datetime-local'}, 'today at noon', now),day+'T12:00')
    assert.equal(parse({type:'date'}, 'No...', now),null)
    assert.equal(parse({type:'text'}, 'today', now),'today')
  }
})
