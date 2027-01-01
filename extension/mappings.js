import {ggufFor} from './runtime/engine/catalog.js'

// Corrections observed with TinyASR. Keep them editable and restrict
// command-like corrections to complete utterances.
function defaults() {
  return [
    ...['navigation','dictation','chat'].map(name=>({
      from:'change the mode '+name,to:'change to mode '+name,engine:'blood',match:'utterance'
    })),
    ...['pay job','put a job'].map(from=>({from,to:'page up',engine:'blood',match:'navigation'}))
  ]
}
function valid(rule) {
  return typeof rule?.from==='string' && !!rule.from.trim() && typeof rule.to==='string' &&
    [undefined,'utterance','navigation'].includes(rule.match) &&
    (rule.engine==='' || rule.engine==='blood' || !!ggufFor(rule.engine))
}
function read(value) {
  return Array.isArray(value) ? value.filter(valid) : defaults()
}
export async function loadMappings() {
  return read((await chrome.storage.local.get('mappings')).mappings)
}
export function saveMappings(mappings) {
  if (!mappings.every(valid)) throw Error('Check the phrase and model for each mapping.')
  return chrome.storage.local.set({mappings})
}
export function watchMappings(update) {
  chrome.storage.local.onChanged.addListener(({mappings})=>{
    if (mappings) update(read(mappings.newValue))
  })
}

// A mapping is a literal phrase, never a user-supplied regular expression.
// Match Unicode words, tolerate different spaces, and preserve replacement
// case and dollar signs. Each rule sees the result of earlier rules once.
export function applyMappings(text,engine,mappings,mode) {
  for (const rule of mappings) {
    if (rule.engine && rule.engine!==engine) continue
    const from=rule.from.trim()
    if (!from) continue
    const literal=from.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/\s+/g,'\\s+')
    if (rule.match) {
      if (rule.match==='navigation' && mode!=='navigation') continue
      const whole=new RegExp('^'+literal+'[.,!?…]*$','iu')
      if (whole.test(text.trim())) text=rule.to
      continue
    }
    const pattern=new RegExp('(?<![\\p{L}\\p{M}\\p{N}_])'+literal+'(?![\\p{L}\\p{M}\\p{N}_])','giu')
    const replaced=text.replace(pattern,()=>rule.to)
    if (replaced===text) continue
    text=replaced
    if (!rule.to) {
      text=text.replace(/[ \t]+/g,' ').replace(/ +([.,!?;:])/g,'$1').trim()
      if (/^[.,!?…]*$/.test(text)) return ''
    }
  }
  return text
}
