import {bindSelection} from './engine/selection.js'
import { controller, navigationCommand } from './core/fields.js'
import { speech } from './engine/speech.js'
import { allPacks, detector, packFor } from './engine/catalog.js'
import { sharedModels } from './engine/shared.js'
import { stored, removePacks } from './engine/models.js'

const el = id => document.getElementById(id)
const form = el('practice'), engine = el('engine'), language = el('language')
const record = el('record'), text = el('text'), status = el('status')
const names = new Intl.DisplayNames(['en'], {type:'language'})
const mb = size => (size / 1e6).toFixed(1) + ' MB'
const selectedPack = () => packFor(language.value, engine.value)
for (let i=0; i<29; i++) {
  const path = document.createElementNS('http://www.w3.org/2000/svg','path')
  const t = i/28
  path.setAttribute('d', `M0 81
    C48 ${108-70*t} 68 ${7+70*t} 121 ${66+49*t}
    C177 ${172-46*t} 192 ${10+62*t} 250 80
    C312 ${160-88*t} 345 ${-38+57*t} 398 ${54+56*t}
    C447 ${128+29*t} 467 ${61-34*t} 500 81`)
  path.setAttribute('opacity',.36+.38*Math.sin(t*Math.PI))
  el('lines').append(path)
}

let phase = 'idle', target, targetType, targetField, example
function tell(message, error=false) {
  status.textContent = message
  status.classList.toggle('error',error)
}
function describe() {
  tell(mic.ready ? 'Model ready · Live preview' : mic.downloading ? 'Preparing speech model…' : 'Choose a model or download it again.')
}
function updateButtons() {
  el('apply').disabled = !text.value.trim() || phase !== 'idle'
  el('clear').disabled = !text.value || phase !== 'idle'
}
const fields = controller(form, (name,phrase,type,field) => {
  targetField = field
  targetType = type
  target = name
  example = phrase
  el('example').textContent = '“' + phrase + '”'
})
let promptJob
function spokenAnswer(field) {
  if (field.type==='checkbox') return field.checked?'checked':'unchecked'
  if (field.options) return field.value ? field.selectedOptions[0].label : ''
  if (field.type==='date' && field.valueAsDate) {
    return field.valueAsDate.toLocaleDateString('en-US',{dateStyle:'long',timeZone:'UTC'})
  }
  return field.type==='email' ? field.value.replace('@',' at ').replaceAll('.',' dot ') : field.value.trim()
}
async function readThenListen(error='',review=false) {
  if (document.hidden) return
  let prompt=target
  if (review) {
    const value=spokenAnswer(targetField)
    prompt+=value ? '. Current value: '+value : '. Empty'
  }
  if (targetType==='checkbox') prompt+='. Yes or no?'
  if (targetField.options) prompt+='. Options: '+[...targetField.options].filter(o=>o.value && !o.disabled).map(o=>o.label).join(', ')
  if (targetType==='date') prompt+='. For example, today or tomorrow.'
  if (targetType==='number') prompt+='. From '+targetField.min+' to '+targetField.max+'.'
  if (error) prompt=error.includes(target) ? error : error+' '+prompt
  setPhase('reading')
  tell(prompt,!!error)
  const job=promptJob={}
  function listen() {
    if (promptJob!==job) return
    promptJob=null
    setPhase('idle')
    if (!document.hidden) mic.start(engine.value, language.value, targetType, true)
  }
  // Chrome can return an empty list while loading the system voices.
  if (!window.speechSynthesis) return listen()
  let voices=speechSynthesis.getVoices()
  for (let i=0; !voices.length && i<15; i++) {
    await new Promise(resolve=>setTimeout(resolve,100))
    if (promptJob!==job) return
    voices=speechSynthesis.getVoices()
  }
  const voice=voices.find(v=>v.localService && /^en\b/i.test(v.lang))
  if (!voice) return listen()
  const utterance=job.utterance=new SpeechSynthesisUtterance(prompt)
  utterance.voice=voice
  utterance.onend=utterance.onerror=listen
  speechSynthesis.speak(utterance)
}
function apply(phrase,guided=false) {
  text.value = phrase
  updateButtons()
  let advanced=false
  const review=navigationCommand(phrase)==='back'
  try {
    if (!phrase.trim()) throw Error('No speech detected. Try again.')
    tell(fields.apply(phrase,guided ? ()=>{advanced=true} : null))
  } catch (e) {
    if (guided) return readThenListen(e.message,review)
    return tell(e.message,true)
  }
  if (advanced) readThenListen('',review)
}
const labels = {idle:'Start listening', reading:'Cancel prompt', loading:'Cancel loading', permission:'Cancel', live:'Stop listening', finishing:'Transcribing…'}
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
function setPhase(next) {
  phase = next
  const busy = phase !== 'idle'
  form.inert = busy
  for (const control of [engine,language,el('models'),el('guide'),el('example'),el('resetForm'),text]) control.disabled = busy
  if (phase==='loading' && mic.downloading) engine.disabled=language.disabled=false
  if (engine.value === 'parakeet') language.disabled = true
  if (phase === 'loading') text.value = ''
  updateButtons()
  record.classList.toggle('stop',busy)
  record.classList.toggle('live',phase === 'live')
  record.style.removeProperty('--glow')
  el('wave').style.transform = ''
  el('action').textContent = labels[next]
  record.setAttribute('aria-label',labels[next])
  if (next === 'loading') tell('Preparing speech model…')
  if (next === 'permission') tell('Waiting for microphone permission…')
  if (next === 'live') tell('Listening for ' + target)
  if (next === 'finishing') tell('Finishing ' + target + '…')
}
const shared = await sharedModels()
const mic = speech({
  readModel: shared?.read,
  state:setPhase,
  level(rms) {
    if (reduced.matches) return
    const power = Math.min(1, rms*9)
    record.style.setProperty('--glow', power*15 + 'px')
    el('wave').style.transform = 'scaleY(' + (0.65+power*0.7) + ')'
  },
  partial(phrase) { text.value = phrase; text.scrollLeft = text.scrollWidth },
  result:apply,
  fail:message => tell(message,true)
})
function cancel() {
  const job=promptJob
  promptJob=null
  if (job?.utterance) speechSynthesis.cancel()
  mic.cancel()
  text.value = ''
  updateButtons()
  tell('Canceled for '+target+'.')
}
record.onclick = () => {
  if (phase === 'idle') {
    window.speechSynthesis?.getVoices()
    if (targetType==='checkbox') readThenListen()
    else mic.start(engine.value, language.value, targetType, true)
  }
  else if (phase === 'live') mic.stop()
  else cancel()
}
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || document.querySelector('dialog[open]') || e.repeat) return
  if (e.altKey && e.code === 'KeyV') { e.preventDefault(); record.click() }
  if (e.key === 'Escape' && phase !== 'idle') cancel()
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden && phase !== 'idle') cancel()
})
form.onsubmit = e => e.preventDefault()
el('phrase').onsubmit = e => { e.preventDefault(); apply(text.value) }
el('example').onclick = () => apply(example)
text.oninput = updateButtons
el('clear').onclick = () => { text.value = ''; updateButtons(); describe() }
el('resetForm').onclick = () => { fields.reset(); el('clear').onclick() }
for (const dialog of document.querySelectorAll('dialog')) dialog.querySelector('button').onclick = () => dialog.close()
el('guide').onclick = () => el('help').showModal()
async function showPacks() {
  const list = []
  let count = 0
  const sharedFiles = await shared?.saved().catch(() => null)
  if (sharedFiles) list.push('Manage shared files in the Tell extension under Models.\n')
  else if (sharedFiles === null) list.push('Reload Tell to reconnect to the extension.\n')
  for (const pack of allPacks) {
    const saved = await stored(pack)
    const inExtension = sharedFiles?.has(pack.sha256)
    if (saved) count++
    if (saved || inExtension || pack === selectedPack() || pack === detector) {
      const title = pack.title || pack.languages.map(code => names.of(code)).join(', ') || 'Voice detector'
      const where = [saved && 'Page', inExtension && 'Extension'].filter(Boolean).join(' + ')
      list.push(title + ' · ' + mb(pack.size) + ' · ' + (where || 'Not saved'))
    }
  }
  el('files').textContent = list.join('\n')
  el('remove').disabled = !count
}
el('models').onclick = () => { showPacks(); el('manage').showModal() }
el('remove').onclick = async () => {
  mic.cancel(true)
  await removePacks()
  showPacks()
  describe()
}
updateButtons()
bindSelection(mic,describe,cancel,shared)
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {})
