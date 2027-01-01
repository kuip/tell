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

export function bindDictation(control,onToggle) {
  return bindSwitch(control,'dictation','tell-dictation',onToggle)
}

const setting=document.getElementById('readOnFocus')
if (setting) bindAutoRead(setting)
