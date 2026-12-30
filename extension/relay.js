// The top document tracks the selection across frames. Chrome owns the dock,
// so the website gets a real viewport resize without changes to its styles.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const tabId = sender.tab?.id
  if (tabId == null || sender.id !== chrome.runtime.id) return
  let route = {frameId:0}
  switch (message.kind) {
    case 'pick':
      // Both calls must be made during the original user gesture. Awaiting
      // setOptions before calling open loses the gesture on some Chrome builds.
      chrome.sidePanel.setOptions({tabId,path:'dock.html?tab='+tabId,enabled:true})
      chrome.sidePanel.open({tabId})
      message.owner = sender.documentId
      break
    case 'lost':
    case 'escape':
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
