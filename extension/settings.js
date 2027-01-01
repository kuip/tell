// The background reader needs the same settings even when no panel is open.
async function bindSwitch(control,key,legacyKey,onToggle) {
  const storage=chrome.storage.local
  function sync(enabled) {
    if (control.checked===enabled) return
    control.checked=enabled
    onToggle(enabled,true)
  }
  try {
    let value=(await storage.get(key))[key]
    if (value===undefined) {
      const legacy=localStorage.getItem(legacyKey)
      if (legacy!==null) {
        value=legacy==='true'
        await storage.set({[key]:value})
      }
    }
    control.checked=value ?? control.defaultChecked
    storage.onChanged.addListener(changes=>{
      if (changes[key]) sync(changes[key].newValue ?? control.defaultChecked)
    })
    control.onchange=async()=>{
      const enabled=control.checked
      onToggle(enabled)
      try {
        await storage.set({[key]:enabled})
      } catch {
        sync(!enabled)
        control.title='Could not save this setting. Try reloading Tell.'
      }
    }
    control.disabled=false
  } catch {
    control.title='Could not load settings. Try reloading Tell.'
  }
}

export function bindAutoRead(control,onToggle=()=>{}) {
  return bindSwitch(control,'autoRead','tell-auto-read',onToggle)
}

export function savedMode({mode,dictation}) {
  if (['navigation','dictation','chat'].includes(mode)) return mode
  return dictation===true ? 'dictation' : 'navigation'
}

export async function bindMode(control,onChange) {
  const storage=chrome.storage.local
  let preferred=control.value, autoChat=false
  try {
    const settings=await storage.get(['mode','dictation'])
    if (settings.mode===undefined && settings.dictation===undefined) {
      settings.dictation=localStorage.getItem('tell-dictation')==='true'
    }
    control.value=preferred=savedMode(settings)
    if (!settings.mode) await storage.set({mode:control.value})
    storage.onChanged.addListener(({mode})=>{
      if (!mode) return
      preferred=savedMode({mode:mode.newValue})
      if (autoChat || control.value===preferred) return
      control.value=preferred
      onChange(true)
    })
  } catch {
    control.title='Could not load the saved mode.'
  }
  control.onchange=()=>{
    onChange(false)
    if (autoChat) return
    preferred=control.value
    storage.set({mode:preferred}).catch(()=>{
      control.title='Could not save this mode.'
    })
  }
  control.disabled=false
  // Only a new top-level document selects the site default. Explicit mode
  // changes on chat sites last for this visit and leave other tabs alone.
  return enabled=>{
    autoChat=enabled
    control.value=autoChat?'chat':preferred
  }
}

const setting=globalThis.document?.getElementById('readOnFocus')
if (setting) bindAutoRead(setting)
