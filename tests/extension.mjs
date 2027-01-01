import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runtimeFiles} from '../extension/assets.mjs'
import {fieldReader,systemVoice} from '../extension/reader.js'
import {formatDictation} from '../extension/dictation.js'
import {browserCommand,chatSendCommand,modeCommand} from '../docs/core/commands.js'
import {savedMode} from '../extension/settings.js'
import {spokenAddress,webAddress} from '../docs/core/address.js'

test('mode commands are whole utterances and a saved mode supersedes the old switch',()=>{
  for (const mode of ['navigation','dictation','chat']) {
    assert.equal(modeCommand('Change to mode '+mode+'.'),mode)
    assert.equal(savedMode({mode,dictation:false}),mode)
  }
  assert.equal(modeCommand(' CHANGE to Mode,   Dictation! '),'dictation')
  for (const text of ['chat','Change to mode','Change to mode test','Change to mode chat now','I say change to mode chat.']) {
    assert.equal(modeCommand(text),undefined)
  }
  assert.equal(savedMode({}),'navigation')
  assert.equal(savedMode({dictation:true}),'dictation')
  assert.equal(savedMode({dictation:false}),'navigation')
})

test('Page up and Page down are whole Navigation commands',()=>{
  for (const direction of ['up','down']) {
    assert.deepEqual(browserCommand('Page '+direction+'.'),{kind:'scroll',direction})
    assert.deepEqual(browserCommand('PAGE-'+direction+'!'),{kind:'scroll',direction})
    assert.equal(browserCommand('Move a page '+direction),null)
    assert.equal(browserCommand('Page '+direction+' once.'),null)
  }
})

test('chat sending requires a single isolated word',()=>{
  for (const word of ['Send.', 'Send...', 'Send…', 'send', ' SEND! ']) {
    assert.equal(chatSendCommand(word,true),true)
    assert.equal(chatSendCommand(word,false),false)
    assert.equal(chatSendCommand(word),false)
  }
  for (const phrase of ['Send it.', 'Click send', 'send send', 'Hello. Send.', 'Send... later', 'Hello. Send...', 'Please send this.', 'sent.', 'Send a message.']) {
    assert.equal(chatSendCommand(phrase,true),false)
  }
})

test('dictation formats standalone and inline breaks without adding spaces to new lines',()=>{
  for (const phrase of ['New line.', 'NEW LINE!', 'newline', ' new-line ']) {
    assert.equal(formatDictation(phrase),'\n')
  }
  assert.equal(formatDictation('New paragraph.'),'\n\n')
  assert.equal(formatDictation('One, new line, two. New paragraph! Three.'),'One\ntwo.\n\nThree.')
  assert.equal(formatDictation('New line. New line. Text.'),'\n\nText.')
  assert.equal(formatDictation('Back. Click Send. New lines and new paragraphs.'),'Back. Click Send. New lines and new paragraphs.')
})

test('dictation inserts spoken punctuation once, alone or in a phrase',()=>{
  for (const [spoken,mark] of [['COMMA.',','],['Period.','.'],['Question mark?', '?'],['Exclamation mark!', '!']]) {
    assert.equal(formatDictation(spoken),mark)
  }
  assert.equal(formatDictation('Hello, comma  world period. Are you ready? Question mark. Yes exclamation mark.'),'Hello, world. Are you ready? Yes!')
  assert.equal(formatDictation('Hi comma new line next period new paragraph End exclamation mark.'),'Hi,\nnext.\n\nEnd!')
  assert.equal(formatDictation('Command periods and question marks.'),'Command periods and question marks.')
})

test('dictation separates sentences and keeps decimals, domains and initials intact',()=>{
  assert.equal(formatDictation('First.Second?Yes!  Next.'),'First. Second? Yes! Next.')
  assert.equal(formatDictation('“Ready?”She nodded. New line. “Go!”'),'“Ready?” She nodded.\n“Go!”')
  const original='Price 3.14. Visit example.com in the U.S.A.'
  assert.equal(formatDictation(original),original)
})

