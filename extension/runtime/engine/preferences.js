import {allPacks, ggufFor} from './catalog.js'

// Keep the pair atomic. The language preference survives a temporary switch
// to automatic detection or an engine that doesn't support that language.
export const defaultEngine = 'blood' // TinyASR
const key = 'tell-selection'
const languages = new Set(allPacks.flatMap(pack => pack.languages))
export function selection(value) {
  if (!value || (value.engine !== 'blood' && !ggufFor(value.engine)) || !languages.has(value.language)) return
  return {engine:value.engine, language:value.language}
}

export function savedSelection() {
  try {
    const saved = selection(JSON.parse(localStorage.getItem(key)))
    if (saved) return saved
    const engine = localStorage.getItem('tell-engine')
    const language = localStorage.getItem('tell-lang')
    if (engine || language) return selection({engine:engine || defaultEngine, language:language || 'en'})
  } catch { /* Storage can be disabled. */ }
}

export function saveSelection(value) {
  const pair = selection(value)
  if (!pair) return
  try { localStorage.setItem(key, JSON.stringify(pair)) } catch {}
}

export function watchSelection(apply) {
  window.addEventListener('storage', event => {
    if (event.key !== key || event.storageArea !== localStorage) return
    const pair = savedSelection()
    if (pair) apply(pair)
  })
}
