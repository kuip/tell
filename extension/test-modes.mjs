// Exercise the native dock and isolated page scripts with no live sites,
// downloads, microphone input or speech output.
import assert from 'node:assert/strict'
import {cpSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {dock} from './test-dock.mjs'

const {chromium}=await import(process.env.TELL_PLAYWRIGHT || 'playwright')
const source=process.env.TELL_EXTENSION_DIR || fileURLToPath(new URL('.',import.meta.url))
const dir=mkdtempSync(join(tmpdir(),'tell-modes-'))
let context
try {
  // Keep the real speech controller, including its pause detector. The
  // simulated recognizer below needs no weights, even on first launch.
  cpSync(source,dir,{recursive:true})
  writeFileSync(join(dir,'runtime/engine/models.js'),`
    export async function loadPack(){return {}}
    export async function stored(){return true}
    export async function removePacks(){}
  `)
  context=await chromium.launchPersistentContext('',{
    channel:'chromium',headless:true,viewport:null,
    args:['--host-resolver-rules=MAP * ~NOTFOUND','--window-size=1200,940',
      '--disable-extensions-except='+dir,'--load-extension='+dir,'--use-fake-device-for-media-stream']
  })
  const page=context.pages()[0]
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker')
  const cdp=await context.newCDPSession(page)
  await cdp.send('Browser.setPermission',{permission:{name:'microphone'},setting:'granted',origin:worker.url()})
  const settings=await context.newPage()
  await settings.goto(new URL('settings.html',worker.url()).href)
  await settings.evaluate(()=>localStorage.setItem('tell-auto-listen','false'))
  await settings.close()
  await worker.evaluate(()=>chrome.storage.local.set({mode:'dictation'}))
  const savedMode=()=>worker.evaluate(async()=>(await chrome.storage.local.get('mode')).mode)
  await context.route('https://chatgpt.com/**',route=>route.fulfill({contentType:'text/html',body:`<!doctype html>
    <html lang="en"><meta charset="utf-8">
    <style>body{margin:30px}#prompt-textarea{min-height:30px;padding:10px}</style>
    <form><textarea aria-label="Notes"></textarea><button type="button" onclick="sent.push('wrong button')">Send</button></form>
    <main>
      <div id="thread"><div data-message-author-role="assistant" data-message-id="old">Old answer</div></div>
      <form>
        <div id="prompt-textarea" class="ProseMirror" aria-label="Message ChatGPT" contenteditable><p data-placeholder="Ask anything"><br class="ProseMirror-trailingBreak"></p></div>
        <button type="button" data-testid="send-button" aria-label="Send prompt">↑</button>
        <button type="button" data-testid="stop-button" hidden>Stop generating</button>
      </form>
    </main>
    <script>
      window.sent=[]
      const composer=document.querySelector('#prompt-textarea')
      composer.addEventListener('input',()=>composer.querySelector('p')?.removeAttribute('data-placeholder'))
      document.querySelector('[data-testid=send-button]').onclick=()=>{
        sent.push(composer.innerText)
        history.pushState({},'', '/c/test')
        const own=document.createElement('div')
        own.dataset.messageAuthorRole='user'
        own.textContent=composer.innerText
        document.querySelector('#thread').append(own)
        composer.innerHTML='<p><br></p>'
      }
    </script>`}))
  await page.goto('https://chatgpt.com/')
  const notes=page.locator('textarea')
  await notes.press('Alt+v')
  const panel=await dock(page,worker.url(),()=>assert.fail('Unexpected model download'))
  await panel.evaluate(doc=>{
    const w=doc.defaultView
    w.readings=[]
    w.chrome.tts.getVoices=async()=>[{voiceName:'Local',lang:'en-US',remote:false}]
    w.chrome.tts.speak=async(text,{onEvent})=>{
      w.readings.push(text)
      w.finishReading=()=>onEvent({type:'end'})
    }
    w.Worker=class {
      postMessage({type,recording}) {
        if (type==='load') this.onmessage({data:{type:'ready'}})
        if (type==='start') {
          w.recording=recording
          w.preview=text=>this.onmessage({data:{type:'partial',recording,text}})
        }
        if (type==='stop') this.onmessage({data:{type:'final',recording:w.recording,text:w.final}})
      }
      terminate() {}
    }
    // Feed 40 ms frames directly so the fake device's tone and wall-clock
    // scheduling cannot change where Tell detects a pause.
    w.AudioWorkletNode=class extends w.AudioWorkletNode {
      get port() {return this.input ??= {}}
      constructor(...args) {
        super(...args)
        w.frames=(count,level=0)=>{
          for (let i=0;i<count;i++) this.port.onmessage({data:new Float32Array(640).fill(level)})
        }
      }
    }
  })
  async function live(after=0) {
    await panel.wait((doc,n)=>doc.querySelector('#status').classList.contains('error') ||
      (doc.querySelector('#record').classList.contains('live') && doc.defaultView.recording>n),after)
    const error=await panel.evaluate(doc=>doc.querySelector('#status.error')?.textContent)
    if (error) assert.fail(error)
  }
  const selected=mode=>panel.wait((doc,mode)=>doc.querySelector('#mode').value===mode,mode)
  const readings=()=>panel.evaluate(doc=>doc.defaultView.readings)
  const sent=()=>page.evaluate(()=>window.sent)
  const composer=page.locator('#prompt-textarea')
  const draft=async()=>(await composer.innerText()).replaceAll('\u00a0',' ').trim()
  const emptyParagraph=()=>composer.evaluate(field=>field.innerHTML='<p>\u200b</p>')
  const visibleDraft=async()=>(await draft()).replaceAll('\u200b','').trim()
  async function speak(text,{lead=12,pause=true}={}) {
    await live()
    const recording=await panel.evaluate((doc,[text,lead,pause])=>{
      const w=doc.defaultView
      const before=w.recording
      w.final=text
      w.frames(lead)
      w.frames(8,.1)
      w.preview(text)
      if (pause) w.frames(25)
      return before
    },[text,lead,pause])
    if (pause) await live(recording)
  }

  async function automaticChat(preferred) {
    await selected('chat')
    await panel.wait(doc=>doc.querySelector('#field').textContent==='Message ChatGPT')
    assert.ok(await composer.evaluate(field=>document.activeElement===field))
    assert.equal(await savedMode(),preferred)
  }
  // Even when opened on another field, Tell should find ChatGPT's composer.
  await automaticChat('dictation')
  await panel.mode('navigation')
  await page.waitForFunction(()=>!!document.querySelector('html > div'))
  await notes.click()
  await panel.wait(doc=>doc.querySelector('#field').textContent==='Notes')
  await panel.click('autoListen')
  const viewport=await page.evaluate(()=>{
    document.body.style.height='320vh'
    return document.scrollingElement.clientHeight
  })
  await speak('Page down.')
  assert.equal(await page.evaluate(()=>scrollY),viewport)
  await speak('Page up.')
  assert.equal(await page.evaluate(()=>scrollY),0)
  await speak('Page down.')
  await speak('Pay job.')
  assert.equal(await page.evaluate(()=>scrollY),0)
  await page.evaluate(()=>document.body.style.height='')
  assert.equal(await notes.inputValue(),'')
  await speak('Change to mode dictation.')
  await selected('dictation')
  assert.equal(await notes.inputValue(),'')
  await speak('Send.')
  assert.equal(await notes.inputValue(),'Send.')
  await worker.evaluate(()=>chrome.storage.local.set({mappings:[
    {from:'page down',to:'a draft',engine:''},
    {from:'a draft',to:'Draft two',engine:'blood'},
    {from:'Draft two',to:'wrong model',engine:'whisper'},
    {from:'Change to mode chat',to:'Literal',engine:''},
    {from:'delivery',to:'Send',engine:''}
  ]}))
  await speak('Page down.')
  assert.equal(await notes.inputValue(),'Send. Draft two.')
  await speak('Change to mode chat.')
  await selected('chat')
  await panel.wait(doc=>doc.querySelector('#field').textContent==='Message ChatGPT')
  assert.equal(await notes.inputValue(),'Send. Draft two.')
  await speak('Send.')
  assert.deepEqual(await sent(),[])
  assert.equal(await draft(),'')
  await speak('Please send this.')
  await speak('Hello, send.')
  await speak('Click Send.')
  await speak('Delivery.')
  const message='Please send this. Hello, send. Click Send. Send.'
  assert.equal(await draft(),message)
  const submit=page.locator('[data-testid=send-button]')
  await submit.evaluate(b=>b.disabled=true)
  await speak('Send.')
  await submit.evaluate(b=>b.disabled=false)
  assert.equal(await draft(),message)
  assert.deepEqual(await sent(),[])
  await speak('Send.',{pause:false})
  assert.deepEqual(await sent(),[])
  await panel.click('record')
  await panel.wait(doc=>!doc.querySelector('#record').classList.contains('stop'))
  assert.deepEqual(await sent(),[])
  assert.equal(await draft(),message)
  if (await panel.evaluate(doc=>!!doc.querySelector('#words').value)) await panel.click('clear')
  await panel.click('record')
  await speak('Send.')
  assert.deepEqual(await sent(),[message])
  assert.equal(await draft(),'')
  console.log('Passed mode switching, literal send phrases, early stop and one isolated Send after a pause.')

  await page.evaluate(()=>{
    document.querySelector('[data-testid=stop-button]').hidden=false
    document.querySelector('#thread').insertAdjacentHTML('beforeend',
      '<div data-message-id="new" data-message-author-role="assistant"><div class="markdown">The first</div></div>')
  })
  // Hold this chunk beyond the debounce so a partial answer would be caught.
  await page.waitForTimeout(1400)
  assert.deepEqual(await readings(),[])
  await page.evaluate(()=>{
    document.querySelector('.markdown').insertAdjacentHTML('afterend',
      '<button>Copy</button><div class="markdown">answer.</div>')
    document.querySelector('[data-testid=stop-button]').hidden=true
  })
  await panel.wait(doc=>doc.defaultView.readings.length)
  assert.deepEqual(await readings(),['The first answer.'])
  assert.equal(await panel.evaluate(doc=>doc.querySelector('#record').classList.contains('live')),false)
  await panel.evaluate(doc=>doc.defaultView.finishReading())
  await live()
  await page.evaluate(()=>{
    const turn=document.querySelector('[data-message-id=new]')
    turn.replaceWith(turn.cloneNode(true))
  })
  await speak('Another question.')
  assert.equal(await draft(),'Another question.')
  await page.waitForTimeout(1400)
  assert.deepEqual(await readings(),['The first answer.'])
  await speak('Change to mode navigation.')
  await selected('navigation')
  await page.evaluate(()=>document.querySelector('#thread').insertAdjacentHTML('beforeend',
    '<div data-message-id="later" data-message-author-role="assistant">After leaving chat.</div>'))
  await page.waitForTimeout(1400)
  assert.deepEqual(await readings(),['The first answer.'])
  assert.equal(await draft(),'Another question.')
  assert.deepEqual(await sent(),[message])
  console.log('Passed one completed chat reply, microphone pause and resume, re-render deduplication and mode exit.')

  await panel.click('autoListen')
  await context.route('https://chatgpt.com.example/**',route=>route.fulfill({contentType:'text/html',body:`<!doctype html>
    <div role="log"><p>Earlier message</p></div>
    <form><textarea aria-label="Message"></textarea><button type="button">Send</button></form>
    <script>
      window.sent=[]
      document.querySelector('button').onclick=()=>{
        const field=document.querySelector('textarea')
        sent.push(field.value)
        const echo=document.createElement('p')
        echo.textContent=field.value
        document.querySelector('[role=log]').append(echo)
        field.value=''
      }
    </script>`}))
  // Enter a conversation link with Tell already open, then navigate away.
  // The similar-looking host has a chat box but should keep our own mode.
  await page.goto('https://chatgpt.com.example/')
  await panel.wait(doc=>!doc.querySelector('#record').disabled)
  await selected('dictation')
  assert.equal(await savedMode(),'dictation')
  // Starting from Navigation, opening a URL would normally focus Notes.
  await panel.mode('navigation')
  await panel.evaluate(doc=>{
    const input=doc.querySelector('#url')
    input.focus()
    input.value='https://chatgpt.com/c/fixture?test=1'
    input.dispatchEvent(new doc.defaultView.Event('input',{bubbles:true}))
  })
  await page.waitForURL('https://chatgpt.com/c/fixture?test=1')
  await automaticChat('navigation')
  // A preference change in another tab must not interrupt the chat.
  await worker.evaluate(()=>chrome.storage.local.set({mode:'dictation'}))
  await panel.click('autoListen')
  await speak('A fresh prompt.')
  await speak('Send...')
  assert.deepEqual(await sent(),['A fresh prompt.'])
  // ProseMirror can replace a cleared <br> with an invisible paragraph.
  await emptyParagraph()
  await speak('Follow up.')
  assert.equal(await visibleDraft(),'Follow up.')
  await panel.click('autoListen')
  await page.goto('https://chatgpt.com.example/other')
  await selected('dictation')
  await panel.wait(doc=>!doc.querySelector('#record').disabled && doc.querySelector('#field').textContent==='Select an editor')
  assert.equal(await savedMode(),'dictation')
  assert.ok(await page.evaluate(()=>document.activeElement===document.body))
  console.log('Passed automatic ChatGPT mode on opening and arrival, Send with an ellipsis and mode restoration on other hosts.')
  await panel.mode('chat')
  await panel.wait(doc=>doc.querySelector('#field').textContent==='Message')
  const field=page.locator('textarea')
  await field.fill('Do not send')
  await panel.click('autoListen')
  // Without silence before the first word, "Send" is ordinary text. A
  // previous automatic stop already supplies that silence for the next one.
  await speak('Send.',{lead:0})
  assert.deepEqual(await sent(),[])
  await field.fill('')
  await speak('A group message.')
  await speak('Send.',{lead:0})
  assert.deepEqual(await sent(),['A group message.'])
  await page.evaluate(()=>document.querySelector('[role=log]').insertAdjacentHTML('beforeend',
    '<p data-author="me">My other message</p><p>Alice here.</p><p>Bob here.</p>'))
  await panel.wait(doc=>doc.defaultView.readings.length>=2)
  assert.deepEqual(await readings(),['The first answer.','Alice here.'])
  await panel.evaluate(doc=>doc.defaultView.finishReading())
  await panel.wait(doc=>doc.defaultView.readings.length>=3)
  assert.deepEqual(await readings(),['The first answer.','Alice here.','Bob here.'])
  await panel.evaluate(doc=>doc.defaultView.finishReading())
  await live()
  await speak('Next message.')
  assert.equal(await field.inputValue(),'Next message.')
  await field.evaluate(f=>f.value='Unexpected replacement')
  await speak('Send.')
  assert.deepEqual(await sent(),['A group message.'])
  console.log('Passed generic chat dictation, outgoing echo suppression and queued replies from other members.')

  // Start a new conversation with the site's own button. Its existing click
  // handler creates the /c/ URL, adds the user turn and clears the composer.
  await panel.click('autoListen')
  const prior=await readings()
  await page.goto('https://chatgpt.com/')
  await automaticChat('chat')
  await emptyParagraph()
  await panel.click('autoListen')
  await speak('Manual question.')
  assert.equal(await visibleDraft(),'Manual question.')
  await submit.evaluate(button=>button.addEventListener('click',()=>{
    const field=document.querySelector('#prompt-textarea')
    field.innerHTML='<p>\u200b</p>'
    field.focus()
    document.querySelector('[data-testid=stop-button]').hidden=false
    document.querySelector('#thread').insertAdjacentHTML('beforeend',
      '<div data-message-author-role="assistant" data-message-id="fast"><div class="markdown"></div></div>')
    // The first tokens arrive during the usual history-loading window.
    setTimeout(()=>document.querySelector('[data-message-id=fast] .markdown').textContent='Quick',180)
  },{once:true}))
  await submit.click()
  await page.waitForURL('https://chatgpt.com/c/test')
  assert.deepEqual((await sent()).map(text=>text.replaceAll('\u200b','').trim()),['Manual question.'])
  await page.waitForFunction(()=>document.querySelector('[data-message-id=fast] .markdown').textContent==='Quick')
  await page.waitForTimeout(1400)
  assert.deepEqual(await readings(),prior)
  await page.evaluate(()=>{
    document.querySelector('[data-message-id=fast] .markdown').textContent='Quick answer.'
    document.querySelector('[data-testid=stop-button]').hidden=true
  })
  await panel.wait((doc,count)=>doc.defaultView.readings.length>count,prior.length)
  const expected=[...prior,'Quick answer.']
  assert.deepEqual(await readings(),expected)
  assert.equal(await panel.evaluate(doc=>doc.querySelector('#record').classList.contains('live')),false)
  await panel.evaluate(doc=>doc.defaultView.finishReading())
  await live()
  await speak('A second question.')
  assert.equal(await visibleDraft(),'A second question.')
  await page.waitForTimeout(1400)
  assert.deepEqual(await readings(),expected)
  console.log('Passed manual ChatGPT send, immediate streaming on a new conversation URL and dictation after a cleared draft.')

  // An already loaded answer uses accessible headings and no role marker.
  // The manual reader should recover only the answer, without its controls.
  await panel.click('autoListen')
  await context.route('https://chatgpt.com/c/history',route=>route.fulfill({contentType:'text/html',body:`<!doctype html>
    <main>
      <article><h4>You said:</h4><div class="markdown">Old request.</div></article>
      <section><h4>ChatGPT said:</h4><div class="markdown"><p>Recovered answer.</p><button>Copy</button></div>
        <button>Good response</button></section>
      <div id="prompt-textarea" contenteditable aria-label="Message ChatGPT"><p><br></p></div>
    </main>`}))
  await page.goto('https://chatgpt.com/c/history')
  await page.waitForFunction(()=>document.activeElement?.id==='prompt-textarea')
  await panel.wait(doc=>!doc.querySelector('#read').hidden && !doc.querySelector('#read').disabled)
  await page.waitForTimeout(1400)
  assert.deepEqual(await readings(),expected)
  await panel.click('read')
  await panel.wait((doc,count)=>doc.defaultView.readings.length>count,expected.length)
  assert.deepEqual(await readings(),[...expected,'Recovered answer.'])
  await panel.evaluate(doc=>doc.defaultView.finishReading())
  console.log('Passed manual last-reply readback from an unmarked ChatGPT turn without labels or controls.')

  // ChatGPT's virtualized turns expose neither the older composer ID nor
  // the author-role attribute. The turn state is the only streaming signal.
  await context.route('https://chatgpt.com/c/virtualized',route=>route.fulfill({contentType:'text/html',body:`<!doctype html>
    <main>
      <form data-composer-placement="thread" data-thread-find-composer="true">
        <div contenteditable="true" class="ProseMirror" role="textbox" data-composer-markdown aria-label="Work with ChatGPT"><p data-empty-paragraph="true"><span class="ProseMirror-widget" inert contenteditable="false" aria-hidden="true">Suggested follow-up</span><img class="ProseMirror-separator" alt><br class="ProseMirror-trailingBreak"></p></div>
        <button type="submit" aria-label="Send" data-composer-primary-action></button>
      </form>
    </main>
    <script>
      window.sent=[]
      const field=document.querySelector('[data-composer-markdown]')
      const placeholder=field.innerHTML
      field.onpaste=event=>{
        event.preventDefault()
        const p=document.createElement('p')
        p.textContent=event.clipboardData.getData('text/plain')
        field.replaceChildren(p)
        getSelection().collapse(p.firstChild,p.textContent.length)
      }
      document.querySelector('form').onsubmit=event=>{
        event.preventDefault()
        sent.push(field.innerText)
        field.innerHTML=placeholder
      }
    </script>`}))
  await page.goto('https://chatgpt.com/c/virtualized')
  const markdown=page.locator('[data-composer-markdown]')
  await panel.wait(doc=>doc.querySelector('#field').textContent==='Work with ChatGPT')
  assert.ok(await markdown.evaluate(field=>document.activeElement===field))
  const beforeTurn=await readings()
  await panel.click('autoListen')
  await speak('Send.')
  assert.deepEqual(await sent(),[])
  await markdown.locator('span').evaluate(span=>span.textContent='Updated suggestion')
  await speak('One question.')
  await speak('Send...')
  assert.deepEqual(await sent(),['One question.'])
  await page.evaluate(()=>document.querySelector('form').insertAdjacentHTML('beforebegin',`
    <div data-virtualized-turn><div data-turn-key="a"><div data-talvt-turn-state="streaming">
      <div data-transcript-key="assistant-message-0" data-turn-response="answer">
        <div data-final-response data-chatgpt-assistant-response data-chatgpt-search-unit-key="a:1:assistant">
          <h4 data-conversation-role="assistant">ChatGPT said:</h4>
          <div data-response-body="a"><div data-markdown-text-style="assistant-message">
            <div data-markdown-copy="contents"><p data-d-text-flow>Actual reply.</p></div>
          </div></div>
        </div>
      </div>
      <div data-markdown-copy="exclude">Copy</div>
    </div></div></div>`))
  await page.waitForTimeout(1400)
  assert.deepEqual(await readings(),beforeTurn)
  await page.locator('[data-talvt-turn-state]').evaluate(turn=>turn.dataset.talvtTurnState='complete')
  await panel.wait((doc,count)=>doc.defaultView.readings.length>count,beforeTurn.length)
  assert.deepEqual(await readings(),[...beforeTurn,'Actual reply.'])
  await panel.evaluate(doc=>doc.defaultView.finishReading())
  await live()
  await page.locator('[data-virtualized-turn]').evaluate(turn=>turn.replaceWith(turn.cloneNode(true)))
  await page.waitForTimeout(1400)
  assert.deepEqual(await readings(),[...beforeTurn,'Actual reply.'])

  await speak('My next question.')
  assert.equal(await markdown.innerText(),'My next question.')
  await panel.click('autoListen')
  await markdown.evaluate(field=>field.textContent='Unexpected replacement')
  await panel.click('send')
  await panel.wait(doc=>doc.querySelector('#status').classList.contains('error'))
  assert.deepEqual(await sent(),['One question.'])
  assert.equal(await markdown.innerText(),'Unexpected replacement')
  await markdown.fill('Confirmed draft.')
  await panel.click('send')
  await page.waitForFunction(()=>window.sent.length===2)
  assert.deepEqual(await sent(),['One question.','Confirmed draft.'])
  console.log('Passed virtualized ChatGPT turns, isolated voice Send, stale draft protection and Tell’s Send button.')

  // Gemini uses both custom elements and sections with a turn status.
  // Keep the simulated conversations local, including the /app URL change.
  await context.route('https://gemini.google.com/**',route=>route.fulfill({contentType:'text/html',body:`<!doctype html>
    <html lang="en"><main>
      <div id="thread"></div>
      <rich-textarea>
        <div class="ql-editor" contenteditable="true" role="textbox" aria-label="Enter a prompt for Gemini"><p><br></p></div>
        <div class="ql-clipboard" contenteditable="true"></div>
      </rich-textarea>
      <button aria-label="Send message">Send</button>
      <button aria-label="Stop response" hidden>Stop</button>
    </main>
    <script>
      const thread=document.querySelector('#thread')
      const box=document.querySelector('.ql-editor')
      window.loadHistory=()=>thread.innerHTML=\`
        <div class="conversation-container" id="existing">
          <user-query>Old question.</user-query>
          <model-response>
            <div class="model-response-label-announcer">Gemini said</div>
            <model-thoughts><div class="markdown">Thinking.</div></model-thoughts>
            <model-response-content><structured-content-container class="model-response-text">
              <message-content id="message-content-id-r_existing">
                <div class="markdown markdown-main-panel"><p>Previous answer.</p><button>Copy</button></div>
              </message-content>
            </structured-content-container></model-response-content>
            <div class="response-footer">Sources</div>
          </model-response>
        </div>\`
      document.querySelector('button[aria-label="Send message"]').onclick=()=>{
        box.innerHTML='<p><br></p>'
        box.focus()
        if (location.pathname==='/app') {
          history.pushState({},'', '/app/new')
          thread.innerHTML='<user-query>First prompt.</user-query><model-response><message-content>Fast answer.</message-content></model-response>'
        } else {
          document.querySelector('[aria-label="Stop response"]').hidden=false
          thread.insertAdjacentHTML('beforeend', '<section data-test-id="user-query">Next prompt.</section>'+
            '<section data-test-id="model-response" data-turn-status="streaming">'+
            '<div data-model-response-turn-id="r_next"><p>Partial</p><button>Feedback</button></div></section>')
        }
      }
    </script>`}))
  await worker.evaluate(()=>chrome.storage.local.set({mode:'dictation'}))
  await page.goto('https://gemini.google.com/app/example?pli=1')
  const geminiField=page.locator('.ql-editor')
  const geminiSend=page.getByRole('button',{name:'Send message'})
  const geminiTurn=page.locator('[data-test-id=model-response]')
  const beforeGemini=await readings()
  await panel.wait(doc=>doc.querySelector('#field').textContent==='Enter a prompt for Gemini')
  await selected('chat')
  assert.equal(await savedMode(),'dictation')
  await page.evaluate(()=>window.loadHistory())
  await page.waitForTimeout(1200)
  assert.deepEqual(await readings(),beforeGemini)
  await panel.click('read')
  await panel.wait(doc=>doc.querySelector('#read').classList.contains('reading') || doc.querySelector('#status.error'))
  assert.deepEqual(await readings(),[...beforeGemini,'Previous answer.'])
  await panel.evaluate(doc=>doc.defaultView.finishReading())
  await panel.click('autoListen')
  await live()
  await geminiField.fill('Next prompt.')
  await geminiSend.click()
  await page.waitForTimeout(1200)
  await panel.click('read')
  await panel.wait(doc=>doc.querySelector('#status').textContent==='Wait for the reply to finish.')
  await page.locator('[aria-label="Stop response"]').evaluate(b=>b.hidden=true)
  await geminiTurn.locator('p').evaluate(p=>p.textContent='A complete answer.')
  await page.waitForTimeout(1200)
  assert.deepEqual(await readings(),[...beforeGemini,'Previous answer.'])
  // No more text mutations. Only the status attribute changes.
  await geminiTurn.evaluate(turn=>turn.dataset.turnStatus='settled')
  await panel.wait((doc,n)=>doc.defaultView.readings.length>n,beforeGemini.length+1)
  const afterGemini=[...beforeGemini,'Previous answer.','A complete answer.']
  assert.deepEqual(await readings(),afterGemini)
  assert.equal(await panel.evaluate(doc=>doc.querySelector('#record').classList.contains('live')),false)
  await panel.evaluate(doc=>doc.defaultView.finishReading())
  await speak('Continue.')
  assert.equal(await geminiField.innerText(),'Continue.')
  await panel.click('autoListen')
  await geminiTurn.evaluate(turn=>turn.replaceWith(turn.cloneNode(true)))
  await page.locator('.conversation-container').evaluate(turn=>turn.replaceWith(turn.cloneNode(true)))
  await page.waitForTimeout(1200)
  assert.deepEqual(await readings(),afterGemini)
  // Opening Tell in the middle of a Quill chat must also work when the
  // global Stop button is the only sign the latest answer is unfinished.
  await panel.mode('dictation')
  await page.evaluate(()=>{
    document.querySelector('#thread').innerHTML='<user-query>Question.</user-query><model-response><message-content>Partial</message-content></model-response>'
    document.querySelector('[aria-label="Stop response"]').hidden=false
  })
  await panel.mode('chat')
  await panel.wait(doc=>doc.querySelector('#field').textContent==='Enter a prompt for Gemini')
  await page.waitForTimeout(1200)
  assert.deepEqual(await readings(),afterGemini)
  await page.evaluate(()=>{
    document.querySelector('message-content').textContent='Joined in progress.'
    document.querySelector('[aria-label="Stop response"]').hidden=true
  })
  await panel.wait((doc,n)=>doc.defaultView.readings.length>n,afterGemini.length)
  assert.deepEqual(await readings(),[...afterGemini,'Joined in progress.'])
  await panel.evaluate(doc=>doc.defaultView.finishReading())
  await page.goto('https://gemini.google.com/app')
  await page.waitForFunction(()=>document.activeElement?.classList.contains('ql-editor'))
  await geminiField.fill('First prompt.')
  await geminiSend.click()
  await page.waitForURL('https://gemini.google.com/app/new')
  await panel.wait((doc,n)=>doc.defaultView.readings.length>n,afterGemini.length+1)
  assert.deepEqual(await readings(),[...afterGemini,'Joined in progress.','Fast answer.'])
  await panel.evaluate(doc=>doc.defaultView.finishReading())
  console.log('Passed Gemini replay, streamed reply, microphone pause and resume, re-render and fast first answer.')

  await context.route('https://claude.ai/**',route=>route.fulfill({contentType:'text/html',body:`<!doctype html>
    <html lang="en"><main>
      <div data-testid="transcript-list"></div>
      <fieldset>
        <div class="tiptap ProseMirror" data-testid="chat-input" contenteditable="true" role="textbox"
          aria-label="Write your prompt to Claude" aria-placeholder="Reply"><p><br></p></div>
        <button aria-label="Use voice mode" onclick="sent.push('wrong button')"></button>
        <button data-testid="chat-input-send" aria-label="Send message (↵)" disabled>↑</button>
      </fieldset>
    </main>
    <script>
      window.sent=[]
      const box=document.querySelector('[data-testid=chat-input]')
      const button=document.querySelector('[data-testid=chat-input-send]')
      const list=document.querySelector('[data-testid=transcript-list]')
      box.oninput=()=>button.disabled=!box.innerText.trim()
      // A controlled editor can cancel the browser's default edit because
      // it commits the text itself, synchronously or on the next render.
      box.onbeforeinput=event=>{
        if (event.isTrusted || event.inputType!=='insertText') return
        event.preventDefault()
        const commit=()=>document.execCommand('insertText',false,event.data)
        if (window.delayEdit) setTimeout(commit,20)
        else if (window.replaceEdit) document.execCommand('insertText',false,'Unexpected text')
        else if (!window.rejectEdit) commit()
      }
      button.onclick=()=>{
        sent.push(box.innerText.trim())
        box.innerHTML='<p><br></p>'
        if (location.pathname==='/new') {
          history.pushState({},'', '/chat/new-id')
          list.innerHTML='<div data-testid="assistant-message" data-is-streaming="false"><div data-reply-words>Quick reply.</div></div>'
          return
        }
        const previous=list.querySelector('[data-turn-key="answer"]')
        if (previous) {
          previous.dataset.turnKey='followup'
          previous.innerHTML='<div data-reply-words>Follow-up answer.</div>'
          return
        }
        list.insertAdjacentHTML('beforeend',\`
          <div data-testid="transcript-row"><div data-testid="user-message">My question.</div></div>
          <div data-testid="transcript-row"><div role="article">
            <div data-testid="assistant-message" data-turn-key="answer" data-is-streaming="true">
              <h3 class="sr-only">Claude responded: The answer</h3>
              <div class="prose"><div class="standard-markdown" data-reply-words><p>The answer</p></div></div>
              <div data-testid="message-actions"><button>Copy</button>6:46 PM</div>
            </div>
          </div></div>\`)
        button.dataset.testid='chat-input-stop'
        button.ariaLabel='Stop'
      }
    </script>`}))
  await page.goto('https://claude.ai/chat/example')
  const claudeBox=page.locator('[data-testid=chat-input]')
  const claudeReply=page.locator('[data-turn-key=answer]')
  const beforeClaude=await readings()
  await panel.wait(doc=>doc.querySelector('#field').textContent==='Write your prompt to Claude')
  await selected('chat')
  assert.equal(await savedMode(),'dictation')
  assert.ok(await claudeBox.evaluate(field=>field===document.activeElement))
  // The existing rows mount after the panel connects. Only replay should speak them.
  await page.locator('[data-testid=transcript-list]').evaluate(list=>list.innerHTML=`
    <article data-transcript-row><div data-testid="assistant-message" data-turn-key="old" data-is-streaming="false">
      <h3 class="sr-only">Claude responded: Old answer.</h3>
      <div class="prose"><div class="standard-markdown"><p>Old answer.</p></div></div>
      <div data-testid="message-actions">Copy</div>
    </div></article>`)
  await page.waitForTimeout(1200)
  assert.deepEqual(await readings(),beforeClaude)
  await panel.click('read')
  await panel.wait((doc,n)=>doc.defaultView.readings.length>n,beforeClaude.length)
  const afterReplay=[...beforeClaude,'Old answer.']
  assert.deepEqual(await readings(),afterReplay)
  await panel.evaluate(doc=>doc.defaultView.finishReading())
  await panel.click('autoListen')
  await speak('My question.')
  assert.equal(await claudeBox.innerText(),'My question.')
  assert.deepEqual(await panel.evaluate(doc=>[doc.querySelector('#words').value,doc.querySelector('#send').disabled]),['',false])
  await speak('Send.')
  assert.deepEqual(await sent(),['My question.'])
  assert.equal((await claudeBox.innerText()).trim(),'')
  await page.waitForTimeout(1200)
  assert.deepEqual(await readings(),afterReplay)
  await claudeReply.evaluate(turn=>{
    turn.dataset.isStreaming='false'
    turn.querySelector('.prose').insertAdjacentHTML('beforeend',
      '<div role="status">Finished</div><div data-reply-words><p>is <em>ready.</em></p></div>')
  })
  await page.waitForTimeout(1200)
  assert.deepEqual(await readings(),afterReplay)
  await page.locator('[data-testid=chat-input-stop]').evaluate(button=>button.dataset.testid='chat-input-send')
  await panel.wait((doc,n)=>doc.defaultView.readings.length>n,afterReplay.length)
  const afterClaude=[...afterReplay,'The answer is ready.']
  assert.deepEqual(await readings(),afterClaude)
  await panel.evaluate(doc=>doc.defaultView.finishReading())
  await live()
  await claudeReply.evaluate(turn=>turn.replaceWith(turn.cloneNode(true)))
  await page.evaluate(()=>window.delayEdit=true)
  await speak('Next')
  await speak('question.')
  assert.equal(await claudeBox.innerText(),'Next question.')
  await page.waitForTimeout(1200)
  assert.deepEqual(await readings(),afterClaude)
  await speak('Send.')
  assert.deepEqual(await sent(),['My question.','Next question.'])
  await panel.wait((doc,n)=>doc.defaultView.readings.length>n,afterClaude.length)
  assert.deepEqual(await readings(),[...afterClaude,'Follow-up answer.'])
  await panel.evaluate(doc=>doc.defaultView.finishReading())
  await live()
  await panel.click('autoListen')
  // A genuine rejection keeps the transcript and prevents Send. A different
  // edit must not be adopted, even after clearing the transcript.
  await page.evaluate(()=>{window.delayEdit=false;window.rejectEdit=true})
  for (const replacement of [false,true]) {
    await page.evaluate(value=>window.replaceEdit=value,replacement)
    await panel.fill('Unconfirmed edit')
    await panel.click('insert')
    await panel.wait(doc=>!doc.querySelector('#words').disabled && doc.querySelector('#status.error'))
    assert.deepEqual(await panel.evaluate(doc=>[doc.querySelector('#words').value,doc.querySelector('#send').disabled]),['Unconfirmed edit',true])
    assert.equal((await claudeBox.innerText()).trim(),replacement?'Unexpected text':'')
    await panel.click('clear')
  }
  await panel.click('send')
  await panel.wait(doc=>doc.querySelector('#status.error'))
  assert.deepEqual(await sent(),['My question.','Next question.'])
  await panel.mode('navigation')
  await selected('navigation')
  assert.equal(await savedMode(),'dictation')
  await page.goto('https://claude.ai/new')
  await panel.wait(doc=>doc.querySelector('#field').textContent==='Write your prompt to Claude')
  await selected('chat')
  await claudeBox.fill('First question.')
  await panel.click('send')
  await page.waitForURL('https://claude.ai/chat/new-id')
  await panel.wait((doc,n)=>doc.defaultView.readings.length>n,afterClaude.length+1)
  assert.deepEqual(await readings(),[...afterClaude,'Follow-up answer.','Quick reply.'])
  await panel.evaluate(doc=>doc.defaultView.finishReading())
  await page.goto('https://chatgpt.com.example/after-claude')
  await selected('dictation')
  console.log('Passed automatic Claude mode, isolated Send, streamed reply, history replay and mode restoration.')
} finally {
  await context?.close()
  rmSync(dir,{recursive:true,force:true})
}
