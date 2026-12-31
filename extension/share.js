// Advertise the installed extension only to the top-level Tell playground.
// The extension ID varies for unpacked installations.
const playground = () => ['/tell/', '/tell/index.html'].includes(location.pathname)
if (!chrome.extension.inIncognitoContext && playground()) {
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message.kind === 'confirmPlayground' && sender.id === chrome.runtime.id) reply(playground())
  })
  document.addEventListener('tell-model-store', () => {
    document.documentElement.dataset.tellStore = chrome.runtime.getURL('models.html')
  }, {once:true})
}
