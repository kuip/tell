import {cardinal,normalize,parse} from './fields.js'
import {spokenAddress,webAddress} from './address.js'

// Only complete utterances reserve these words. In particular, a final
// "send" at the end of a longer sentence belongs to the draft.
export function modeCommand(phrase) {
  return phrase.trim().match(/^change\s+to\s+mode[\s,:-]+(navigation|dictation|chat)[.!?…]*$/i)?.[1].toLowerCase()
}

export function chatSendCommand(phrase,isolated) {
  return isolated===true && /^send(?:\.{3}|[.!?…])?$/i.test(phrase.trim())
}

function position(value) {
  const text=cardinal(value.replace(/^(?:number |#\s*)/,''))
  if (!/^(?:\d+|[a-z]+(?:[ -][a-z]+)?)$/.test(text)) return null
  const n=parse({type:'number'},text)
  return n===null ? null : Number(n)
}

// A reserved command stays a command even when its destination is missing.
// Keep the original path case when the destination is a spoken address.
export function browserCommand(phrase) {
  const scroll=normalize(phrase).match(/^page[\s-]+(up|down)$/)
  if (scroll) return {kind:'scroll',direction:scroll[1]}
  const match=phrase.trim().match(/^(go\s+to|click|press|tap)\b[\s,:-]*(.*)$/is)
  if (!match) return null
  const go=/^go/i.test(match[1])
  const raw=match[2].trim().replace(/[.!?,…]+$/,'').replace(/\s+/g,' ')
  const suffix=/[\s,.:–—-]+(?:in )?(?:a )?new tab$/i
  const newTab=go && suffix.test(raw)
  const dest=newTab ? raw.replace(suffix,'') : raw
  const text=normalize(dest).replace(/^the /,'')
  const prefix=text.match(/^(field|link|button)\s+(.+)$/)
  const numbered=prefix || text.match(/^(.+) (field|link|button)$/)
  if (numbered) {
    const kind=prefix ? numbered[1] : numbered[2]
    const name=prefix ? numbered[2] : numbered[1]
    if ((go || kind==='button') && (!newTab || kind==='link')) {
      // TinyASR often transcribes “press button two” as “press button too”.
      // Only interpret homophones in the explicit button-number position.
      const index=kind==='button' && prefix && /^(?:number )?to(?:o)?$/.test(name) ? 2 : position(name)
      if (index!==null) return {kind,index,newTab}
      if (kind==='button' || (go && prefix)) return {kind,name,newTab}
    }
  }
  if (!go) return {kind:'button',name:text,newTab:false}
  const url=webAddress(spokenAddress(dest))
  if (url) return {kind:'url',url,newTab}
  return {kind:'unknown'}
}
