import {speech} from './runtime/engine/speech.js'
import {allPacks, detector, ggufPacks, ggufFor, packFor, packs} from './runtime/engine/catalog.js'
import {stored,removePacks} from './runtime/engine/models.js'
import {navigationCommand,parse} from './runtime/core/fields.js'
import {browserCommand} from './runtime/core/commands.js'
import {fieldReader} from './reader.js'
import {bindAutoRead} from './settings.js'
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
let focusId
const reader=fieldReader(chrome.tts,(active,error)=>{
  if (!active) focusId=null
  read.classList.toggle('reading',active)
  read.title=active?'Stop reading':'Read field aloud'
  read.setAttribute('aria-label',read.title)
  el('readError').hidden=!error
  el('readError').textContent=error||''
})
const names = new Intl.DisplayNames(['en'], {type:'language'})
const mb = size => (size/1e6).toFixed(1)+' MB'
const selected = () => packFor(language.value,engine.value)
let target, page, phase='idle', undo=false, revision=0, preferred='en', writing=false
function request(action,value) {
  const advance=action==='apply' && autoListen.checked
  return chrome.tabs.sendMessage(tabId,{kind:'edit',action,value,id:target.id,advance},{documentId:target.owner})
    .catch(()=>({error:'Select the field again.'}))
}
function status(text,error=false) {
  revision++
  el('status').textContent=text
  el('status').classList.toggle('error',error)
}
async function describe() {
  const id=++revision
  const pack=selected()
  const bytes=(await stored(pack)?0:pack.size)+(await stored(detector)?0:detector.size)
  if (revision===id) status(bytes ? mb(bytes)+' download on first use' : 'Model saved on this device')
}
function languages() {
  const auto=engine.value==='parakeet'
  language.replaceChildren()
  if (auto) language.add(new Option('Automatic','auto'))
  else {
    const codes=[...(ggufFor(engine.value)?.languages ?? packs.flatMap(p=>p.languages))]
    codes.sort((a,b)=>names.of(a).localeCompare(names.of(b)))
    for (const code of codes) language.add(new Option(names.of(code),code))
    language.value=codes.includes(preferred)?preferred:'en'
  }
  language.disabled=auto
}
let insertOnStop=false
const labels={idle:'Start listening',loading:'Cancel loading',permission:'Cancel',live:'Stop listening',finishing:'Transcribing…'}
function updateTranscript() {
  el('clear').disabled=!!urlSession||writing||!words.value
  el('insert').disabled=!!urlSession||writing||!target||(phase!=='idle' && phase!=='live')||!words.value.trim()
}
function update() {
  const busy=phase!=='idle'
  for (const control of [engine,language,el('models'),words]) control.disabled=busy||writing
  if (engine.value==='parakeet') language.disabled=true
  record.disabled=(!target && !urlSession && (!page || !!words.value && !busy))||writing||phase==='finishing'
  url.disabled=writing
  urlMic.disabled=writing||phase==='finishing'
  urlMic.classList.toggle('stop',!!urlSession)
  urlMic.title=urlSession ? (phase==='live'?'Stop URL dictation':'Cancel URL dictation') : 'Dictate URL'
  urlMic.setAttribute('aria-label',urlMic.title)
  el('field').textContent=urlSession?'Go to URL':target?.label||(!target && busy?'Voice command':'Select a field')
  read.disabled=!target||busy||checking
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
  let promptField=field
  if (navigated==='back') {
    const answer=await request('readValue')
    if (target!==field || document.hidden || phase!=='idle' || reader.active || writing) return
    if (answer?.currentValue===undefined) return status(answer?.error||'Select the field again.',true)
    promptField={...field,currentValue:answer.currentValue}
  }
  const listen=()=>{
    if ((autoListen.checked || (navigated && navigated!=='first')) && target===field && !words.value && !el('manage').open) start()
  }
  if (navigated || field.advanced || autoRead.checked || field.choices) reader.speak(promptField,listen)
  else listen()
}
function changeTarget(next) {
  if (!next || next.id===target?.id) return
  resetAddress()
  checking=null
  reader.stop()
  if (phase!=='idle') mic.cancel()
  if (el('manage').open) el('manage').close()
  if (target) words.value=''
  target=next
  writing=false
  undo=!!next.advanced
  el('hint').textContent=next.choices ? 'Options: '+next.choices :
    next.type==='number' ? numberHint() :
    next.type==='email' ? 'Try “alex at example dot com”.' :
    'With automatic listening on, pause to insert. Stop to review.'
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
  el('hint').textContent='Click the number beside a field or press Alt+V in it.'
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
async function apply(action) {
  if (writing || !target) return
  const value=action==='undo'?null:parse(target,words.value)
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
  const answer=await request(action,value)
  if (target?.id!==id) return
  writing=false
  if (answer?.ok) {
    undo=answer.undo
    if (undo) words.value=''
    status(undo?'Inserted into '+target.label:'Edit undone')
  } else if (answer?.retry) {
    Object.assign(target,answer.retry)
    el('hint').textContent='Options: '+target.choices
    const message='You said: '+words.value.trim()+' and it is not one of the options: '+target.choices
    retry(message)
  } else if (autoListen.checked && answer?.invalid) {
    retry(answer.error)
  } else status(answer?.error||'Select the field again.',true)
  update()
}
function retry(message) {
  const field=target
  status(message,true)
  if (!document.hidden) reader.speak({label:message,lang:field.lang},()=>{
    if (autoListen.checked && field===target && !el('manage').open) start()
  })
}
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
let checking=null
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
    // regular extension tab before downloading or initializing the model.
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
    mic.start(engine.value,language.value,forUrl?'address':field?.type || 'command',autoListen.checked)
  } finally {
    if (checking===check) checking=null
    update()
  }
}
const mic=speech({
  state(next) {
    phase=next
    if (next==='loading') {
      insertOnStop=false
      if (!urlSession) words.value=''
      el('permission').hidden=true
      status('Preparing speech model…')
    }
    if (next==='permission') status('Waiting for microphone permission…')
    if (next==='live') status(autoListen.checked?'Listening… Pause after your answer.':'Listening…')
    if (urlSession && next==='live') address.show('Listening… Try “example dot com”.')
    if (urlSession && next==='finishing') address.show('Finishing URL…')
    if (next==='finishing') status('Finishing transcription…')
    el('progress').hidden=true
    record.style.removeProperty('--glow')
    el('wave').style.transform=''
    update()
  },
  progress(n) {
    el('progress').hidden=false
    el('progress').value=n
    status(n<1?'Loading model · '+Math.floor(n*100)+'%':'Starting engine…')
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
    const browser=browserCommand(text)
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
      return status('Try “go to link six” or “click send”.',true)
    }
    const command=navigationCommand(text)
    if (command) return navigate(command)
    words.value=text
    updateTranscript()
    if (!text.trim() && pausedAfterSpeech) {
      const hint=target.type==='number' ? numberHint() : target.choices ? 'Options: '+target.choices : 'Listening again.'
      return retry('I didn’t catch that. '+hint)
    }
    if (!text.trim()) return status('No speech detected. Try again.',true)
    if (pausedAfterSpeech || insertOnStop || target.choices) apply('apply')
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
      rows.push(title+' · '+mb(pack.size)+(saved?' · Saved':' · Download on use'))
    }
  }
  el('files').textContent=rows.join('\n')
  el('remove').disabled=!count
}
async function init() {
  for (const pack of ggufPacks) engine.add(new Option(pack.title,pack.engine))
  try {
    autoListen.checked=localStorage.getItem('tell-auto-listen')!=='false'
    const saved=localStorage.getItem('tell-engine')
    if (ggufFor(saved)) engine.value=saved
    preferred=localStorage.getItem('tell-lang')||'en'
  } catch {}
  languages()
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
    else if (autoListen.checked) prompt(target)
    else if (phase!=='idle' || checking) cancel()
  }
  await bindAutoRead(autoRead,enabled=>{
    if (!enabled) reader.stop()
    else if (!read.disabled) reader.speak(target)
  })
  function receive(message) {
    if (message.kind==='noFields') status('No available fields found. Start listening for a page command.')
    if (message.kind==='target') changeTarget(message.target)
    if (message.kind==='lost' && message.id===target?.id) clearTarget()
    if (message.kind==='suspend' && (reader.active || checking || phase!=='idle')) cancel()
    if (message.kind==='focus' && !document.hidden && message.follow && autoListen.checked &&
        !writing && !el('manage').open && (phase!=='idle' || !words.value)) {
      chrome.tabs.sendMessage(tabId,{kind:'adopt',id:message.id},{documentId:message.owner}).catch(()=>{})
      return
    }
    if (message.kind==='focus' && autoRead.checked && !read.disabled && !document.hidden) {
      reader.stop()
      focusId=message.id
      reader.speak(message.field)
    }
    if (message.kind==='stopFocus' && message.id===focusId) reader.stop()
    if (message.kind==='escape') escape()
  }
  function connect() {
    if (page) return
    page=chrome.tabs.connect(tabId,{frameId:0,name:'tell'})
    update()
    page.onMessage.addListener(receive)
    page.onDisconnect.addListener(()=>{
      const failed=chrome.runtime.lastError
      page=null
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
    if (message.kind==='connectPanel' && sender.tab?.id===tabId && sender.frameId===0) connect()
  })
  connect()
  read.onclick=()=>reader.active?reader.stop():reader.speak(target)
  engine.onchange=()=>{
    try {localStorage.setItem('tell-engine',engine.value)} catch {}
    languages()
    describe()
  }
  language.onchange=()=>{
    preferred=language.value
    try {localStorage.setItem('tell-lang',preferred)} catch {}
    describe()
  }
  record.onclick=()=>{
    if (phase==='idle') start()
    else if (phase==='live') mic.stop()
    else cancel()
  }
  words.oninput=()=>{reader.stop();update()}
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
  document.addEventListener('visibilitychange',async()=>{
    if (document.hidden) {checking=null;reader.stop();address.cancel();cancelLanding()}
    if (document.hidden && phase!=='idle') cancel()
    if (document.hidden || el('permission').hidden) return
    const permission=await navigator.permissions.query({name:'microphone'}).catch(()=>null)
    if (permission?.state==='granted' && phase==='idle') {
      el('permission').hidden=true
      status('Microphone ready.')
      if (setupUrl) {
        setupUrl=false
        start(true)
      } else prompt(target)
    }
  })
  window.addEventListener('pagehide',()=>{address.cancel();reader.stop();mic.cancel(true)})
}
init()
