import {fieldReader} from './reader.js'

// An open panel handles its own announcements so it can keep them out of
// the microphone. With it closed, read only on a click or Tab, never on
// autofocus or a page script moving focus.
const reader=fieldReader(chrome.tts,()=>{})
let focusId,editorFocused
function silence() {
  focusId=null
  editorFocused=false
  reader.stop()
}
chrome.storage.local.onChanged.addListener(changes=>{
  if (changes.autoRead && !changes.autoRead.newValue) silence()
  if (editorFocused && changes.dictation && changes.dictation.newValue!==false) silence()
})
// Chrome tracks the toolbar toggle even when its own close button is used.
// Give each tab a separate dock so a draft never follows a different tab.
function configure(tabId) {
  return chrome.sidePanel.setOptions({tabId,path:'dock.html?tab='+tabId,enabled:true})
}
chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true})
chrome.tabs.query({active:true}).then(tabs=>tabs.forEach(tab=>configure(tab.id)))
chrome.tabs.onActivated.addListener(({tabId})=>{
  silence()
  configure(tabId)
})

// The top document tracks the selection across frames. Chrome owns the dock,
// so the website gets a real viewport resize without changes to its styles.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.kind==='closePanel' && sender.url===chrome.runtime.getURL('panel.html')) {
    // Chrome before 141 only closes a dock by disabling it. Re-enable
    // the entry after closing so the toolbar can open it again.
    const tabId=message.tabId
    chrome.sidePanel.setOptions({tabId,enabled:false}).then(()=>configure(tabId))
    return
  }
  const tabId = sender.tab?.id
  if (tabId == null || sender.id !== chrome.runtime.id) return
  let route = {frameId:0}
  switch (message.kind) {
    case 'focus':
      if (!sender.tab.active) return
      message.owner=sender.documentId
      silence()
      focusId=message.id
      editorFocused=message.field.type==='textarea'
      chrome.tabs.sendMessage(tabId,message,route).then(async handled=>{
        if (!handled && message.readWhenClosed && focusId===message.id) {
          const silent=editorFocused && (await chrome.storage.local.get('dictation')).dictation!==false
          if (!silent && focusId===message.id) await reader.speak(message.field)
        }
        reply(true)
      }).catch(()=>reply(false))
      return true
    case 'stopFocus':
      if (focusId===message.id) silence()
      break
    case 'pick':
      silence()
      // Keep both calls in the original user gesture.
      configure(tabId)
      chrome.sidePanel.open({tabId})
      message.owner = sender.documentId
      break
    case 'follow':
      message.owner=sender.documentId
      break
    case 'suspend':
    case 'escape':
      silence()
      break
    case 'lost':
      break
    case 'release':
      if (sender.frameId !== 0) return
      route = {documentId:message.owner}
      break
    default: return
  }
  chrome.tabs.sendMessage(tabId,message,route).then(reply,()=>reply({error:'Select the field again.'}))
  return true
})