test('address input keeps typed paths intact and expands spoken punctuation',()=>{
  assert.equal(webAddress(' ExAmple.org/Case?dash=x#Part '),'https://example.org/Case?dash=x#Part')
  assert.equal(webAddress('http://localhost:4173/test'),'http://localhost:4173/test')
  assert.equal(webAddress('127.0.0.1:4173'),'https://127.0.0.1:4173/')
  assert.equal(webAddress(spokenAddress('Example dot com.')),'https://example.com/')
  assert.equal(webAddress(spokenAddress('W W W dot Example dot org slash my dash page.')),'https://www.example.org/my-page')
  assert.equal(webAddress(spokenAddress('HTTP colon slash slash localhost colon 8080.')),'http://localhost:8080/')
  for (const value of ['', 'https://', 'example.', 'example.c', 'unfinished', '123', 'bad domain.com',
    'chrome://extensions', 'file:///etc/hosts', 'javascript:alert(1)', 'data:text/html,hello',
    'https://user:pass@example.org', 'invalid@site.org','ftp://example.org']) {
    assert.equal(webAddress(value),null,value)
  }
})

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

test('email examples follow the label after a pause and finish before listening', async () => {
  const spoken=[]
  let end, completed=false
  const reader=fieldReader({
    getVoices:async()=>[{voiceName:'Local',lang:'en',remote:false}],
    speak(text,options) {spoken.push(text);end=()=>options.onEvent({type:'end'})},
    stop(){}
  },()=>{})
  await reader.speak({lang:'en',label:'Email address',description:'you@example.com'},()=>{completed=true})
  assert.deepEqual(spoken,['Email address'])
  end()
  assert.deepEqual(spoken,['Email address'])
  await new Promise(resolve=>setTimeout(resolve,400))
  assert.deepEqual(spoken,['Email address','you at example dot com'])
  assert.equal(completed,false)
  end()
  assert.equal(completed,true)
})

test('back reads the actual email after the label instead of the placeholder',async()=>{
  const spoken=[]
  let end, completed=false
  const reader=fieldReader({
    getVoices:async()=>[{voiceName:'Local',lang:'en',remote:false}],
    speak(text,options){spoken.push(text);end=()=>options.onEvent({type:'end'})},
    stop(){}
  },()=>{})
  await reader.speak({lang:'en',label:'Email',description:'you@example.com',currentValue:'alice@example.org'},()=>{completed=true})
  assert.deepEqual(spoken,['Email'])
  end()
  await new Promise(resolve=>setTimeout(resolve,400))
  assert.deepEqual(spoken,['Email','Current value: alice at example dot org'])
  assert.equal(completed,false)
  end()
  assert.equal(completed,true)
})

test('cancel during a prompt cannot restart the microphone', async () => {
  let end
  const reader=fieldReader({
    getVoices:async()=>[{voiceName:'Local',lang:'en',remote:false}],
    speak(text,options) {end=()=>options.onEvent({type:'end'})},
    stop(){}
  },()=>{})
  await reader.speak({lang:'en',label:'Destination',choices:'London, Paris'},assert.fail)
  reader.stop()
  end()
  assert.equal(reader.active,false)
})


test('browser commands reserve go to and distinguish field, link and button numbers',()=>{
  for (const phrase of ['Go to the first link - new tab.', 'Go to the 1st link, in a new tab!', 'Go to link one new tab']) {
    assert.deepEqual(browserCommand(phrase),{kind:'link',index:1,newTab:true})
  }
  assert.deepEqual(browserCommand('Go to link 6.'),{kind:'link',index:6,newTab:false})
  for (const phrase of ['go to field 5', 'Go to field number five.', 'go to the fifth field', 'go to field #5']) {
    assert.deepEqual(browserCommand(phrase),{kind:'field',index:5,newTab:false})
  }
  assert.deepEqual(browserCommand('Go to the twenty-first link'),{kind:'link',index:21,newTab:false})
  assert.deepEqual(browserCommand('Go to Example dot org slash Case.'),{kind:'url',url:'https://example.org/Case',newTab:false})
  for (const phrase of ['go to', 'go to something unknown','go to javascript:alert(1)']) {
    assert.equal(browserCommand(phrase).kind,'unknown')
  }
  for (const phrase of ['we go to school','Clicked send','pressure','Tapper','Type go to field 5','First link','send']) {
    assert.equal(browserCommand(phrase),null)
  }
})
test('button commands support exact names and numbered buttons',()=>{
  for (const [phrase,name] of [['Click Send.','send'],['press reset button','reset'],['Tap undo','undo'],['press the Save draft button!','save draft']]) {
    assert.deepEqual(browserCommand(phrase),{kind:'button',name,newTab:false})
  }
  for (const phrase of ['press button 2','Press button two.', 'Press button too.', 'Press button to.', 'tap button number 2']) {
    assert.deepEqual(browserCommand(phrase),{kind:'button',index:2,newTab:false})
  }
  assert.equal(browserCommand('Click Too.').name,'too')
  assert.equal(browserCommand('Press button to continue.').name,'to continue')
  assert.equal(browserCommand('Too.'),null)
})
