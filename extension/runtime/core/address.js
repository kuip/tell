// Only interpret punctuation words in dictation. Pasted paths and query
// strings must keep their spelling, case and punctuation.
export function spokenAddress(text) {
  return text.trim().replace(/[.!?,…]+$/,'')
    .replace(/^(https?)\s+colon\s+slash\s+slash\s+/i,'$1://')
    .replace(/^w\s+w\s+w\b/i,'www')
    .replace(/\s+(dot|slash|dash|hyphen|underscore|colon)\s+/gi,(_,word)=>
      ({dot:'.',slash:'/',dash:'-',hyphen:'-',underscore:'_',colon:':'})[word.toLowerCase()])
    .replace(/\s*([./:])\s*/g,'$1')
}

export function webAddress(text) {
  const value=text.trim()
  if (!value || /[\s\\\x00-\x1f]/.test(value)) return null
  const explicit=/^https?:\/\//i.test(value)
  const address=explicit ? value : 'https://'+value
  const host=address.replace(/^https?:\/\//i,'').split(/[/?#]/)[0]
  if (!host || host.includes('@') || host.endsWith(':')) return null
  try {
    const url=new URL(address)
    const name=url.hostname
    if (url.username || url.password || !['http:','https:'].includes(url.protocol)) return null
    if (name!=='localhost' && !name.startsWith('[')) {
      const labels=name.split('.')
      if (!explicit && labels.length<2) return null
      if (/^[a-z]$/.test(labels.at(-1))) return null
      if (/^[\d.]+$/.test(name) && !/^\d+(\.\d+){3}(:\d+)?$/.test(host)) return null
      if (!labels.every(s=>/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(s))) return null
    }
    return url.href
  } catch { return null }
}
