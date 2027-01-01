// Use only the isolated browser fixture. No test click ever reaches a real site.
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {dock} from './test-dock.mjs'
const {chromium}=await import(process.env.TELL_PLAYWRIGHT || 'playwright')
const dir=process.env.TELL_EXTENSION_DIR || fileURLToPath(new URL('.',import.meta.url))
// Optional recordings of “go to link three” or “press button two”.
const commandAudio=process.env.TELL_LINK_WAV || process.env.TELL_BUTTON_WAV
const context=await chromium.launchPersistentContext('',{
  channel:'chromium',headless:true,viewport:null,
  // The initial selection can begin fetching before the dock is attached.
  args:['--host-resolver-rules=MAP huggingface.co ~NOTFOUND','--window-size=1200,940','--disable-extensions-except='+dir,'--load-extension='+dir,'--use-fake-device-for-media-stream',
    ...(commandAudio?['--use-file-for-fake-audio-capture='+commandAudio]:[])]
})
try {
  const page=context.pages()[0]
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker')
  const cdp=await context.newCDPSession(page)
  await cdp.send('Browser.setPermission',{permission:{name:'microphone'},setting:'granted',origin:worker.url()})
  const settings=await context.newPage()
  await settings.goto(new URL('settings.html',worker.url()).href)
  await settings.evaluate(()=>localStorage.setItem('tell-auto-listen','false'))
  await settings.close()
  await context.route('https://commands.example/**',r=>r.fulfill({contentType:'text/html',body:`<!doctype html><meta charset="utf-8">
    <style>body{font:16px system-ui;margin:40px}input,label{display:block}
    label{margin:15px 0}input{padding:8px;width:260px;margin-top:4px}
    nav,footer{display:flex;gap:30px}button,input[type=reset]{padding:9px;width:auto;border-radius:24px}</style>
    <nav><a hidden href="/hidden">Hidden</a>${Array.from({length:6},(_,i)=>'<a href="/page'+(i+1)+'">Page '+(i+1)+'</a>').join('')}</nav>
    <form>
      <label>Name<input id="name" value="Original"></label>
      <input disabled><input type="hidden"><input type="password" placeholder="Password">
      <label>City<input></label><label>Address<input></label>
      <label>Phone<input type="tel"></label><label>Guests<input id="guests" type="number"></label>
      <footer><button disabled>Send</button><button type="button">Send</button><input type="reset">
      <button type="button" aria-label="Undo">↶</button><button type="button">More</button><button type="button">More</button></footer>
    </form>
    <script>
      window.presses=[]
      document.addEventListener('click',e=>{if(e.target.matches('button,input[type=reset]')) presses.push(e.target.getAttribute('aria-label')||e.target.innerText||e.target.type)})
    </script>`}))
  await page.goto('https://commands.example/')
  const shown=()=>!!document.querySelector('html > div')
  assert.equal(await page.evaluate(shown),false)
  if (process.env.TELL_BADGE_IMAGE) {
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    await page.screenshot({path:process.env.TELL_BADGE_IMAGE+'.closed.png'})
  }
  await page.locator('#name').press('Alt+v')
  const first=await dock(page,worker.url(),()=>{})
  const keyVisible=doc=>doc.querySelector('.key').getClientRects().length>0
  assert.equal(await first.evaluate(doc=>doc.querySelector('#mode').value),'navigation')
  assert.equal(await first.evaluate(keyVisible),true)
  await page.waitForFunction(shown)
  await first.mode('dictation')
  await page.waitForFunction(()=>!document.querySelector('html > div'))
  assert.equal(await first.evaluate(keyVisible),false)
  await first.wait(doc=>doc.querySelector('#field').textContent==='Select an editor')
  await first.mode('navigation')
  await page.waitForFunction(shown)
  await first.close()
  await page.waitForFunction(()=>!document.querySelector('html > div'))
  await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<button hidden>Extra</button>'))
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  assert.equal(await page.evaluate(shown),false)
  await page.locator('#name').press('Alt+v')
  const panel=await dock(page,worker.url(),()=>{})
  await page.waitForFunction(shown)
  await panel.wait(doc=>doc.querySelector('#progress').hidden)
  if (await panel.evaluate(doc=>!doc.querySelector('#download').hidden)) await panel.click('download')
  await panel.wait(doc=>doc.querySelector('#download').hidden)
  console.log('Passed closed, open, closed and reopened number visibility without a reload.')
  await panel.evaluate(doc=>{
    const w=doc.defaultView
    w.readings=[]
    w.chrome.tts.getVoices=async()=>[{voiceName:'Local',lang:'en-US',remote:false}]
    w.chrome.tts.speak=async(text,options)=>{
      w.readings.push(text)
      w.end=()=>options.onEvent({type:'end'})
    }
    w.NativeWorker=w.Worker
    w.Worker=class extends w.Worker {
      constructor(...args) {
        super(...args)
        this.addEventListener('message',({data})=>{
          if (data.type==='final') data.text=w.phrase
          if (data.type==='partial') data.text='Click Send.'
        })
      }
    }
  })
  const live=()=>panel.wait(doc=>doc.querySelector('#record').classList.contains('live'))
  async function say(phrase,control='record') {
    await panel.evaluate((doc,text)=>doc.defaultView.phrase=text,phrase)
    await panel.click(control)
    await live()
    await panel.click(control)
    await panel.wait(doc=>!doc.querySelector('#record').classList.contains('stop') && !doc.querySelector('#url').disabled)
  }
  if (process.env.TELL_BADGE_IMAGE) await page.screenshot({path:process.env.TELL_BADGE_IMAGE})
  const presses=()=>page.evaluate(()=>window.presses)
  const height=await page.evaluate(()=>{
    document.body.style.height='240vh'
    return document.scrollingElement.clientHeight
  })
  await say('Page down.')
  assert.equal(await page.evaluate(()=>scrollY),height)
  await say('Page up.')
  assert.equal(await page.evaluate(()=>scrollY),0)
  await page.evaluate(()=>{
    document.body.style.height=''
    document.body.insertAdjacentHTML('beforeend',
      '<main style="position:fixed;inset:0;height:300px;overflow:auto"><div style="height:740px"></div></main>')
  })
  const pane=page.locator('main')
  for (const [phrase,offset] of [['Page down.',300],['Page down.',440],['Page up.',140],['Page up.',0]]) {
    await say(phrase)
    assert.equal(await pane.evaluate(el=>el.scrollTop),offset)
  }
  await pane.evaluate(el=>el.remove())
  assert.equal(await page.locator('#name').inputValue(),'Original')
  assert.deepEqual(await presses(),[])
  console.log('Passed one-screen Page down and Page up, with clamping in a nested scrolling pane.')
  await say('Go to field number five.')
  await panel.wait(doc=>doc.defaultView.readings.at(-1)==='Guests')
  assert.ok(await page.locator('#guests').evaluate(f=>f===document.activeElement))
  assert.equal(await page.locator('#name').inputValue(),'Original')
  await panel.evaluate(doc=>doc.defaultView.end())
  await live()
  await panel.click('cancel')
  await say('Go to field 5.')
  await panel.wait(doc=>doc.defaultView.readings.filter(s=>s==='Guests').length===2)
  await say('Go to field 14.')
  await panel.wait(doc=>doc.defaultView.readings.at(-1).startsWith('No matching field'))
  assert.equal(await page.locator('#guests').inputValue(),'')
  assert.deepEqual(await presses(),[])
  for (const phrase of ['Press button 2.', 'Press button two.', 'Press button too.']) {
    await say(phrase)
    assert.deepEqual(await presses(),['reset'])
    await page.evaluate(()=>window.presses.length=0)
  }
  for (const phrase of ['Click send.', 'Press reset button!', 'Tap Undo.']) await say(phrase)
  assert.deepEqual(await presses(),['Send','reset','Undo'])
  await say('Click more')
  assert.ok(await panel.evaluate(doc=>doc.defaultView.readings.at(-1).includes('4 or 5')))
  assert.deepEqual(await presses(),['Send','reset','Undo'])
  await say('Click button four.')
  assert.deepEqual(await presses(),['Send','reset','Undo','More'])
  await page.locator('[aria-label="Undo"]').evaluate(el=>el.remove())
  await panel.fill('4')
  await panel.click('insert')
  await page.waitForFunction(()=>document.querySelector('#guests').value==='4')
  await say('Tap Undo.')
  assert.equal(await page.locator('#guests').inputValue(),'')
  await say('Go to link six.', 'urlMic')
  await page.waitForURL('https://commands.example/page6')
  await panel.wait(doc=>!doc.querySelector('#record').disabled && doc.querySelector('#field').textContent==='Select a field')
  await page.locator('form').evaluate(el=>el.remove())
  const opened=context.waitForEvent('page')
  await say('Go to the first link, new tab.')
  const other=await opened
  await other.waitForURL('https://commands.example/page1')
  assert.equal(page.url(),'https://commands.example/page6')
  console.log('Passed field jumps, prompt before listening, invalid targets, named and numbered buttons, duplicate names, links and new tabs.')
  await other.close()
  await page.bringToFront()
  await panel.evaluate(doc=>{doc.defaultView.Worker=doc.defaultView.NativeWorker})
  await panel.close()
  await page.waitForFunction(()=>!document.querySelector('html > div'))
  // Reopen the native panel directly, with no field gesture and no mocked
  // worker. The model is already cached by the earlier dictation tests.
  const opener=await context.newPage()
  await opener.goto(new URL('settings.html',worker.url()).href)
  await page.bringToFront()
  const openPanel=async (tab,enabled)=>{
    await tab.bringToFront()
    const tabId=await worker.evaluate(async()=>(await chrome.tabs.query({active:true,currentWindow:true}))[0].id)
    await opener.evaluate(({enabled,tabId})=>{
      localStorage.setItem('tell-auto-listen',String(enabled))
      return chrome.sidePanel.open({tabId})
    },{enabled,tabId})
    return dock(tab,worker.url(),()=>{},tabId)
  }
  await page.goto('https://commands.example/standalone')
  await page.locator('input:not([type=reset]),label').evaluateAll(nodes=>nodes.forEach(node=>node.remove()))
  const manual=await openPanel(page,false)
  assert.ok(await manual.evaluate(doc=>!doc.querySelector('#record').classList.contains('stop')))
  await manual.close()
  await page.waitForFunction(()=>!document.querySelector('html > div'))
  const listeningForCommands=panel=>panel.wait(doc=>doc.querySelector('#field').textContent==='Voice command' &&
    doc.querySelector('#record').classList.contains('live'))
  const handsFree=await openPanel(page,true)
  await listeningForCommands(handsFree)
  assert.ok(await page.evaluate(()=>document.activeElement===document.body))
  if (process.env.TELL_LINK_WAV) {
    await page.waitForURL('https://commands.example/page3',{timeout:10000})
    await handsFree.wait(doc=>doc.querySelector('#field').textContent==='Select a field')
  } else if (process.env.TELL_BUTTON_WAV) {
    await page.waitForFunction(()=>window.presses.length>0,null,{timeout:10000})
    assert.deepEqual(await presses(),['reset'])
  } else await handsFree.click('cancel')
  await opener.bringToFront()
  await page.waitForFunction(()=>!document.querySelector('html > div'))
  await page.bringToFront()
  await page.waitForFunction(shown)
  assert.ok(await handsFree.evaluate(doc=>!doc.querySelector('#record').classList.contains('stop')))
  await page.close()
  const fresh=await context.newPage()
  await fresh.goto('https://commands.example/fresh')
  const freshSession=await context.newCDPSession(fresh)
  await freshSession.send('Browser.setPermission',{permission:{name:'microphone'},setting:'granted',origin:worker.url()})
  const openedFresh=await openPanel(fresh,true)
  await listeningForCommands(openedFresh)
  await fresh.locator('#name').click()
  await openedFresh.wait(doc=>doc.querySelector('#field').textContent==='Name' && doc.querySelector('#record').classList.contains('live'))
  await openedFresh.close()
  await fresh.waitForFunction(()=>!document.querySelector('html > div'))
  await fresh.mouse.click(5,5)
  assert.ok(await fresh.evaluate(()=>document.activeElement===document.body))
  const reopened=await openPanel(fresh,true)
  await listeningForCommands(reopened)
  await reopened.click('cancel')
  assert.equal(await fresh.locator('#name').inputValue(),'Original')
  console.log('Passed automatic command listening on fresh and reopened panels, manual opt-out and tab switching.')
} finally {
  await context.close()
}
