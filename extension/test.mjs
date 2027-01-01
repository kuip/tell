// Playwright requires a persistent Chromium context to load an unpacked extension.
// Use a throwaway profile and simulated microphone. No personal pages or audio.
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {dock} from './test-dock.mjs'
const {chromium}=await import(process.env.TELL_PLAYWRIGHT || 'playwright')
const dir=process.env.TELL_EXTENSION_DIR || fileURLToPath(new URL('.',import.meta.url))
const audio=process.env.TELL_MIC_WAV
const playback=audio && process.env.TELL_TEST_PACKS
const context=await chromium.launchPersistentContext('',{
  channel:'chromium',headless:true,viewport:null,
  // The initial selection can begin fetching before the dock is attached.
  args:['--host-resolver-rules=MAP huggingface.co ~NOTFOUND','--window-size=1200,940','--blink-settings=imagesEnabled=false','--disable-extensions-except='+dir,'--load-extension='+dir,
    '--use-fake-device-for-media-stream',...(audio?['--use-file-for-fake-audio-capture='+audio]:[])]
})
try {
  context.setDefaultTimeout(6000)
  const page=context.pages()[0]
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  let downloads=0
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker')
  const opening=()=>dock(page,worker.url(),()=>downloads++)
  await page.route('https://*.example/**',route=>route.fulfill({contentType:'text/html',body:`<!doctype html>
    <style>body{margin:20px}label{display:block}input,textarea{display:block;width:280px;height:32px}
    iframe{width:450px;height:140px}header{position:fixed;right:0;top:0;width:100vw;height:8px}</style><header></header>
    ${route.request().url().includes('sub.example') ? '<label>Inside frame<input id="child"></label>' : `
      <form><label>Full name<input id="full" aria-describedby="help1 help2"></label>
      <span id="help1" hidden>Include your</span><span id="help2" hidden>middle name.</span>
      <label>Email<input type=email id="mail" title="Use a work address."></label>
      <label>Guests<input id="guests" type="number" min="1" max="8"></label>
      <label>Notes<textarea id="notes" aria-description="Write a short comment."></textarea></label>
      <input type=password id="password"><input readonly id="locked"><input disabled id="disabled">
      <input autocomplete=one-time-code id="pin"></form>
      <iframe src="https://sub.example/"></iframe>
      <label>City<select id="city"><option value="">Choose</option><option value="fr">Paris</option>
        <option disabled>Rome</option><optgroup disabled><option>London</option></optgroup>
        <option hidden>Berlin</option><option value="ny">New York</option></select></label>
      <label>Appointment<input id="appointment" type="datetime-local" min="2030-05-01T13:00" max="2030-05-01T14:00" step="1800"></label>
      <label>Contact<input id="contact" type="email" placeholder="you@example.com"></label>
      <label>Person<select id="person"><option value="">Choose</option><option value="1">Alice Smith</option></select></label>
      <label>Extras<select id="extras" multiple><option selected>Tea</option><option>Milk</option></select></label>
      <label>Time<input id="time" type="time" min="13:00" max="14:00" step="1800"></label>
      <label>Day<input id="day" type="date" min="2030-05-01" max="2030-07-01"></label>
      <form id="preferences">
        <label>Traveler<input id="traveler"></label>
        <input hidden><input disabled><input readonly><input type="password"><input autocomplete="cc-number">
        <label><input id="flexible" type="checkbox" value="travel" checked>Flexible dates</label>
        <label for="confirm">Confirm selection</label><input id="confirm" type="checkbox" required>
      </form><input id="unrelated">`}
  `}))
  await page.goto('https://form.example/')
  await worker.evaluate(()=>{
    globalThis.announcements=[]
    chrome.tts.getVoices=async()=>[{voiceName:'System',lang:'en-US',remote:false}]
    chrome.tts.speak=async text=>{globalThis.announcements.push(text)}
    chrome.tts.stop=()=>{}
  })
  const spoken=()=>worker.evaluate(()=>globalThis.announcements)
  async function expectSpeech(expected) {
    for (let i=0;i<50;i++) {
      if ((await spoken()).at(-1)===expected) return
      await page.waitForTimeout(40)
    }
    assert.equal((await spoken()).at(-1),expected)
  }
  const field=id=>page.locator('#'+id)
  async function focused(locator,selection) {
    const state=await locator.evaluate(e=>({
      active:e.getRootNode().activeElement===e && document.hasFocus(),
      selection:[e.selectionStart,e.selectionEnd]
    }))
    assert.ok(state.active,'Expected keyboard focus on '+locator)
    if (selection) assert.deepEqual(state.selection,selection)
  }
  const width=await page.evaluate(()=>innerWidth)
  const restored=()=>page.waitForFunction(w=>innerWidth===w,width)

  const clickFieldNumber=async locator=>{
    await locator.scrollIntoViewIfNeeded()
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    const box=await locator.boundingBox()
    await page.mouse.click(box.x-9,box.y+4,{delay:90})
  }
  for (const id of ['password','locked','disabled','pin']) {
    await clickFieldNumber(field(id))
    assert.ok(await field(id).evaluate(e=>{
      const rect=e.getBoundingClientRect()
      return ['HTML','BODY'].includes(document.elementFromPoint(rect.left-9,rect.top+4).tagName)
    }))
  }
  assert.ok(!page.frames().some(f=>f.url().includes('panel.html')))
  await field('full').fill('Hello world')
  await field('full').evaluate(e=>{
    e.setSelectionRange(6,11)
    window.events=[]
    for (const type of ['input','change','submit']) document.addEventListener(type,event=>{if (!event.isTrusted || event.type==="submit") window.events.push(event.type)})
  })
  const hasNumbers=()=>!!document.querySelector('html > div')
  assert.equal(await page.evaluate(hasNumbers),false)
  // Use a fresh permission state and a simulated device. Auto-accepting all
  // media requests would mask Chrome dismissing a side panel's first prompt.
  const cdp=await context.newCDPSession(page)
  const permission=setting=>cdp.send('Browser.setPermission',{
    permission:{name:'microphone'},setting,origin:worker.url()
  })
  const setupOpened=context.waitForEvent('page')
  await field('full').press('Alt+v')
  const setup=await setupOpened
  await setup.waitForURL(new URL('permission.html',worker.url()).href)
  await page.bringToFront()
  const panel=await opening()
  assert.ok(await panel.evaluate(doc=>doc.querySelector('#autoListen').checked))
  if (!playback) await panel.evaluate(doc=>doc.querySelector('#autoListen').click())
  assert.deepEqual(await panel.evaluate(doc=>[doc.querySelector('#engine').value,doc.querySelector('#language').value]),['blood','en'])
  // A startup fetch can precede attachment to the dock's network interceptor.
  await panel.wait(doc=>doc.querySelector('#progress').hidden)
  if (await panel.evaluate(doc=>!doc.querySelector('#download').hidden)) {
    await panel.click('download')
    await panel.wait(doc=>doc.querySelector('#progress').hidden)
  }
  const preparedDownloads=downloads
  assert.ok(preparedDownloads>0)
  if (process.env.TELL_TEST_PACKS) assert.ok(await panel.evaluate(doc=>doc.querySelector('#download').hidden))
  await setup.bringToFront()
  await permission('denied')
  await setup.reload()
  await setup.locator('#settings').waitFor()
  assert.equal(await setup.locator('#title').textContent(),'Microphone access blocked')
  await permission('granted')
  await setup.locator('#grant').click()
  await setup.getByText('Microphone ready',{exact:true}).waitFor()
  await Promise.all([setup.waitForEvent('close'),setup.locator('#grant').click()])
  await page.bringToFront()
  await panel.wait(doc=>doc.querySelector('#permission').hidden)
  if (playback) {
    await panel.wait(doc=>doc.querySelector('#record').classList.contains('live'))
    await panel.click('autoListen')
  }
  assert.equal(downloads,preparedDownloads,'Listening must reuse the selected download')
  console.log('Passed first-use setup, blocked microphone, retry and return to the selected form.')

  await page.waitForFunction(w=>innerWidth<w-200,width)
  assert.equal(await page.evaluate(hasNumbers),false)
  await panel.click('dictation')
  await page.waitForFunction(hasNumbers)
  // The number is the only dictation button. The old microphone area is clear.
  assert.deepEqual(await field('full').evaluate(e=>{
    const rect=e.getBoundingClientRect()
    return [document.elementFromPoint(rect.left-9,rect.top+4).tagName,
      document.elementFromPoint(rect.right+16,rect.top+18).tagName]
  }),['DIV','LABEL'])
  const layout=await page.evaluate(()=>[innerWidth,document.querySelector('header').offsetWidth,document.body.offsetWidth])
  assert.equal(layout[0],layout[1])
  assert.ok(layout[2]<width-200)
  assert.ok(await panel.evaluate(doc=>{
    const style=selector=>doc.defaultView.getComputedStyle(doc.querySelector(selector))
    if (style('.stage').display!=='grid' || style('#record').backgroundImage==='none' ||
        style('.config').display!=='grid' || style('#close svg').stroke==='none') return false
    const icons=['.brand svg path','#wave path','#record svg','#close svg','#insert svg','#undo svg']
    const button=doc.querySelector('#record').getBoundingClientRect()
    const mic=doc.querySelector('#record svg').getBoundingClientRect()
    if (Math.abs((button.left+button.right)-(mic.left+mic.right))>1 ||
        Math.abs((button.top+button.bottom)-(mic.top+mic.bottom))>1) return false
    return icons.every(selector=>doc.querySelector(selector)?.getBoundingClientRect().width>0) &&
      doc.querySelectorAll('#wave path').length===29 && !doc.querySelector('img')
  }))
  // Switch the system preference while the same field and selection are active.
  const palette=async scheme=>{
    await panel.colorScheme(scheme)
    return panel.evaluate(doc=>['html','header','select','textarea','dialog'].map(selector=>{
      const style=doc.defaultView.getComputedStyle(doc.querySelector(selector))
      return [style.backgroundColor,style.color]
    }))
  }
  const light=await palette('light')
  const dark=await palette('dark')
  light.forEach(([bg,fg],i)=>{
    assert.notEqual(bg,dark[i][0])
    assert.notEqual(fg,dark[i][1])
  })
  assert.deepEqual(await palette('light'),light)
  const selected=text=>panel.wait((doc,name)=>doc.querySelector('#field').textContent===name,text)
  const apply=async text=>{
    await panel.fill(text)
    await panel.click('insert')
  }
  const value=async (id,v)=>page.waitForFunction(([id,v])=>document.getElementById(id).value===v,[id,v])
  await selected('Full name')
  await focused(field('full'),[6,11])
  // Exercise the real controls without playing audio during the test.
  await panel.evaluate(doc=>{
    const w=doc.defaultView
    const tts=w.chrome.tts
    w.readings=[]
    tts.getVoices=async()=>[
      {voiceName:'Online',remote:true,lang:'en-US'},
      {voiceName:'Extension',remote:false,extensionId:'another',lang:'en-US'},
      {voiceName:'Local',remote:false,lang:'en-US'}
    ]
    tts.speak=async(text,options)=>{w.readings.push([text,options.voiceName])}
    tts.stop=()=>w.readings.push('stop')
  })
  const readings=()=>panel.evaluate(doc=>doc.defaultView.readings)
  const namePrompt=['Full name. Include your middle name.','Local']
  assert.ok(await panel.evaluate(doc=>!doc.querySelector('#autoRead').checked))
  await panel.click('read')
  assert.deepEqual(await readings(),[namePrompt])
  await panel.click('read')
  assert.deepEqual(await readings(),[namePrompt,'stop'])
  await panel.click('autoRead')
  assert.deepEqual(await readings(),[namePrompt,'stop',namePrompt])
  assert.equal(await panel.evaluate(doc=>doc.querySelector('#engine').options.length),7)
  assert.equal(await panel.evaluate(doc=>doc.querySelector('#language').options.length),24)
  await panel.engine('qwen')
  assert.equal(await panel.evaluate(doc=>doc.querySelector('#language').options.length),30)
  assert.equal(await panel.evaluate(doc=>doc.querySelector('#language').value),'en')
  await panel.engine('parakeet')
  assert.ok(await panel.evaluate(doc=>doc.querySelector('#language').disabled))
  await panel.engine('blood')
  await panel.wait(doc=>doc.querySelector('#progress').hidden)
  const afterChanges=downloads
  await panel.fill('Discard this')
  await panel.click('clear')
  await panel.wait(doc=>!doc.querySelector('#words').value && doc.querySelector('#insert').disabled)
  await value('full','Hello world')
  await apply('Chris.')
  await value('full','Hello Chris')
  assert.deepEqual(await page.evaluate(()=>window.events),['input','change'])
  await panel.click('undo')
  await value('full','Hello world')
  await clickFieldNumber(field('mail'))
  await selected('Email')
  await focused(field('mail'))
  await panel.click('dictation')
  assert.deepEqual((await readings()).at(-1),['Email. Use a work address.','Local'])
  await panel.fill('Unfinished draft')
  await page.keyboard.press('Tab')
  await focused(field('guests'))
  await panel.wait(doc=>doc.defaultView.readings.at(-1)[0]==='Guests')
  await page.keyboard.press('Tab')
  await focused(field('notes'))
  // A pending draft keeps its target. The separate focus reader must also
  // skip a textarea reached with Tab while Dictation is on.
  await page.waitForTimeout(200)
  assert.equal((await readings()).at(-1),'stop')
  assert.ok(!(await readings()).some(([text])=>text.startsWith('Notes')))
  await page.keyboard.press('Shift+Tab')
  await focused(field('guests'))
  await panel.wait(doc=>doc.defaultView.readings.at(-1)[0]==='Guests')
  await selected('Email')
  assert.equal(await panel.evaluate(doc=>doc.getElementById('words').value),'Unfinished draft')
  assert.deepEqual(await spoken(),[])
  await apply('Alex at example dot org.')
  await value('mail','alex@example.org')
  await panel.click('dictation')
  await clickFieldNumber(field('guests'))
  await selected('Guests')
  assert.deepEqual((await readings()).slice(-2),['stop',['Guests','Local']])
  await apply('twelve')
  await panel.wait(doc=>doc.querySelector('#status').classList.contains('error'))
  assert.equal(await field('guests').inputValue(),'')
  await apply('two.')
  await value('guests','2')
  await clickFieldNumber(field('notes'))
  await selected('Notes')
  await focused(field('notes'))
  assert.deepEqual((await readings()).at(-1),['Notes. Write a short comment.','Local'])
  await field('notes').fill('Manual edit')
  await apply('Stale')
  await panel.wait(doc=>doc.querySelector('#status').textContent.includes('changed'))
  await value('notes','Manual edit')
  await field('notes').evaluate(e=>e.setSelectionRange(7,11))
  await clickFieldNumber(field('notes'))
  await panel.wait(doc=>doc.querySelector('#words').value==='')
  await focused(field('notes'),[7,11])
  assert.deepEqual((await readings()).at(-1),['Notes. Write a short comment.','Local'])
  await panel.click('dictation')
  assert.equal((await readings()).at(-1),'stop')
  assert.equal(await panel.evaluate(doc=>doc.querySelector('#read').disabled),true)
  await panel.click('autoRead')
  console.log('Passed local voice selection, field descriptions, automatic reading and interruption tests.')
  await apply('entry.\nSecond line.')
  await value('notes','Manual entry.\nSecond line.')
  await panel.click('undo')
  await value('notes','Manual edit')
  // Simulate natural speech completion, including the pause between
  // the field label and the example. Don't use the machine's speakers.
  await panel.evaluate(doc=>{
    const w=doc.defaultView
    w.chrome.tts.speak=async(text,options)=>{
      w.readings.push([text,options.voiceName])
      setTimeout(()=>options.onEvent({type:'end'}),10)
    }
  })
  await field('contact').press('Alt+v')
  await selected('Contact')
  await panel.click('read')
  await panel.wait(doc=>doc.defaultView.readings.at(-1)[0]==='you at example dot com')
  assert.deepEqual((await readings()).slice(-2),[['Contact','Local'],['you at example dot com','Local']])
  await field('city').press('Alt+v')
  await selected('City')
  await panel.wait(doc=>doc.defaultView.readings.at(-1)[0]==='Options: Paris, New York')
  await apply('Rome')
  await panel.wait(doc=>doc.defaultView.readings.at(-1)[0]==='You said: Rome and it is not one of the options: Paris, New York')
  await selected('City')
  await value('city','')
  await apply('New York.')
  await value('city','ny')
  await panel.click('undo')
  await value('city','')
  await field('city').evaluate(e=>e.options[1].disabled=true)
  await apply('Paris')
  await panel.wait(doc=>doc.defaultView.readings.at(-1)[0]==='You said: Paris and it is not one of the options: New York')
  await value('city','')
  await field('appointment').press('Alt+v')
  await selected('Appointment')
  await panel.wait(doc=>doc.defaultView.readings.at(-1)[0]==='Options: May 1, 2030 at 13:00, May 1, 2030 at 13:30, May 1, 2030 at 14:00')
  await apply('May first 2030 at one fifteen PM')
  await panel.wait(doc=>doc.defaultView.readings.at(-1)[0].startsWith('You said: May first 2030 at one fifteen PM and it is not one of the options: '))
  await value('appointment','')
  await selected('Appointment')
  await apply('May first 2030 at one thirty PM')
  await value('appointment','2030-05-01T13:30')
  await field('extras').press('Alt+v')
  await selected('Extras')
  await apply('Milk')
  await page.waitForFunction(()=>document.querySelector('#extras').selectedOptions.length===2)
  await panel.click('undo')
  await page.waitForFunction(()=>document.querySelector('#extras').selectedOptions.length===1)
  await value('extras','Tea')
  await field('time').press('Alt+v')
  await selected('Time')
  await panel.wait(doc=>doc.defaultView.readings.at(-1)[0]==='Options: 13:00, 13:30, 14:00')
  await apply('one thirty pm')
  await value('time','13:30')
  await field('day').press('Alt+v')
  await selected('Day')
  await panel.wait(doc=>doc.defaultView.readings.at(-1)[0]==='Options: any date from May 1, 2030 up to July 1, 2030')
  await apply('April 30, 2030')
  await panel.wait(doc=>doc.defaultView.readings.at(-1)[0].startsWith('You said: April 30, 2030 and it is not one of the options: '))
  await value('day','')
  await apply('June fifth, 2030')
  await value('day','2030-06-05')
  await field('flexible').press('Alt+v')
  await selected('Flexible dates')
  await panel.wait(doc=>doc.defaultView.readings.at(-1)[0]==='Options: yes or no')
  await apply('Maybe.')
  await panel.wait(doc=>doc.defaultView.readings.at(-1)[0]==='You said: Maybe. and it is not one of the options: yes or no')
  assert.ok(await field('flexible').isChecked())
  await apply('No.')
  await page.waitForFunction(()=>!document.querySelector('#flexible').checked)
  await value('flexible','travel')
  await panel.click('undo')
  await page.waitForFunction(()=>document.querySelector('#flexible').checked)
  await field('confirm').press('Alt+v')
  await selected('Confirm selection')
  await apply('No')
  await panel.wait(doc=>doc.querySelector('#status').classList.contains('error'))
  await selected('Confirm selection')
  assert.equal(await field('confirm').isChecked(),false)
  await apply('Checked')
  await page.waitForFunction(()=>document.querySelector('#confirm').checked)
  await panel.click('undo')
  await page.waitForFunction(()=>!document.querySelector('#confirm').checked)
  console.log('Passed spoken email example, filtered and changed options, retry, undo and date-time step validation.')
  await panel.click('dictation')
  await page.evaluate(()=>{
    const el=document.createElement('input')
    el.id='live'
    el.setAttribute('aria-label','Dynamic')
    document.body.append(el)
  })
  await clickFieldNumber(field('live'))
  await selected('Dynamic')
  await apply('Added')
  await value('live','Added')
  await panel.fill('Keep this draft')
  await field('live').evaluate(e=>e.remove())
  await panel.wait(doc=>doc.querySelector('#record').disabled && doc.querySelector('#field').textContent==='Select a field')
  assert.ok(await panel.evaluate(doc=>doc.querySelector('#insert').disabled && doc.querySelector('#words').value==='Keep this draft'))
  await clickFieldNumber(field('full'))
  await selected('Full name')
  assert.equal(await panel.evaluate(doc=>doc.querySelector('#words').value),'Keep this draft')
  await panel.close()
  await restored()
  // Search popups can dismiss on an outside click or temporarily hide
  // their input when the side panel animates the viewport width.
  await page.evaluate(()=>{
    const popup=document.createElement('div')
    popup.innerHTML='<label>Quick search<input id="quick" role="combobox"></label>'
    document.body.prepend(popup)
    const input=popup.querySelector('input')
    const hide=e=>{if (!popup.contains(e.target)) popup.remove()}
    for (const type of ['pointerdown','mousedown','mouseup','click']) document.addEventListener(type,hide)
    window.addEventListener('resize',()=>{
      input.style.display='none'
      setTimeout(()=>input.style.display='',120)
    },{once:true})
  })
  await field('quick').press('Alt+v')
  const quick=await opening()
  await quick.wait(doc=>doc.querySelector('#field').textContent==='Quick search')
  await quick.fill('Test')
  await quick.click('insert')
  await value('quick','Test')
  await field('quick').evaluate(e=>e.replaceWith(e.cloneNode()))
  await quick.wait(doc=>doc.querySelector('#field').textContent==='Select a field' && doc.querySelector('#insert').disabled)
  await quick.close()
  await restored()
  const child=page.frames().find(f=>f.url()==='https://sub.example/')
  assert.equal(await page.evaluate(hasNumbers),false)
  assert.equal(await child.evaluate(hasNumbers),false)
  await child.locator('#child').press('Alt+v')
  const nestedPanel=await opening()
  await child.waitForFunction(hasNumbers)
  await clickFieldNumber(child.locator('#child'))
  await nestedPanel.wait(doc=>doc.querySelector('#field').textContent==='Inside frame')
  await focused(child.locator('#child'))
  await nestedPanel.fill('Subframe')
  await nestedPanel.click('insert')
  await child.waitForFunction(()=>document.querySelector('#child').value==='Subframe')
  await nestedPanel.click('dictation')
  await page.waitForFunction(()=>!document.querySelector('html > div'))
  await child.waitForFunction(()=>!document.querySelector('html > div'))
  const optionsOpened=context.waitForEvent('page')
  await nestedPanel.click('settings')
  const options=await optionsOpened
  await options.waitForURL(new URL('settings.html',worker.url()).href)
  const toggle=options.getByRole('switch',{name:'Auto-read fields on focus'})
  assert.equal(await toggle.isChecked(),false)
  await toggle.check()
  await nestedPanel.wait(doc=>doc.getElementById('autoRead').checked)
  await options.close()
  await page.bringToFront()
  await nestedPanel.close()
  await restored()
  assert.equal(await page.evaluate(hasNumbers),false)
  assert.equal(await child.evaluate(hasNumbers),false)
  await field('full').click()
  await expectSpeech('Full name. Include your middle name.')
  await page.keyboard.press('Tab')
  await expectSpeech('Email. Use a work address.')
  await page.keyboard.press('Shift+Tab')
  await expectSpeech('Full name. Include your middle name.')
  const beforeEditor=await spoken()
  await field('notes').click()
  await page.waitForTimeout(200)
  await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend',
    '<div id="draft" contenteditable aria-label="Draft">Unfinished note</div>'))
  await field('draft').click()
  await page.waitForTimeout(200)
  assert.deepEqual(await spoken(),beforeEditor)
  await worker.evaluate(()=>chrome.storage.local.set({dictation:false}))
  await field('notes').click()
  await expectSpeech('Notes. Write a short comment.')
  await worker.evaluate(()=>chrome.storage.local.set({dictation:true}))
  const beforePassword=await spoken()
  await page.keyboard.press('Tab')
  await focused(field('password'))
  await page.waitForTimeout(200)
  assert.deepEqual(await spoken(),beforePassword)
  await child.locator('#child').click()
  await expectSpeech('Inside frame')
  assert.equal(await page.evaluate(()=>innerWidth),width)
  // A page can focus an input before Tell loads or after its form appears.
  // Neither is a request to speak while the panel is closed.
  const beforeLoad=await spoken()
  const landing=await context.newPage()
  await landing.route('https://autofocus.example/',route=>route.fulfill({contentType:'text/html',body:`
    <label>Search<input id="first" autofocus></label>
    <label>Destination<input id="later"></label>
    <script>document.querySelector('#first').focus()</script>`}))
  await landing.goto('https://autofocus.example/')
  await focused(landing.locator('#first'))
  await landing.waitForTimeout(250)
  assert.deepEqual(await spoken(),beforeLoad)
  await landing.locator('#later').focus()
  await focused(landing.locator('#later'))
  await landing.waitForTimeout(250)
  assert.deepEqual(await spoken(),beforeLoad)
  await landing.locator('#later').click()
  await expectSpeech('Destination')
  await landing.keyboard.press('Shift+Tab')
  await expectSpeech('Search')
  await landing.close()
  const settings=await context.newPage()
  await settings.goto(new URL('settings.html',worker.url()).href)
  const savedToggle=settings.getByRole('switch')
  await settings.waitForFunction(()=>!document.querySelector('input').disabled)
  assert.equal(await savedToggle.isChecked(),true)
  await savedToggle.uncheck()
  await settings.close()
  await page.bringToFront()
  const beforeOff=await spoken()
  await field('mail').click()
  await page.waitForTimeout(200)
  assert.deepEqual(await spoken(),beforeOff)
  console.log('Passed focus reading with the panel open and closed, Tab, Shift+Tab, clicks, frames and saved settings.')
  if (process.env.TELL_TEST_PACKS) assert.equal(downloads,afterChanges)
  assert.ok(!errors.length,errors.join('; '))
  console.log('Passed page resizing, inline graphics, field targeting, sensitive controls, undo, validation, dynamic fields and cross-origin frame tests.')
  await field('full').fill('')
  await field('full').press('Alt+v')
  const frame=await opening()
  assert.equal(await frame.evaluate(doc=>doc.querySelector("#engine").value),"blood")
  await focused(field('full'))
  if (playback) {
    // Override only explicitly queued transcripts. The microphone,
    // worker and pause detection stay live.
    await frame.evaluate(doc=>{
      const w=doc.defaultView
      w.commands=[]
      w.Worker=class extends w.Worker {
        constructor(...args) {
          super(...args)
          this.addEventListener('message',({data})=>{
            if (data.type==='final' && w.commands.length) data.text=w.commands.shift()
            if (data.type==='partial' && w.urlPreview) data.text=w.urlPreview
          })
        }
      }
    })
    await frame.click('autoListen')
    const listening=()=>frame.wait(doc=>doc.querySelector('#record').classList.contains('live'))
    await listening()
    await focused(field('full'))
    assert.ok(await frame.evaluate(doc=>doc.querySelector('#read').disabled))
    await field('mail').press('Alt+v')
    await frame.wait(doc=>doc.querySelector('#field').textContent==='Email')
    await listening()
    await frame.click('autoListen')
    await value('full','')
    await value('mail','alex@example.org')
    await field('full').press('Alt+v')
    await frame.wait(doc=>doc.querySelector('#field').textContent==='Full name')
    async function dictate() {
      await frame.click('record')
      await listening()
      await frame.wait(doc=>doc.querySelector('#words').value.includes('Alice'))
    }
    const empty=()=>frame.wait(doc=>!doc.querySelector('#words').value && !doc.querySelector('#words').disabled)
    await dictate()
    await frame.click('clear')
    await empty()
    await value('full','')
    await dictate()
    await frame.click('insert')
    await value('full','Alice Smith')
    await empty()
    await frame.click('undo')
    await value('full','')
    await frame.wait(doc=>!doc.querySelector('#record').disabled)
    await dictate()
    await frame.click('record')
    await frame.wait(doc=>doc.querySelector('#words').value.includes('Alice') && !doc.querySelector('#words').disabled)
    await value('full','')
    await frame.fill('Alice Jones')
    await frame.click('insert')
    await value('full','Alice Jones')
    await empty()
    await frame.evaluate(doc=>{
      const w=doc.defaultView
      w.readings=[]
      w.chrome.tts.getVoices=async()=>[{voiceName:'Local',lang:'en-US',remote:false}]
      w.chrome.tts.speak=async(text,options)=>{
        w.readings.push(text)
        w.end=()=>options.onEvent({type:'end'})
        if (!text.startsWith('You said:') && !text.startsWith('Email.') && !text.startsWith('Say a valid email')) setTimeout(w.end,10)
      }
    })
    await frame.click('autoListen')
    await listening()
    await page.waitForFunction(()=>document.querySelector('#full').value==='Alice Jones Alice Smith')
    await frame.wait(doc=>doc.defaultView.readings.at(-1)==='Email. Use a work address.')
    await focused(field('mail'))
    assert.equal(await frame.evaluate(doc=>doc.querySelector('#record').classList.contains('live')),false)
    await frame.evaluate(doc=>doc.defaultView.end())
    await listening()
    await frame.wait(doc=>doc.defaultView.readings.at(-1)?.startsWith('Say a valid email'))
    await focused(field('mail'))
    await value('mail','alex@example.org')
    await frame.evaluate(doc=>doc.defaultView.end())
    await listening()
    await frame.click('undo')
    await value('full','Alice Jones')
    await frame.wait(doc=>doc.querySelector('#field').textContent==='Full name')
    await focused(field('full'))
    await field('traveler').click()
    await listening()
    await frame.wait(doc=>doc.defaultView.readings.at(-1)==='Options: yes or no')
    await listening()
    await focused(field('flexible'))
    await frame.click('cancel')
    await frame.fill('No')
    await frame.click('insert')
    await frame.wait(doc=>doc.defaultView.readings.at(-1)==='Options: yes (required)')
    await listening()
    assert.equal(await field('flexible').isChecked(),false)
    await focused(field('confirm'))
    await frame.click('cancel')
    await frame.fill('Yes')
    await frame.click('insert')
    await frame.wait(doc=>doc.querySelector('#status').textContent==='Inserted into Confirm selection')
    assert.ok(await field('confirm').isChecked())
    await focused(field('confirm'))
    assert.equal(await frame.evaluate(doc=>doc.querySelector('#record').classList.contains('live')),false)
    const beforeMoves=await page.evaluate(()=>window.events.length)
    await frame.evaluate(doc=>{
      doc.defaultView.readings=[]
      doc.defaultView.commands.push('Skip.', 'Back!', 'Skip.', 'Back.', 'Back.')
    })
    await field('traveler').click()
    await frame.wait(doc=>doc.defaultView.readings.at(-1)==='Options: yes or no')
    await focused(field('flexible'))
    await frame.wait(doc=>doc.defaultView.readings.at(-1)==='Current value: Alice Smith')
    await focused(field('traveler'))
    await frame.wait(doc=>doc.defaultView.readings.at(-1)==='Options: yes or no')
    await value('traveler','Alice Smith')
    await frame.wait(doc=>doc.defaultView.readings.at(-1)==='Current value: Alice Smith')
    await frame.wait(doc=>doc.defaultView.readings.at(-1)==='Already at the first field. Traveler')
    await listening()
    await frame.click('cancel')
    await value('traveler','Alice Smith')
    assert.equal(await field('flexible').isChecked(),false)
    assert.equal(await page.evaluate(()=>window.events.length),beforeMoves)
    console.log('Passed skip, back, boundary prompts and automatic listening without edits.')
    // Back usually reads the label and the previous answer. Entering a
    // dictation editor must skip both, even with a nonempty prior answer.
    await page.evaluate(()=>document.querySelector('#notes').insertAdjacentHTML('afterend',
      '<input id="afterNotes" aria-label="After notes">'))
    await frame.evaluate(doc=>{
      doc.defaultView.readings=[]
      doc.defaultView.commands.push('Back.')
    })
    await field('afterNotes').press('Alt+v')
    await frame.wait(doc=>doc.querySelector('#field').textContent==='Notes')
    await listening()
    await frame.click('cancel')
    assert.deepEqual(await frame.evaluate(doc=>doc.defaultView.readings),[])
    await value('notes','Manual edit')
    await field('afterNotes').evaluate(e=>e.remove())
    console.log('Passed silent Back into a populated textarea with automatic listening.')
    await field('traveler').evaluate(input=>{
      input.addEventListener('change',()=>input.setCustomValidity(input.value==='Rejected'?'Use another name.':''))
    })
    await frame.evaluate(doc=>{
      doc.defaultView.readings=[]
      doc.defaultView.commands.push('Back.', 'Back.', 'Rejected.', 'Chris.')
    })
    await field('confirm').press('Alt+v')
    await frame.wait(doc=>doc.defaultView.readings.at(-1)==='Current value: unchecked')
    await frame.wait(doc=>doc.defaultView.readings.at(-1)==='Current value: Alice Smith')
    await value('traveler','Alice Smith')
    await frame.wait(doc=>doc.defaultView.readings.at(-1)==='Use another name.')
    await value('traveler','Alice Smith')
    await listening()
    await value('traveler','Chris')
    await frame.wait(doc=>doc.querySelector('#field').textContent==='Flexible dates')
    await frame.click('undo')
    await value('traveler','Alice Smith')
    await frame.wait(doc=>doc.querySelector('#field').textContent==='Traveler')
    console.log('Passed spoken checkbox and text values, full replacement after back and undo.')
    await field('contact').click()
    await frame.wait(doc=>doc.querySelector('#field').textContent==='Contact')
    await listening()
    await page.keyboard.press('Tab')
    await frame.wait(doc=>doc.querySelector('#field').textContent==='Person')
    await listening()
    await page.waitForFunction(()=>document.querySelector('#person').value==='1',null,{timeout:12000})
    await frame.wait(doc=>doc.querySelector('#field').textContent==='Extras')
    await field('city').click()
    await frame.wait(doc=>doc.defaultView.readings.at(-1)?.startsWith('You said: Alice Smith'))
    await value('city','')
    await focused(field('city'))
    assert.equal(await frame.evaluate(doc=>doc.querySelector('#record').classList.contains('live')),false)
    await frame.evaluate(doc=>doc.defaultView.end())
    await listening()
    await frame.click('cancel')
    await value('city','')
    assert.equal(downloads,afterChanges)
    console.log('Passed automatic listening on click and Tab, spoken selection, rejection and hands-free retry.')
    console.log('Passed local dictation, live Clear and Insert text, review, editing, target switching and model reuse.')
    await frame.click('autoListen')
    await frame.evaluate(doc=>{
      doc.defaultView.urlPreview='Preview dot example.'
      doc.defaultView.commands.push('Final dot example slash guide.')
    })
    await frame.click('urlMic')
    await frame.wait(doc=>doc.querySelector('#url').value==='Preview.example')
    await page.waitForTimeout(2200)
    assert.equal(page.url(),'https://form.example/')
    await frame.click('urlMic')
    await frame.wait(doc=>doc.querySelector('#url').value==='Final.example/guide')
    await page.waitForURL('https://final.example/guide')
    await frame.wait(doc=>doc.querySelector('#field').textContent==='Full name')
    await focused(field('full'))
    assert.equal(await frame.evaluate(doc=>doc.querySelector('#record').classList.contains('live')),false)
    console.log('Passed URL dictation with a preview held longer than the navigation delay.')
  }
  const address=async value=>frame.evaluate((doc,value)=>{
    const input=doc.querySelector('#url')
    input.focus()
    input.value=value
    input.dispatchEvent(new doc.defaultView.Event('input',{bubbles:true}))
  },value)
  const before=page.url()
  await address('cancel.example')
  await frame.evaluate(doc=>doc.querySelector('#url').dispatchEvent(new doc.defaultView.KeyboardEvent('keydown',{key:'Escape',bubbles:true})))
  await frame.wait(doc=>doc.querySelector('#urlStatus').textContent.includes('canceled'))
  await address('javascript:alert(1)')
  await frame.wait(doc=>doc.querySelector('#urlStatus').classList.contains('error'))
  assert.equal(page.url(),before)
  await page.route('https://last.example/**',route=>route.fulfill({contentType:'text/html',body:`
    <input type="password"><input autocomplete="cc-number"><input hidden><input disabled><input readonly>
    <input style="display:none"><input tabindex="-1">
    <script>setTimeout(()=>document.body.insertAdjacentHTML('beforeend',
      '<label>Destination<input id="destination"></label><input id="second">'),500)</script>`}))
  await frame.evaluate((doc,enabled)=>{
    const w=doc.defaultView
    doc.querySelector('#autoListen').checked=enabled
    w.readings=[]
    w.chrome.tts.getVoices=async()=>[{voiceName:'Local',lang:'en-US',remote:false}]
    w.chrome.tts.speak=async(text,options)=>{
      w.readings.push(text)
      w.end=()=>options.onEvent({type:'end'})
    }
  },!!playback)
  await address('early.example')
  await page.waitForTimeout(1200)
  await address('last.example/Case?q=X')
  await page.waitForTimeout(1200)
  assert.equal(page.url(),before)
  await page.waitForURL('https://last.example/Case?q=X')
  await frame.wait(doc=>doc.defaultView.readings.includes('Destination'))
  await focused(field('destination'))
  assert.deepEqual(await frame.evaluate(doc=>doc.defaultView.readings),['Destination'])
  assert.equal(await frame.evaluate(doc=>doc.querySelector('#record').classList.contains('stop')),false)
  await frame.evaluate(doc=>doc.defaultView.end())
  if (playback) {
    await frame.wait(doc=>doc.querySelector('#record').classList.contains('live'))
    await frame.click('cancel')
  }
  await page.goto('https://form.example/')
  await page.waitForTimeout(300)
  assert.deepEqual(await frame.evaluate(doc=>doc.defaultView.readings),['Destination'])
  assert.equal(await field('full').evaluate(f=>f===document.activeElement),false)
  console.log('Passed automatic focus and prompt for a delayed form, with no restart on unrelated navigation.')
  console.log('Passed address editing, cancellation, invalid schemes and delayed navigation in the same tab.')
  assert.deepEqual(errors,[])
} finally {
  await context.close()
}
