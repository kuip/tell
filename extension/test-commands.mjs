// Use only the isolated browser fixture. No test click ever reaches a real site.
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {dock} from './test-dock.mjs'
const {chromium}=await import(process.env.TELL_PLAYWRIGHT || 'playwright')
const dir=process.env.TELL_EXTENSION_DIR || fileURLToPath(new URL('.',import.meta.url))
const context=await chromium.launchPersistentContext('',{
  channel:'chromium',headless:true,viewport:null,
  args:['--window-size=1200,940','--disable-extensions-except='+dir,'--load-extension='+dir,'--use-fake-device-for-media-stream']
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
  if (process.env.TELL_BADGE_IMAGE) {
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    await page.screenshot({path:process.env.TELL_BADGE_IMAGE+'.closed.png'})
  }
  await page.locator('#name').press('Alt+v')
  const panel=await dock(page,worker.url(),()=>{})
  await panel.evaluate(doc=>{
    const w=doc.defaultView
    w.readings=[]
    w.chrome.tts.getVoices=async()=>[{voiceName:'Local',lang:'en-US',remote:false}]
    w.chrome.tts.speak=async(text,options)=>{
      w.readings.push(text)
      w.end=()=>options.onEvent({type:'end'})
    }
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
} finally {
  await context.close()
}
