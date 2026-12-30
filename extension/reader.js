// Use only named, local voices supplied by the platform. Don't fall back to
// Chrome's automatic choice, which can include network speech providers.
export function systemVoice(voices,language) {
  const local=voices.filter(v=>v.voiceName && v.remote===false && !v.extensionId)
  const lang=language.toLowerCase().replaceAll('_','-')
  const base=lang.split('-')[0]
  return local.find(v=>v.lang?.toLowerCase()===lang) ||
    local.find(v=>v.lang?.toLowerCase().split('-')[0]===base) || local[0]
}

export function fieldReader(tts,changed) {
  let current
  function stop() {
    const previous=current
    current=null
    if (previous?.started) tts.stop()
    changed(false)
  }
  async function speak(field) {
    if (current) stop()
    const job=current={started:false}
    changed(true)
    function finish(error) {
      if (current!==job) return
      current=null
      changed(false,error)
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
      const name=field.label
      const text=field.description ? name+(/[.!?]$/.test(name)?' ':'. ')+field.description : name
      job.started=true
      await tts.speak(text.replace(/[<>]/g,' '),{
        voiceName:voice.voiceName,lang:voice.lang,
        onEvent({type}) {
          if (type==='error') finish('This voice could not read the field.')
          if (['end','interrupted','cancelled'].includes(type)) finish()
        }
      })
    } catch {
      finish('Could not read the field. Check your system speech settings.')
    }
  }
  return {speak,stop,get active(){return !!current}}
}
