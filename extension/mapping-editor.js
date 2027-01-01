import {ggufPacks} from './runtime/engine/catalog.js'
import {loadMappings,saveMappings} from './mappings.js'

const el=id=>document.getElementById(id)
const list=el('mappings'), row=el('mappingRow').content.firstElementChild
const from=el('mappingFrom'), to=el('mappingTo'), model=el('mappingEngine')
const add=el('addMapping'), match=el('mappingMatch')
const status=el('mappingStatus'), retry=el('retryMapping')

for (const select of [model,row.querySelector('[name=engine]')]) {
  select.add(new Option('All models',''))
  select.add(new Option('TinyASR','blood'))
  for (const pack of ggufPacks) select.add(new Option(pack.title,pack.engine))
}
for (const select of [match,row.querySelector('[name=match]')]) {
  select.add(new Option('Anywhere',''))
  select.add(new Option('On its own','utterance'))
  select.add(new Option('Navigation only','navigation'))
}

function announce(message,error=false,again=false) {
  status.textContent=message
  status.classList.toggle('error',error)
  retry.hidden=!again
}
function append(rule) {
  const item=row.cloneNode(true)
  item.querySelector('[name=from]').value=rule.from
  item.querySelector('[name=to]').value=rule.to
  item.querySelector('[name=engine]').value=rule.engine
  item.querySelector('[name=match]').value=rule.match || ''
  list.append(item)
}
function numberRows() {
  el('noMappings').hidden=!!list.children.length
  Array.from(list.children).forEach((item,i)=>{
    const n=i+1
    item.querySelector('.position').textContent=n
    const [up,down,remove]=item.querySelectorAll('button')
    up.disabled=n===1
    down.disabled=n===list.children.length
    up.setAttribute('aria-label','Move mapping '+n+' up')
    down.setAttribute('aria-label','Move mapping '+n+' down')
    remove.setAttribute('aria-label','Remove mapping '+n)
  })
}
let loaded=false
function checkPhrase() {
  add.disabled=!loaded || !from.value.trim()
}
async function load() {
  announce('Loading…')
  try {
    const mappings=await loadMappings()
    mappings.forEach(append)
    numberRows()
    loaded=true
    checkPhrase()
    announce('')
  } catch {
    announce('Could not load mappings.',true,true)
  }
}

// A blur followed by a move or remove can trigger two changes together.
// Serialize writes and always read the most recent order before saving.
let saving=false, pending=false
async function save() {
  pending=true
  if (saving) return
  saving=true
  while (pending) {
    pending=false
    const mappings=Array.from(list.children,item=>({
      from:item.querySelector('[name=from]').value.trim(),
      to:item.querySelector('[name=to]').value,
      engine:item.querySelector('[name=engine]').value,
      match:item.querySelector('[name=match]').value || undefined
    }))
    const invalid=mappings.findIndex(rule=>!rule.from)
    if (invalid>=0) {
      announce('Enter a word or phrase in mapping '+(invalid+1)+' to save changes.',true)
      break
    }
    announce('Saving…')
    try {
      await saveMappings(mappings)
      announce('Mappings saved.')
    } catch {
      announce('Could not save mappings.',true,true)
    }
  }
  saving=false
}
from.oninput=checkPhrase
el('newMapping').onsubmit=event=>{
  event.preventDefault()
  if (!from.value.trim() || !loaded) return
  append({from:from.value.trim(),to:to.value,engine:model.value,match:match.value})
  from.value=to.value=''
  checkPhrase()
  from.focus()
  numberRows()
  save()
}
list.onchange=save
list.onkeydown=event=>{
  if (!event.isComposing && event.key==='Enter' && event.target.matches('input')) event.target.blur()
}
list.onclick=event=>{
  const button=event.target.closest('button')
  if (!button || button.disabled) return
  const item=button.closest('li')
  const previous=item.previousElementSibling, next=item.nextElementSibling
  switch (button.dataset.action) {
    case 'up': previous.before(item); break
    case 'down': next.after(item); break
    case 'remove': item.remove(); break
  }
  numberRows()
  if (!item.isConnected) ((next||previous)?.querySelector('[name=from]') || from).focus()
  else (button.disabled ? item.querySelector('button:enabled') : button).focus()
  save()
}
retry.onclick=()=>loaded ? save() : load()
load()
