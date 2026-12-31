import {ggufFor, ggufPacks, packs, packFor, detector} from './catalog.js'
import {defaultEngine, selection, savedSelection, saveSelection, watchSelection} from './preferences.js'

export function bindSelection(mic,describe,cancel,shared){
  const el=id=>document.getElementById(id)
  const engine=el('engine'), language=el('language')
  const progress=el('progress'), action=el('download'), info=el('transfer')
  const names=new Intl.DisplayNames(['en'],{type:'language'})
  const remote=selection(shared?.initial)
  const saved=remote || savedSelection()
  let preferred=saved?.language || 'en'
  for(const pack of ggufPacks) engine.add(new Option(pack.title,pack.engine))
  engine.value=saved?.engine || defaultEngine
  if(remote) saveSelection(remote)
  else if(saved) shared?.settings?.postMessage(saved)

  function languages(){
    language.replaceChildren()
    const auto=engine.value==='parakeet'
    language.disabled=auto || engine.disabled
    language.title=auto?'English commands. Parakeet detects the spoken language automatically.':''
    if(auto){
      language.add(new Option('English (auto)','en'))
      return
    }
    const codes=ggufFor(engine.value)?.languages ?? packs.flatMap(p=>p.languages)
    for(const code of [...codes].sort((a,b)=>names.of(a).localeCompare(names.of(b)))){
      language.add(new Option(names.of(code),code))
    }
    language.value=codes.includes(preferred)?preferred:'en'
  }

  function prepare(){
    const pack=packFor(language.value,engine.value)
    const size=((pack.size+detector.size)/1e6).toFixed(1)
    if(!mic.idle && mic.downloading) cancel()
    mic.prepare(pack,(ratio,error)=>{
      const ready=ratio===1
      const active=ratio!=null && !ready
      progress.hidden=!active
      progress.value=ratio??0
      action.hidden=ready
      action.textContent=active?'Cancel download':error?'Retry download':'Download model'
      if(active) info.textContent=size+' MB · '+Math.floor(ratio*100)+'%'
      else info.textContent=ready?'':error||'Model unavailable'
      info.classList.toggle('error',!!error)
      if(mic.idle && (ready || ratio===0 || ratio==null)) describe()
    })
  }
  function changed(){
    const pair={engine:engine.value,language:preferred}
    saveSelection(pair)
    shared?.settings?.postMessage(pair)
    prepare()
  }
  engine.onchange=()=>{
    languages()
    changed()
  }
  language.onchange=()=>{
    preferred=language.value
    changed()
  }
  function receive(value){
    const pair=selection(value)
    if(!pair || (engine.value===pair.engine && preferred===pair.language)) return
    engine.value=pair.engine
    preferred=pair.language
    languages()
    saveSelection(pair)
    prepare()
  }
  if(shared?.settings) shared.settings.onmessage=event=>receive(event.data)
  else watchSelection(receive)
  action.onclick=()=>{
    if(!progress.hidden){
      if(!mic.idle) cancel()
      mic.cancel(true)
    }
    else prepare()
  }
  languages()
  prepare()
  return prepare
}
