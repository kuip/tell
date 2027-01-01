import {bindSelection} from './runtime/engine/selection.js'
import {speech} from './runtime/engine/speech.js'
import {allPacks, detector, packFor} from './runtime/engine/catalog.js'
import {stored,removePacks} from './runtime/engine/models.js'
import {navigationCommand,parse} from './runtime/core/fields.js'
import {browserCommand} from './runtime/core/commands.js'
import {formatDictation} from './dictation.js'
import {fieldReader} from './reader.js'
import {bindAutoRead,bindDictation} from './settings.js'
import {addressBar} from './address.js'
import {spokenAddress} from './runtime/core/address.js'

const el = id => document.getElementById(id)
const engine = el('engine'), language = el('language'), words = el('words'), record = el('record')
const tabId = Number(new URL(parent.location.href).searchParams.get('tab'))
const url=el('url'), urlMic=el('urlMic')
const address=addressBar(url,el('urlStatus'),tabId,openAddress)
let landing
function cancelLanding() {
  clearTimeout(landing)
  landing=undefined
}
async function openAddress(url) {
  // Only the next load requested by this panel can begin a form.
  cancelLanding()
  landing=setTimeout(cancelLanding,30000)
  try {
    await chrome.tabs.update(tabId,{url})
  } catch (error) {
    cancelLanding()
    throw error
  }
}
let urlSession, setupUrl=false
const read=el('read'), autoRead=el('autoRead'), autoListen=el('autoListen')
const dictation=el('dictation')
function dictating(field=target) {
  return dictation.checked && field?.type==='textarea'
}
let focusPrompt
const reader=fieldReader(chrome.tts,(active,error)=>{
  if (!active) focusPrompt=null
  read.classList.toggle('reading',active)
  read.title=active?'Stop reading':'Read field aloud'
  read.setAttribute('aria-label',read.title)
  el('readError').hidden=!error
  el('readError').textContent=error||''
})
const names = new Intl.DisplayNames(['en'], {type:'language'})
const mb = size => (size/1e6).toFixed(1)+' MB'
const selected = () => packFor(language.value,engine.value)
let target, page, phase='idle', undo=false, writing=false
function request(action,value,dictated=false) {
  const advance=action==='apply' && autoListen.checked && !dictating()
  const edit={kind:'edit',action,value,id:target.id,advance,dictated,dictation:dictation.checked}
  return chrome.tabs.sendMessage(tabId,edit,{documentId:target.owner})
    .catch(()=>({error:'Select the field again.'}))
}
function status(text,error=false) {
  el('status').textContent=text
  el('status').classList.toggle('error',error)
}
function describe() {
  // Download progress and any failure already have their own status row.
  status(mic.ready ? 'Model ready · Live preview' : '')
}
let insertOnStop=false, reviewOnSwitch=false, spokenDraft=false
const labels={idle:'Start listening',loading:'Cancel loading',permission:'Cancel',live:'Stop listening',finishing:'Transcribing…'}
function updateTranscript() {
  el('clear').disabled=!!urlSession||writing||!words.value
  const hasText=words.value.trim() || (dictating() && words.value.includes('\n'))
  el('insert').disabled=!!urlSession||writing||!target||(phase!=='idle' && phase!=='live')||!hasText
}
function update() {
  const busy=phase!=='idle'
  for (const control of [engine,language,el('models'),words]) control.disabled=busy||writing
  dictation.disabled=writing
  document.querySelector('.key').hidden=dictation.checked
  if (phase==='loading' && mic.downloading) engine.disabled=language.disabled=false
  if (engine.value==='parakeet') language.disabled=true
  record.disabled=(!target && !urlSession && (!page || !!words.value && !busy))||writing||phase==='finishing'
  url.disabled=writing
  urlMic.disabled=writing||phase==='finishing'
  urlMic.classList.toggle('stop',!!urlSession)
  urlMic.title=urlSession ? (phase==='live'?'Stop URL dictation':'Cancel URL dictation') : 'Dictate URL'
  urlMic.setAttribute('aria-label',urlMic.title)
  el('field').textContent=urlSession?'Go to URL':target?.label||(!target && busy?'Voice command':'Select a field')
  read.disabled=!target||busy||checking||dictating()
  updateTranscript()
  el('undo').disabled=!!urlSession||writing||!undo||(busy && !target?.advanced)
  el('cancel').hidden=!busy
  record.classList.toggle('stop',busy)
  record.classList.toggle('live',phase==='live')
  record.setAttribute('aria-label',labels[phase])
  el('action').textContent=labels[phase]
}
async function prompt(field,navigated=false) {
  if (!field || document.hidden || phase!=='idle') return
  const listen=()=>{
    if ((autoListen.checked || (navigated && navigated!=='first')) && target===field && !words.value && !el('manage').open) start()
  }
  // Enter the editor silently, even on Back, a voice jump or form advance.
  if (dictating(field)) return listen()
  let promptField=field
  if (navigated==='back' && !field.editor) {
    const answer=await request('readValue')
    if (target!==field || dictating(field) || document.hidden || phase!=='idle' || reader.active || writing) return
    if (answer?.currentValue===undefined) return status(answer?.error||'Select the field again.',true)
    promptField={...field,currentValue:answer.currentValue}
  }
  if (navigated || field.advanced || autoRead.checked || field.choices) reader.speak(promptField,listen)
  else listen()
}
function fieldHint() {
  if (!target) {
    el('hint').textContent=dictation.checked ? 'Click an editor or press Alt+V in it.' : 'Click the number beside a field or press Alt+V in it.'
    return
  }
  el('hint').textContent=target.choices ? 'Options: '+target.choices :
    target.type==='number' ? numberHint() :
    target.type==='email' ? 'Try “alex at example dot com”.' :
    dictating() ? 'Say “comma”, “period”, “question mark”, “exclamation mark”, “new line” or “new paragraph”.' :
    'With automatic listening on, pause to insert. Stop to review.'
}
function changeTarget(next) {
  if (!next || next.id===target?.id) return
  resetAddress()
  checking=null
  reader.stop()
  // A command preview is never a draft for a newly selected field.
  if (target || phase!=='idle') words.value=''
  if (phase!=='idle') mic.cancel()
  if (el('manage').open) el('manage').close()
  target=next
  writing=false
  undo=!!next.advanced
  fieldHint()
  update()
  if (next.undone) status('Edit undone')
  else {
    describe()
    prompt(next,next.navigated)
  }
}
function clearTarget() {
  resetAddress()
  checking=null
  reader.stop()
  if (phase!=='idle') mic.cancel()
  target=null
  writing=undo=insertOnStop=false
  fieldHint()
  el('permission').hidden=true
  status(landing ? 'Waiting for the first field…' : 'The page changed. Select a field again.')
  update()
}
function numberHint() {
  const {min,max}=target
  if (min && max) return 'Say a number from '+min+' to '+max+'.'
  if (min) return 'Say a number greater than or equal to '+min+'.'
  if (max) return 'Say a number less than or equal to '+max+'.'
  return 'Say a number.'
}
function retryInvalid(hint) {
  const heard=words.value.trim().replace(/[.!?,…]+$/,'')
  retry('You said “'+heard+'”. '+hint)
}
async function navigate(command) {
  const field=target
  words.value=''
  writing=true
  update()
  const answer=await request(command)
  if (field!==target) return
  writing=false
  update()
  // A successful move arrives as a fresh target from the form document.
  if (answer?.boundary) {
    status(answer.boundary)
    reader.speak({label:answer.boundary+' '+field.label,lang:field.lang,currentValue:answer.currentValue},()=>{
      if (target===field && !words.value && !el('manage').open) start()
    })
  } else if (!answer?.moved) status(answer?.error||'Select the field again.',true)
}
async function runCommand(command) {
  const source=page, field=target
  const fromUrl=!!urlSession
  resetAddress()
  if (!fromUrl) words.value=''
  insertOnStop=false
  writing=true
  update()
  try {
    if (command.kind==='unknown') throw Error('Try “go to field five” or “go to link six”.')
    const tab=await chrome.tabs.get(tabId)
    if (document.hidden || !tab.active || page!==source || field!==target) return
    let answer
    if (command.kind==='url') answer={url:command.url}
    else {
      answer=await chrome.tabs.sendMessage(tabId,{kind:'browser',command},{frameId:0})
      if (source!==page || target!==field || document.hidden) return
      if (answer?.missing && command.kind==='button' && command.name==='undo' && undo) {
        writing=false
        await apply('undo')
        return
      }
      if (answer?.error) throw Error(answer.error)
    }
    if (answer?.url) {
      if (command.newTab) {
        await chrome.tabs.create({openerTabId:tabId,url:answer.url})
        status('Opened in a new tab.')
      } else {
        url.value=answer.url
        address.schedule()
      }
    } else if (answer?.clicked) status('Activated '+answer.clicked+'.')
  } catch (error) {
    if (source!==page || field!==target || document.hidden) return
    const message=error.message || 'Could not use that command.'
    status(message,true)
    reader.speak({label:message,lang:field?.lang},()=>{
      if (source===page && target===field && autoListen.checked && !el('manage').open) start(fromUrl)
    })
  } finally {
    if (field===target && source===page) {
      writing=false
      update()
    }
  }
}
async function apply(action,paused=false) {
  if (writing || !target) return
  const value=action==='undo'?null:target.type==='textarea' ? words.value : parse(target,words.value)
  if (action!=='undo' && (value===null || value==='') && !target.choices) {
    if (autoListen.checked) {
      if (target.type==='number') return retryInvalid(numberHint())
      return retry(target.type==='email' ? 'Say a valid email address, including the domain.' : 'Please try again.')
    }
    return status('Check the transcript and try again.',true)
  }
  reader.stop()
  const id=target.id
  writing=true
  update()
  const dictated=target.type==='textarea' && (paused || (spokenDraft && dictating()))
  const answer=await request(action,value,dictated)
  if (target?.id!==id) return
  writing=false
  if (answer?.ok) {
    undo=answer.undo
    if (action==='apply') words.value=''
    status(action==='undo'?'Edit undone':(answer.sent?'Sent to ':'Inserted into ')+target.label)
  } else if (answer?.retry) {
    Object.assign(target,answer.retry)
    el('hint').textContent='Options: '+target.choices
    const message='You said: '+words.value.trim()+' and it is not one of the options: '+target.choices
    retry(message)
  } else if (autoListen.checked && answer?.invalid) {
    retry(answer.error)
  } else status(answer?.error||'Select the field again.',true)
  update()
  if (answer?.ok && paused && dictating() && autoListen.checked && !document.hidden &&
      !el('manage').open && document.activeElement!==url) {
    const selection=await request('isFocused')
    if (selection?.focused && target?.id===id && dictating() && autoListen.checked && !words.value &&
        !el('manage').open && document.activeElement!==url) start()
  }
}
function retry(message) {
  const field=target
  status(message,true)
  if (!document.hidden) reader.speak({label:message,lang:field?.lang},()=>{
    if (autoListen.checked && field===target && !el('manage').open) start()
  })
}
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
let checking=null
function listenForCommands() {
  if (page && !target && autoListen.checked && !words.value && !urlSession &&
      !address.pending && document.activeElement!==url && !reader.active && !el('manage').open) start()
}
async function resumeListening() {
  if (!autoListen.checked || words.value || phase!=='idle' || checking || reader.active ||
      writing || el('manage').open || address.pending || document.activeElement===url) return
  if (target) {
    // A cached panel can still point at a field the user left while it was closed.
    const field=target
    const selection=await request('isFocused')
    if (document.hidden || target!==field || phase!=='idle' || checking || reader.active ||
        words.value || writing || !autoListen.checked) return
    if (selection?.focused) return prompt(field)
    page?.postMessage({kind:'deselect',id:field.id})
    clearTarget()
  }
  listenForCommands()
}
function setupRequired() {
  el('permission').hidden=false
  status('Finish microphone setup in the Tell tab, then return to your form.')
}
async function openSetup() {
  setupRequired()
  try {
    await chrome.tabs.create({url:chrome.runtime.getURL('permission.html'),openerTabId:tabId})
  } catch {
    status('Could not open microphone setup. Try again.',true)
  }
}
async function start(forUrl=false,fromFocus=false) {
  if (checking || (!target && !forUrl && !page) || document.hidden || phase!=='idle' || writing) return
  address.cancel()
  reader.stop()
  const check=checking={}
  read.disabled=true
  const field=target
  try {
    // Chrome can dismiss a first-use prompt in its side panel. Ask in a
    // regular extension tab before opening the microphone.
    const permission=await navigator.permissions.query({name:'microphone'}).catch(()=>null)
    if (check!==checking || field!==target || document.hidden) return
    if (permission && permission.state!=='granted') {
      if (fromFocus) return
      setupUrl=forUrl
      return await openSetup()
    }
    if (forUrl) {
      urlSession={original:url.value}
      address.show('Preparing URL dictation…')
    }
    if (!field && !forUrl) page.postMessage({kind:'cancelFirst'})
    const type=forUrl?'address':dictating(field)?'dictation':field?.type || 'command'
    mic.start(engine.value,language.value,type,autoListen.checked)
  } finally {
    if (checking===check) checking=null
    update()
  }
}
function commandHint() {
  return dictation.checked ? 'Click an editor or say “go to example dot com”.' : 'Say “go to link 3” or “press button 2”.'
}
const mic=speech({
  state(next) {
    phase=next
    if (next==='loading') {
      insertOnStop=reviewOnSwitch=spokenDraft=false
      if (!urlSession) words.value=''
      el('permission').hidden=true
      status('Preparing speech model…')
    }
    if (next==='permission') status('Waiting for microphone permission…')
    if (next==='live') {
      if (!target && !urlSession) status('Listening… '+commandHint())
      else status(!autoListen.checked?'Listening…':dictating()?'Listening… Pause to insert and continue.':'Listening… Pause after your answer.')
    }
    if (urlSession && next==='live') address.show('Listening… Try “example dot com”.')
    if (urlSession && next==='finishing') address.show('Finishing URL…')
    if (next==='finishing') status('Finishing transcription…')
    record.style.removeProperty('--glow')
    el('wave').style.transform=''
    update()
  },
  level(n) {
    if (reduced.matches) return
    const power=Math.min(1,n*9)
    record.style.setProperty('--glow',power*15+'px')
    el('wave').style.transform='scaleY('+(0.65+power*0.7)+')'
  },
  partial(text) {
    if (urlSession) {
      url.value=spokenAddress(text)
      return
    }
    words.value=text
    words.scrollTop=words.scrollHeight
    updateTranscript()
  },
  result(text,pausedAfterSpeech) {
    if (reviewOnSwitch) {
      words.value=text
      update()
      return status(text.trim()?'Review the transcript, then press Insert text.':'Ready to listen.')
    }
    const browser=(urlSession || !dictating()) && browserCommand(text)
    if (browser) return runCommand(browser)
    if (urlSession) {
      const original=urlSession.original
      urlSession=null
      update()
      url.value=spokenAddress(text)
      if (!url.value) {
        url.value=original
        address.show('No address detected. Try again.',true)
      } else address.schedule()
      return status('URL dictation finished.')
    }
    if (!target) {
      words.value=''
      update()
      if (pausedAfterSpeech && autoListen.checked) return retry(commandHint())
      return status(commandHint())
    }
    const command=!dictating() && navigationCommand(text)
    if (command) return navigate(command)
    spokenDraft=dictating()
    words.value=spokenDraft ? formatDictation(text) : text
    updateTranscript()
    if (!text.trim() && pausedAfterSpeech) {
      const hint=target.type==='number' ? numberHint() : target.choices ? 'Options: '+target.choices : 'Listening again.'
      return retry('I didn’t catch that. '+hint)
    }
    if (!text.trim()) return status('No speech detected. Try again.',true)
    if (pausedAfterSpeech || insertOnStop || target.choices) apply('apply',pausedAfterSpeech)
    else if (spokenDraft && words.value==='\n') status('Press Insert text to start a new line.')
    else if (spokenDraft && words.value==='\n\n') status('Press Insert text to start a new paragraph.')
    else status('Review the transcript, then press Insert text.')
  },
  fail(message) {
    if (urlSession) {
      resetAddress()
      address.show(message,true)
      update()
    }
    if (/microphone access/i.test(message)) {
      setupRequired()
    } else status(message,true)
  }
})
function resetAddress() {
  address.cancel()
  if (urlSession) url.value=urlSession.original
  urlSession=null
  setupUrl=false
}
function cancel() {
  checking=null
  reader.stop()
  if (urlSession) resetAddress()
  else words.value=''
  mic.cancel()
  update()
  status('Canceled. No changes made.')
}
function close() {
  resetAddress()
  reader.stop()
  mic.cancel(true)
  if (chrome.sidePanel.close) chrome.sidePanel.close({tabId})
  else chrome.runtime.sendMessage({kind:'closePanel',tabId})
}
function escape() {
  if (address.pending) {
    address.cancel()
    address.show('Navigation canceled.')
  } else if (reader.active) reader.stop()
  else if (phase!=='idle') cancel()
  else close()
}
async function showModels() {
  const rows=[]
  let count=0
  for (const pack of allPacks) {
    const saved=await stored(pack)
    if (saved) count++
    if (saved || pack===selected() || pack===detector) {
      const title=pack.title||pack.languages.map(code=>names.of(code)).join(', ')||'Voice detector'
      rows.push(title+' · '+mb(pack.size)+(saved?' · Saved':' · Not saved'))
    }
  }
  el('files').textContent=rows.join('\n')
  el('remove').disabled=!count
}
function loadListeningSettings() {
  try {
    autoListen.checked=localStorage.getItem('tell-auto-listen')!=='false'
  } catch {}
}
function changeDictation(enabled,external) {
  fieldHint()
  update()
  if (!target && !urlSession && phase==='live') status('Listening… '+commandHint())
  // With a pending draft the focus prompt can belong to a different field.
  if (focusPrompt && dictating(focusPrompt.field)) reader.stop()
  if (target?.type!=='textarea' || urlSession) return
  if (phase==='live' || phase==='finishing') {
    // Never reinterpret a phrase already in flight as a page command.
    reviewOnSwitch=true
    mic.stop()
  } else if (enabled) {
    reader.stop()
    if (!external && !address.pending) prompt(target)
  }
}
async function init() {
  loadListeningSettings()
  const overlays=new Set()
  await bindDictation(dictation,(enabled,external)=>{
    if (enabled) hideNumbers()
    else showNumbers()
    changeDictation(enabled,external)
  })
  fieldHint()
  const prepareSelection=bindSelection(mic,describe,cancel)
  update()
  for (let i=0; i<29; i++) {
    const path=document.createElementNS('http://www.w3.org/2000/svg','path')
    const t=i/28
    path.setAttribute('d',`M0 81 C48 ${108-70*t} 68 ${7+70*t} 121 ${66+49*t}
      C177 ${172-46*t} 192 ${10+62*t} 250 80 C312 ${160-88*t} 345 ${-38+57*t} 398 ${54+56*t}
      C447 ${128+29*t} 467 ${61-34*t} 500 81`)
    path.setAttribute('opacity',.36+.38*Math.sin(t*Math.PI))
    el('lines').append(path)
  }
  if (!tabId) return
  function focusAddress() {
    cancelLanding()
    page?.postMessage({kind:'cancelFirst'})
    checking=null
    reader.stop()
    if (phase!=='idle' && !urlSession) cancel()
  }
  url.onfocus=()=>{
    if (urlSession) return
    focusAddress()
    if (autoListen.checked && !url.value) start(true,true)
  }
  url.oninput=event=>{
    // An edit takes priority over microphone setup and any queued final.
    const value=url.value
    focusAddress()
    if (urlSession) cancel()
    url.value=value
    if (event.isComposing) address.cancel()
    else address.schedule()
  }
  url.oncompositionstart=()=>address.cancel()
  url.oncompositionend=()=>address.schedule()
  urlMic.onclick=()=>{
    if (urlSession) {
      if (phase==='live') mic.stop()
      else cancel()
    } else {
      focusAddress()
      start(true)
    }
  }
  el('settings').onclick=()=>chrome.runtime.openOptionsPage()
  autoListen.onchange=()=>{
    try {localStorage.setItem('tell-auto-listen',autoListen.checked)} catch {}
    if (autoListen.checked && document.activeElement===url) start(true,true)
    else if (autoListen.checked && target) prompt(target)
    else if (autoListen.checked) listenForCommands()
    else if (phase!=='idle' || checking) cancel()
  }
  await bindAutoRead(autoRead,(enabled,external)=>{
    if (!enabled) reader.stop()
    else if (!external && !read.disabled) reader.speak(target)
  })
  function receive(message) {
    if (message.kind==='noFields') status('No available fields found. Start listening for a page command.')
    if (message.kind==='target') changeTarget(message.target)
    if (message.kind==='lost' && message.id===target?.id) clearTarget()
    if (message.kind==='suspend' && (reader.active || checking || phase!=='idle')) cancel()
    if (message.kind==='focus' && !document.hidden && message.follow &&
        (autoListen.checked || (phase==='idle' && message.field.type==='textarea')) &&
        !writing && !el('manage').open && (phase!=='idle' || !words.value)) {
      // Moving the caret in this editor should not discard speech in flight.
      if (dictating() && message.selected===target.id && phase!=='idle' && !urlSession) return
      chrome.tabs.sendMessage(tabId,{kind:'adopt',id:message.id},{documentId:message.owner}).catch(()=>{})
      return
    }
    if (message.kind==='focus' && autoRead.checked && !dictating(message.field) &&
        target && phase==='idle' && !checking && !document.hidden) {
      reader.stop()
      focusPrompt=message
      reader.speak(message.field)
    }
    if (message.kind==='stopFocus' && message.id===focusPrompt?.id) reader.stop()
    if (message.kind==='escape') escape()
  }
  // Overlay ports carry no edits. Closing one hides the numbers even if
  // Chrome keeps the side panel document alive in the background.
  function showNumbers(documentId) {
    if (!page || document.hidden || dictation.checked) return
    const port=chrome.tabs.connect(tabId,{name:'tell-numbers',documentId})
    overlays.add(port)
    port.onDisconnect.addListener(()=>{
      void chrome.runtime.lastError
      overlays.delete(port)
    })
  }
  function hideNumbers() {
    for (const port of overlays) port.disconnect()
    overlays.clear()
  }
  let waitingForVisibility=false
  function connect(opening=false) {
    if (page) return
    page=chrome.tabs.connect(tabId,{frameId:0,name:'tell'})
    showNumbers()
    update()
    // Wait for the page to report its selection. A later navigation also
    // reconnects this port, but is not a request to open the microphone.
    page.onMessage.addListener(message=>{
      if (opening && message.kind==='noSelection') {
        if (document.hidden) waitingForVisibility=true
        else listenForCommands()
      } else receive(message)
    })
    page.onDisconnect.addListener(()=>{
      const failed=chrome.runtime.lastError
      page=null
      waitingForVisibility=false
      hideNumbers()
      // A navigation can replace the entire form. Never carry drafts to
      // the next document or disable the dock while it is opening.
      words.value=''
      clearTarget()
      if (failed) status('Reload the form and select a field again.')
    })
  }
  chrome.tabs.onUpdated.addListener((id,change,tab)=>{
    if (id!==tabId || change.status!=='complete') return
    if (!landing) return connect()
    cancelLanding()
    if (document.hidden || !tab.active || phase!=='idle' || el('manage').open) return
    connect()
    page.postMessage({kind:'first'})
  })
  chrome.runtime.onMessage.addListener((message,sender)=>{
    if (sender.tab?.id!==tabId) return
    if (message.kind==='connectPanel' && sender.frameId===0) connect()
    if (message.kind==='frameReady' && sender.frameId!==0 && page) showNumbers(sender.documentId)
  })
  connect(true)
  read.onclick=()=>reader.active?reader.stop():reader.speak(target)
  record.onclick=()=>{
    if (phase==='idle') start()
    else if (phase==='live') mic.stop()
    else cancel()
  }
  words.oninput=()=>{spokenDraft=false;reader.stop();update()}
  el('clear').onclick=()=>{
    reader.stop()
    if (phase!=='idle') mic.cancel()
    words.value=''
    updateTranscript()
    status('Transcript cleared.')
  }
  el('insert').onclick=()=>{
    if (phase==='live') {
      insertOnStop=true
      mic.stop()
    } else if (phase==='idle') apply('apply')
  }
  el('undo').onclick=()=>{
    checking=null
    if (phase!=='idle') cancel()
    apply('undo')
  }
  el('close').onclick=close
  el('cancel').onclick=cancel
  el('models').onclick=()=>{showModels();el('manage').showModal()}
  el('done').onclick=()=>el('manage').close()
  el('remove').onclick=async()=>{mic.cancel(true);await removePacks();showModels();describe()}
  el('permission').onclick=openSetup
  document.addEventListener('keydown',e=>{
    if (e.repeat||el('manage').open) return
    if (e.key==='Escape') escape()
    if (e.altKey&&e.code==='KeyV') {
      e.preventDefault()
      if (e.target===url || urlSession) urlMic.click()
      else record.click()
    }
  })
  // Chrome can reuse the same panel document after a close. A tab switch
  // also hides it, but returning to a tab should not restart a stopped mic.
  let hiddenOnActiveTab
  document.addEventListener('visibilitychange',async()=>{
    if (document.hidden) {
      hiddenOnActiveTab=chrome.tabs.get(tabId).then(tab=>tab.active,()=>false)
      hideNumbers()
      checking=null
      reader.stop()
      address.cancel()
      cancelLanding()
      if (phase!=='idle') cancel()
      return
    }
    if (page) showNumbers()
    const reopening=hiddenOnActiveTab
    hiddenOnActiveTab=null
    const opened=waitingForVisibility || await reopening
    if (document.hidden) return
    waitingForVisibility=false
    if (opened) {
      if (!mic.ready && !mic.downloading) prepareSelection()
      loadListeningSettings()
    }
    if (el('permission').hidden) {
      if (opened) resumeListening()
      return
    }
    const permission=await navigator.permissions.query({name:'microphone'}).catch(()=>null)
    if (permission?.state==='granted' && phase==='idle') {
      el('permission').hidden=true
      status('Microphone ready.')
      if (setupUrl) {
        setupUrl=false
        start(true)
      } else if (target) prompt(target)
      else listenForCommands()
    }
  })
  window.addEventListener('pagehide',()=>{address.cancel();reader.stop();mic.cancel(true)})
}
init()
