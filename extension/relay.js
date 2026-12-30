import {fieldReader} from './reader.js'

// Use the system voice even when there is no panel. An open panel handles
// its own announcements so it can keep them out of the microphone.
const reader=fieldReader(chrome.tts,()=>{})
let focusId
function silence() {
  focusId=null
  reader.stop()
}
chrome.storage.local.onChanged.addListener(changes=>{
  if (changes.autoRead && !changes.autoRead.newValue) silence()
})
chrome.tabs.onActivated.addListener(silence)

// The top document tracks the selection across frames. Chrome owns the dock,
// so the website gets a real viewport resize without changes to its styles.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const tabId = sender.tab?.id
  if (tabId == null || sender.id !== chrome.runtime.id) return
  let route = {frameId:0}
  switch (message.kind) {
    case 'focus':
      if (!sender.tab.active) return
      silence()
      focusId=message.id
      chrome.tabs.sendMessage(tabId,message,route).then(async handled=>{
        if (!handled && focusId===message.id) await reader.speak(message.field)
        reply(true)
      },()=>reply(false))
      return true
    case 'stopFocus':
      if (focusId===message.id) silence()
      break
    case 'pick':
      silence()
      // Both calls must be made during the original user gesture. Awaiting
      // setOptions before calling open loses the gesture on some Chrome builds.
      chrome.sidePanel.setOptions({tabId,path:'dock.html?tab='+tabId,enabled:true})
      chrome.sidePanel.open({tabId})
      message.owner = sender.documentId
      break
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
