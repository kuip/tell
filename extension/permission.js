const button=document.querySelector('#grant')
const settings=document.querySelector('#settings')
const title=document.querySelector('#title')
const status=document.querySelector('#status')
const help=document.querySelector('#help')

settings.onclick=()=>chrome.tabs.create({url:'chrome://settings/content/microphone'})

async function check() {
  button.disabled=true
  button.textContent='Waiting for Chrome…'
  settings.hidden=true
  title.textContent='Enable your microphone'
  status.textContent='Choose Allow in Chrome’s prompt.'
  try {
    const stream=await navigator.mediaDevices.getUserMedia({audio:true})
    stream.getTracks().forEach(track=>track.stop())
    title.textContent='Microphone ready'
    status.textContent='Return to your form to continue dictating.'
    help.textContent='Tell starts listening on return if Listen automatically is on.'
    button.textContent='Return to form'
    button.onclick=()=>window.close()
  } catch (error) {
    button.textContent='Try again'
    if (error.name==='NotAllowedError') {
      const permission=await navigator.permissions.query({name:'microphone'}).catch(()=>null)
      const blocked=permission?.state==='denied'
      title.textContent=blocked?'Microphone access blocked':'Microphone access needed'
      status.textContent=blocked
        ? 'Open Chrome microphone settings. If Tell is blocked, allow it or remove its blocked entry. Return here and try again.'
        : 'Choose Try again and allow microphone access when Chrome asks.'
      help.textContent=navigator.platform.startsWith('Mac')
        ? 'If Chrome still can’t access the microphone, enable Google Chrome in System Settings → Privacy & Security → Microphone. Restart Chrome if prompted.'
        : 'If Chrome still can’t access the microphone, allow Chrome in your computer’s microphone privacy settings.'
      settings.hidden=false
    } else {
      title.textContent='Microphone unavailable'
      status.textContent=error.name==='NotFoundError'?'Connect a microphone and try again.':'Check your input device and close other apps using the microphone, then try again.'
      help.textContent='You can also type directly into the Tell panel.'
    }
  } finally {
    button.disabled=false
  }
}
button.onclick=check
check()
