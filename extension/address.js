import {webAddress} from './runtime/core/address.js'

export function addressBar(input,message,tabId,navigate) {
  let pending
  function show(text,error=false) {
    message.textContent=text
    message.classList.toggle('error',error)
  }
  function cancel() {
    clearTimeout(pending)
    pending=undefined
    show('')
  }
  function schedule() {
    cancel()
    const value=input.value
    if (!value.trim()) return
    const url=webAddress(value)
    if (url) show('Opens in this tab in 2 seconds. Esc cancels.')
    const timer=pending=setTimeout(async()=>{
      if (timer!==pending || document.hidden || value!==input.value) return
      if (!url) {
        pending=undefined
        return show('Enter a complete HTTP or HTTPS address.',true)
      }
      try {
        const tab=await chrome.tabs.get(tabId)
        if (timer!==pending) return
        if (document.hidden || !tab.active || value!==input.value) return cancel()
        await navigate(url)
        if (timer!==pending) return
        cancel()
        input.value=''
        input.blur()
      } catch {
        if (timer!==pending) return
        pending=undefined
        show('Could not open this address.',true)
      }
    },2000)
  }
  return {schedule,cancel,show,get pending(){return pending!==undefined}}
}
