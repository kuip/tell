// Both controls share one setting with every form tab, including tabs that
// never opened the dictation panel.
export async function bindAutoRead(control,onToggle=()=>{}) {
  const storage=chrome.storage.local
  storage.onChanged.addListener(changes=>{
    if (!changes.autoRead) return
    control.checked=changes.autoRead.newValue===true
    if (!control.checked) onToggle(false)
  })
  try {
    let {autoRead}=await storage.get('autoRead')
    if (autoRead===undefined && localStorage.getItem('tell-auto-read')==='true') {
      autoRead=true
      await storage.set({autoRead})
    }
    control.checked=autoRead===true
    control.onchange=async()=>{
      const enabled=control.checked
      onToggle(enabled)
      try {
        await storage.set({autoRead:enabled})
      } catch {
        control.checked=!enabled
        control.title='Could not save this setting. Try reloading Tell.'
      }
    }
    control.disabled=false
  } catch {
    control.title='Could not load settings. Try reloading Tell.'
  }
}

const setting=document.getElementById('readOnFocus')
if (setting) bindAutoRead(setting)
