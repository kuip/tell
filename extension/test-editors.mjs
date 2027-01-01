// Exercise the installed content scripts and native panel in a temporary
// browser. All editor URLs below are intercepted locally, including Docs.
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {dock} from './test-dock.mjs'
const {chromium}=await import(process.env.TELL_PLAYWRIGHT || 'playwright')
const dir=process.env.TELL_EXTENSION_DIR || fileURLToPath(new URL('.',import.meta.url))
const audio=process.env.TELL_MIC_WAV
const playback=audio && process.env.TELL_TEST_PACKS
const context=await chromium.launchPersistentContext('',{
  channel:'chromium',headless:true,viewport:null,
  args:['--host-resolver-rules=MAP huggingface.co ~NOTFOUND','--window-size=1200,820',
    '--disable-extensions-except='+dir,'--load-extension='+dir,'--use-fake-device-for-media-stream',
    ...(audio?['--use-file-for-fake-audio-capture='+audio]:[])]
})
try {
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker')
  const page=context.pages()[0]
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const cdp=await context.newCDPSession(page)
  await cdp.send('Browser.setPermission',{permission:{name:'microphone'},setting:'granted',origin:worker.url()})
  const settings=await context.newPage()
  await settings.goto(new URL('settings.html',worker.url()).href)
  await settings.evaluate(()=>localStorage.setItem('tell-auto-listen','false'))
  await settings.goto(new URL('panel.html',worker.url()).href)
  // This profile is offline. Check the retry controls, then the ready layout.
  await settings.waitForSelector('#transfer.error')
  await settings.selectOption('#mode','dictation')
  await settings.setViewportSize({width:360,height:700})
  assert.equal(await settings.evaluate(()=>document.documentElement.scrollHeight-innerHeight),0)
  await settings.evaluate(()=>{
    document.querySelector('#download').hidden=true
    document.querySelector('#field').textContent='Text editor'
    document.querySelector('#hint').textContent='Say “comma”, “period”, “question mark”, “exclamation mark”, “new line” or “new paragraph”.'
    document.querySelector('#cancel').hidden=false
    document.querySelector('#action').textContent='Stop listening'
    document.querySelector('#status').textContent='Listening… Pause to insert and continue.'
  })
  for (const [width,height,stage] of [[360,660,55],[360,700,69],[450,700,82.5]]) {
    await settings.setViewportSize({width,height})
    assert.deepEqual(await settings.evaluate(()=>[
      document.querySelector('.stage').getBoundingClientRect().height,
      document.documentElement.scrollHeight-innerHeight,document.documentElement.scrollWidth-innerWidth
    ]),[stage,0,0])
  }
  await settings.close()
  const fixture=(url,body)=>page.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'+body}))
  await fixture('https://editor.example/',`
    <style>body{margin:40px}div,textarea{margin:20px 0;padding:10px;min-height:30px;width:350px}</style>
    <div id="rich" aria-label="Draft" contenteditable>Keep <em>hello world</em> here.</div>
    <div id="plain" aria-label="Plain" tabindex="-1"></div>
    <div id="locked" contenteditable aria-readonly="true">No edits</div>
    <textarea id="notes" aria-label="Notes">one three</textarea><input aria-label="Next">
    <form>
      <textarea id="review" aria-label="Review" minlength="30"></textarea>
      <input id="reply" aria-label="Reply">
      <button type="button" onclick="window.sent=true">Send</button>
    </form>
    <script>
      window.edits=[]
      rich.addEventListener('input',e=>edits.push(e.inputType))
    </script>`)
  await page.goto('https://editor.example/')
  const rich=page.locator('#rich')
  const select=(from,to)=>rich.evaluate((f,[a,b])=>{
    f.focus()
    const text=f.querySelector('em').firstChild
    getSelection().setBaseAndExtent(text,a,text,b)
  },[from,to])
  await select(6,11)
  await page.keyboard.press('Alt+v')
  const panel=await dock(page,worker.url(),()=>{})
  await panel.wait(doc=>doc.querySelector('#progress').hidden)
  if (playback && await panel.evaluate(doc=>!doc.querySelector('#download').hidden)) {
    await panel.click('download')
    await panel.wait(doc=>doc.querySelector('#download').hidden)
  }
  const selected=name=>panel.wait((doc,name)=>doc.querySelector('#field').textContent===name,name)
  const preferences=()=>panel.evaluate(doc=>[doc.querySelector('#mode').value,doc.querySelector('#autoListen').checked])
  async function insert(text,success=true) {
    await panel.fill(text)
    await panel.click('insert')
    await panel.wait(doc=>!doc.querySelector('#words').disabled &&
      (!doc.querySelector('#words').value || doc.querySelector('#status').classList.contains('error')))
    const result=await panel.evaluate(doc=>[doc.querySelector('#words').value,doc.querySelector('#status').textContent])
    assert.equal(result[0],success?'':text,result[1])
    if (!success) await panel.click('clear')
  }
  await selected('Draft')
  assert.deepEqual(await preferences(),['dictation',false])
  await insert('<b>words</b>.')
  assert.equal(await rich.innerHTML(),'Keep <em>hello &lt;b&gt;words&lt;/b&gt;.</em> here.')
  assert.deepEqual(await page.evaluate(()=>edits),['insertText'])
  assert.equal(await panel.evaluate(doc=>doc.querySelector('#undo').disabled),true)
  await page.evaluate(()=>document.execCommand('undo'))
  assert.equal(await rich.innerHTML(),'Keep <em>hello world</em> here.')
  await select(5,5)
  await page.keyboard.press('Alt+v')
  await panel.wait(doc=>doc.querySelector('#status').textContent!=='Inserted into Draft')
  await select(2,2)
  await insert('X')
  assert.equal(await rich.innerHTML(),'Keep <em>heXllo world</em> here.')
  await rich.evaluate(f=>f.addEventListener('beforeinput',e=>e.preventDefault(),{once:true}))
  await insert('Declined',false)
  assert.equal(await rich.innerText(),'Keep heXllo world here.')
  await rich.evaluate(f=>f.append(' Manual change.'))
  await insert('Stale',false)
  assert.equal(await rich.innerText(),'Keep heXllo world here. Manual change.')
  await page.locator('#locked').press('Alt+v')
  await selected('Draft')
  const plain=page.locator('#plain')
  await plain.evaluate(f=>f.contentEditable='plaintext-only')
  await panel.mode('navigation')
  await page.waitForFunction(()=>!!document.querySelector('html > div'))
  const box=await plain.boundingBox()
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  await page.mouse.click(box.x-9,box.y+4)
  await selected('Plain')
  await panel.fill('First.\nSecond!')
  await panel.mode('dictation')
  assert.equal(await panel.evaluate(doc=>doc.querySelector('#words').value),'First.\nSecond!')
  await panel.click('insert')
  await panel.wait(doc=>!doc.querySelector('#words').value)
  assert.equal(await plain.innerText(),'First.\nSecond!')
  console.log('Passed formatted selection, literal insertion, caret moves, native undo, canceled and stale edits, and dynamic editable divs.')

  const notes=page.locator('#notes')
  await notes.press('Alt+v')
  await selected('Notes')
  await notes.evaluate(f=>f.setSelectionRange(4,4))
  await insert('two ')
  assert.equal(await notes.inputValue(),'one two three')
  assert.deepEqual(await notes.evaluate(f=>[f.selectionStart,f.selectionEnd]),[8,8])
  await panel.click('undo')
  await page.waitForFunction(()=>document.querySelector('#notes').value==='one three')
  assert.deepEqual(await notes.evaluate(f=>[f.selectionStart,f.selectionEnd]),[4,4])
  console.log('Passed textarea cursor insertion, spacing and selection restoration.')

  const review=page.locator('#review')
  // A click also selects a multiline editor with automatic listening off.
  await review.click()
  await selected('Review')
  assert.deepEqual(await preferences(),['dictation',false])
  await insert('Short')
  await insert(' phrase')
  assert.equal(await review.inputValue(),'Short phrase')

  if (playback) {
    // Override only queued finals. Leave the following Alice Smith
    // recordings, pause detection and automatic restarts untouched.
    await panel.evaluate(doc=>{
      const w=doc.defaultView
      w.dictated=['Click Send.']
      const NativeWorker=w.Worker
      w.Worker=class extends NativeWorker {
        constructor(...args) {
          super(...args)
          w.Worker=NativeWorker
          this.addEventListener('message',({data})=>{
            if (data.type==='final' && w.dictated.length) data.text=w.dictated.shift()
          })
        }
      }
    })
    await panel.click('autoListen')
    await page.waitForFunction(()=>document.querySelector('#review').value.split('Alice').length>=3,null,{timeout:25000})
    await selected('Review')
    await panel.wait(doc=>doc.querySelector('#record').classList.contains('live'))
    await panel.click('autoListen')
    assert.match(await review.inputValue(),/^Short phrase Click Send\. Alice Smith[.]? Alice Smith[.]?$/)
    assert.equal(await page.evaluate(()=>!!window.sent),false)
  }

  await panel.mode('navigation')
  assert.deepEqual(await preferences(),['navigation',false])
  const saved=await context.newPage()
  await saved.goto(new URL('panel.html',worker.url()).href)
  await saved.waitForSelector('#mode:enabled')
  assert.equal(await saved.inputValue('#mode'),'navigation')
  await saved.close()
  await page.bringToFront()
  if (playback) {
    // Hold the next prompt so the test cannot dictate into the next field.
    await panel.evaluate(doc=>{
      const tts=doc.defaultView.chrome.tts
      tts.getVoices=async()=>[{voiceName:'Local',lang:'en-US',remote:false}]
      tts.speak=async()=>{}
    })
    await panel.click('autoListen')
    await selected('Reply')
    await panel.click('autoListen')
    assert.equal((await review.inputValue()).split('Alice').length,4)
    assert.equal(await page.locator('#reply').inputValue(),'')
    await review.press('Alt+v')
    await selected('Review')
    console.log('Passed literal commands and repeated form dictation, then automatic advancement in Navigation.')
  }
  await panel.mode('dictation')
  assert.deepEqual(await preferences(),['dictation',false])
  console.log('Passed negative-tabindex editor badge, short phrases below minlength and saved mode preference.')

  // Keep the real reader, but record its output instead of playing audio.
  // Both editors already contain text and have accessible labels.
  await panel.evaluate(doc=>{
    const w=doc.defaultView
    w.readings=[]
    w.chrome.tts.getVoices=async()=>[{voiceName:'Local',lang:'en-US',remote:false}]
    w.chrome.tts.speak=async(text,{onEvent})=>{
      w.readings.push(text)
      onEvent({type:'end'})
    }
  })
  const readings=()=>panel.evaluate(doc=>doc.defaultView.readings)
  await panel.click('autoRead')
  await notes.press('Alt+v')
  await selected('Notes')
  assert.deepEqual(await readings(),[])
  if (playback) {
    await notes.evaluate(f=>f.setSelectionRange(4,4))
    await panel.click('autoListen')
    await page.waitForFunction(()=>document.querySelector('#notes').value.split('Alice').length>=3,null,{timeout:20000})
    await selected('Notes')
    assert.match(await notes.inputValue(),/^one Alice Smith[.]? Alice Smith[.]? three$/)
  }
  await page.locator('#rich em').click()
  await selected('Draft')
  if (playback) {
    await panel.wait(doc=>doc.querySelector('#record').classList.contains('live'))
    await panel.wait(doc=>doc.querySelector('#words').value.includes('Alice'))
  }
  assert.deepEqual(await readings(),[])
  const beforeSwitch=await rich.innerHTML()
  await panel.mode('navigation')
  if (playback) {
    await panel.wait(doc=>!doc.querySelector('#words').disabled && doc.querySelector('#words').value.includes('Alice'))
    assert.equal(await rich.innerHTML(),beforeSwitch)
    await panel.click('clear')
    await panel.click('autoListen')
    console.log('Passed repeated automatic dictation at the cursor without advancing to the next field.')
  }
  await notes.press('Alt+v')
  await selected('Notes')
  assert.deepEqual(await readings(),['Notes'])
  await panel.click('autoRead')
  await panel.mode('dictation')
  console.log('Passed silent textarea and editable div dictation with Auto-read on, and normal prompts in Navigation.')

  async function dictate(...phrases) {
    await panel.evaluate((doc,phrases)=>doc.defaultView.dictated.push(...phrases),phrases)
    await panel.click('autoListen')
    for (let i=phrases.length-1;i>=0;i--) {
      await panel.wait((doc,i)=>doc.defaultView.dictated.length<=i && doc.querySelector('#record').classList.contains('live'),i)
    }
    await panel.click('autoListen')
  }
  if (playback) {
    // Inline commands split the phrase without losing the preceding sentence.
    await rich.evaluate(f=>{
      f.innerHTML='<p><em>First.</em></p>'
      f.focus()
      getSelection().collapse(f.firstChild,1)
    })
    await page.keyboard.press('Alt+v')
    await selected('Draft')
    await dictate('Second comma yes period. New line. Third question mark? New paragraph. Fourth.', 'Exclamation mark.')
    assert.equal((await rich.innerText()).replaceAll('\u00a0',' '),'First. Second, yes.\nThird?\n\nFourth!')
    await page.evaluate(()=>document.execCommand('undo'))
    assert.equal((await rich.innerText()).replaceAll('\u00a0',' '),'First. Second, yes.\nThird?\n\nFourth.')
    await page.evaluate(()=>document.execCommand('undo'))
    assert.equal(await rich.innerHTML(),'<p><em>First.</em></p>')

    // A command spoken on its own inserts whitespace and keeps listening.
    // The caret must stay before the existing suffix after each phrase.
    await notes.evaluate(f=>{
      f.value='Opening. (tail)'
      f.focus()
      f.setSelectionRange(8,8)
    })
    await page.keyboard.press('Alt+v')
    await selected('Notes')
    await dictate('New line.', 'Second.Third.', 'Comma.', 'yes period.', 'New paragraph.', 'Fourth', 'Question mark?')
    const prefix='Opening.\nSecond. Third, yes.\n\nFourth?'
    assert.equal(await notes.inputValue(),prefix+' (tail)')
    assert.deepEqual(await notes.evaluate(f=>[f.selectionStart,f.selectionEnd]),[prefix.length,prefix.length])
    await panel.evaluate(doc=>doc.defaultView.dictated.push('New line.'))
    await panel.click('record')
    await panel.wait(doc=>doc.querySelector('#record').classList.contains('live'))
    await panel.click('record')
    await panel.wait(doc=>doc.querySelector('#words').value==='\n' && !doc.querySelector('#insert').disabled)
    await panel.click('insert')
    await page.waitForFunction(prefix=>document.querySelector('#notes').value===prefix+'\n (tail)',prefix)
    await insert('new line comma period')
    assert.equal(await notes.inputValue(),prefix+'\nnew line comma period (tail)')
    console.log('Passed inline and standalone spoken breaks, sentence spacing and insertion before existing text.')
  }

  if (process.env.TELL_CODEMIRROR) {
    await fixture('https://hackmd.io/test','<div id="host"></div>')
    await page.goto('https://hackmd.io/test')
    const cm=join(process.env.TELL_CODEMIRROR,'lib','codemirror')
    await page.addStyleTag({path:cm+'.css'})
    await page.addScriptTag({path:cm+'.js'})
    for (const inputStyle of ['textarea','contenteditable']) {
      await page.evaluate(inputStyle=>{
        host.replaceChildren()
        window.editor=CodeMirror(host,{inputStyle,value:'alpha beta gamma'})
        editor.setSelection({line:0,ch:6},{line:0,ch:10})
        editor.focus()
      },inputStyle)
      await page.keyboard.press('Alt+v')
      await selected('HackMD')
      await insert('Hello.')
      assert.equal(await page.evaluate(()=>editor.getValue()),'alpha Hello. gamma')
      await insert(' New\nline.')
      assert.equal(await page.evaluate(()=>editor.getValue()),'alpha Hello. New\nline. gamma')
      await page.evaluate(()=>editor.undo())
      assert.equal(await page.evaluate(()=>editor.getValue()),'alpha Hello. gamma')
      if (playback && inputStyle==='textarea') {
        await dictate('Next comma please period.', 'New paragraph.', 'Last question mark.')
        assert.equal(await page.evaluate(()=>editor.getValue()),'alpha Hello. Next, please.\n\nLast? gamma')
      }
      const beforeBlocked=await page.evaluate(()=>editor.getValue())
      await page.evaluate(()=>editor.setOption('disableInput',true))
      await insert('Blocked',false)
      assert.equal(await page.evaluate(()=>editor.getValue()),beforeBlocked)
      await page.evaluate(()=>host.replaceChildren())
      await selected('Select an editor')
    }
    console.log('Passed real CodeMirror textarea and contenteditable modes with editor undo and disabled input.')
  }

  // Simulate the same-origin, offscreen input frame and an app-owned cursor.
  await fixture('https://docs.google.com/document/d/test/edit',`
    <div class="kix-appview-editor" style="width:500px;height:200px">Page</div>
    <iframe class="docs-texteventtarget-iframe" style="position:fixed;top:-200px" tabindex="-1" aria-hidden="true"></iframe>
    <script>
      const doc=document.querySelector('iframe').contentDocument
      const input=doc.createElement('div')
      input.contentEditable='true'
      input.setAttribute('role','textbox')
      doc.body.append(input)
      window.pastes=[]
      input.addEventListener('paste',e=>{
        pastes.push([e.clipboardData.types,e.clipboardData.getData('text/plain')])
        if (pastes.length===1) e.preventDefault()
      })
      document.querySelector('.kix-appview-editor').onmousedown=e=>{e.preventDefault();input.focus()}
    </script>`)
  await page.goto('https://docs.google.com/document/d/test/edit')
  await page.locator('.kix-appview-editor').click()
  await page.keyboard.press('Alt+v')
  await selected('Google Docs')
  await insert('At the cursor.')
  await insert('Declined',false)
  assert.deepEqual(await page.evaluate(()=>pastes),[[['text/plain'],'At the cursor.'],[['text/plain'],'Declined']])
  assert.equal(await page.evaluate(()=>document.querySelector('iframe').contentDocument.body.textContent),'')
  assert.deepEqual(errors,[])
  console.log('Passed Google Docs input-frame simulation, including declined paste without modifying the hidden proxy.')
} finally {
  await context.close()
}
