// Use only named, local voices supplied by the platform. Don't fall back to
// Chrome's automatic choice, which can include network speech providers.
export function systemVoice(voices,language) {
  const local=voices.filter(v=>v.voiceName && v.remote===false && !v.extensionId)
  const lang=language.toLowerCase().replaceAll('_','-')
  const base=lang.split('-')[0]
  return local.find(v=>v.lang?.toLowerCase()===lang) ||
    local.find(v=>v.lang?.toLowerCase().split('-')[0]===base) || local[0]
}

// Mail addresses can trigger a voice's spelling mode. Speak the words and
// punctuation separately, with a real pause before the example.
function utterances({label,description,choices,currentValue}) {
  const address = /[\w.+-]+@[\w.-]+\.\w+/g
  const expand = text=>text.replace(address,mail=>mail.replace('@',' at ').replaceAll('.',' dot '))
  const parts=[expand(label)]
  if (currentValue!==undefined) {
    parts.push(currentValue ? 'Current value: '+expand(currentValue) : 'Empty.')
  } else if (description) {
    const example=expand(description)
    if (example!==description) parts.push(example)
    else parts[0]+=(/[.!?]$/.test(label)?' ':'. ')+description
  }
  if (choices) parts.push('Options: '+choices)
  // Leave room below the Chrome speech API's per-utterance limit.
  return parts.flatMap(text=>text.replace(/[<>]/g,' ').match(/[\s\S]{1,3000}(?:\s|$)|[\s\S]{1,3000}/g) || [])
}

export function fieldReader(tts,changed) {
  let current
  function stop() {
    const previous=current
    current=null
    clearTimeout(previous?.timer)
    if (previous?.started) tts.stop()
    changed(false)
  }
  async function speak(field,complete) {
    if (current) stop()
    const job=current={started:false}
    changed(true)
    function finish(error) {
      if (current!==job) return
      current=null
      changed(false,error)
      complete?.(error)
    }
    try {
      // Chrome may return an empty list while macOS initializes its voices.
      let voices=await tts.getVoices()
      for (let i=0; !voices.length && i<20 && current===job; i++) {
        await new Promise(resolve=>setTimeout(resolve,100))
        if (current!==job) return
        voices=await tts.getVoices()
      }
      if (current!==job) return
      const voice=systemVoice(voices,field.lang || navigator.language)
      if (!voice) return finish('No local voice available. Check your system speech settings.')
      const parts=utterances(field)
      async function play() {
        if (current!==job) return
        job.started=true
        await tts.speak(parts.shift(),{
          voiceName:voice.voiceName,lang:voice.lang,
          onEvent({type}) {
            if (current!==job) return
            if (type==='error') return finish('This voice could not read the field.')
            if (['interrupted','cancelled'].includes(type)) return stop()
            if (type!=='end') return
            job.started=false
            if (!parts.length) return finish()
            job.timer=setTimeout(()=>play().catch(()=>finish('This voice could not read the field.')),350)
          }
        })
      }
      await play()
    } catch {
      finish('Could not read the field. Check your system speech settings.')
    }
  }
  return {speak,stop,get active(){return !!current}}
}
