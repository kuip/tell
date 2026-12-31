(() => {
  const types = new Set(['text','search','email','url','tel','number','date','time','month','week','datetime-local','textarea','select-one','select-multiple','checkbox'])
  const hasSelection = new Set(['text','search','tel','url','textarea'])
  const token = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), n=>n.toString(16).padStart(8,'0')).join('')
  const send = data => chrome.runtime.sendMessage(data).catch(()=>({error:'Reload this page to reconnect Tell.'}))
  function eligible(field) {
    return field.isConnected && types.has(field.type) && !field.readOnly && !field.matches(':disabled')
      && !field.closest('[inert],[hidden],[aria-hidden="true"],[aria-disabled="true"],[aria-readonly="true"]')
      && !/(?:password|one-time-code|cc-)/i.test(field.autocomplete)
      && !/(?:password|passcode|one.?time.?code|\bpwd\b|\botp\b|\bcvv\b|\bcvc\b|card.?number)/i.test(field.name+' '+field.id)
  }
  const clean = text => text?.trim().replace(/\s+/g,' ') || ''
  // A wrapping label can contain other controls or a textarea's initial text.
  // Read only the surrounding instructions, never the controls' contents.
  function instruction(node) {
    if (node.nodeType===Node.TEXT_NODE) return node.data
    if (node.nodeType!==Node.ELEMENT_NODE ||
        node.matches('input,textarea,select,button,script,style,template,[contenteditable],[aria-hidden="true"]')) return ''
    return Array.from(node.childNodes,instruction).join(' ')
  }
  function referenced(field,attribute) {
    const ids=clean(field.getAttribute(attribute))
    if (!ids) return ''
    const root=field.getRootNode()
    return clean(ids.split(' ').map(id=>root.getElementById(id)).filter(Boolean).map(instruction).join(' '))
  }
  function label(field) {
    return (referenced(field,'aria-labelledby') || clean(field.getAttribute('aria-label')) ||
      clean(Array.from(field.labels||[],instruction).join(' ')) || clean(field.placeholder) ||
      clean(field.title) || clean(field.name) || (field.type==='checkbox'?'Checkbox':field.type==='textarea'?'Text area':'Text field')).slice(0,90)
  }
  function description(field,name) {
    const text=referenced(field,'aria-describedby') || clean(field.getAttribute('aria-description')) ||
      clean(field.title) || clean(field.placeholder)
    return text.toLowerCase()===name.toLowerCase()?'':text.slice(0,500)
  }

  // Keep option values and existing selections in the form document. The
  // panel only needs the spoken labels and their positions.
  function selectable(field) {
    return [...field.options].filter(o=>o.value && clean(o.label) &&
      !o.closest(':disabled,[hidden],[aria-hidden="true"],[aria-disabled="true"]'))
      .map(o=>({value:String(o.index),text:clean(o.label)}))
  }
  const calendars = {
    date:['date','today, now or tomorrow','day'], time:['time','now or two thirty PM','second'],
    'datetime-local':['date and time','today, now or tomorrow at two thirty PM','second'],
    month:['month','May 2030','month'], week:['week','week five of 2030','week']
  }
  function spokenValue(value) {
    const [date,time]=value.split('T')
    if (/^\d{4}-W/.test(date)) return date.replace(/^(\d{4})-W(\d+)$/, 'week $2 of $1')
    if (!/^\d{4}-\d{2}(-\d{2})?$/.test(date)) return value
    const day=date.length===10
    const local=new Date((day?date:date+'-01')+'T00:00:00Z')
    if (isNaN(local)) return value
    const name=local.toLocaleDateString('en-US',{month:'long',day:day?'numeric':undefined,year:'numeric',timeZone:'UTC'})
    return time?name+' at '+time:name
  }
  function calendarChoices(field) {
    const [name,example,unit]=calendars[field.type]
    const probe=field.cloneNode(false)
    const step=Number(field.step)
    const values=[]
    // Let the browser handle month lengths, week boundaries and step bases.
    if (field.min && field.max && field.step!=='any') {
      probe.value=field.min
      while (probe.value && probe.validity.valid && values.length<=12) {
        values.push(spokenValue(probe.value))
        const before=probe.value
        probe.stepUp()
        if (probe.value===before) break
      }
      if (values.length && values.length<=12 && !(field.type==='time' && field.max<field.min)) return values.join(', ')
    }
    let range=(field.min?' from '+spokenValue(field.min):'')+(field.max?' up to '+spokenValue(field.max):'')
    if (step>0 && step!== (unit==='second'?60:1)) {
      const minutes=unit==='second' && step%60===0
      const count=minutes?step/60:step
      range+=' in steps of '+count+' '+(minutes?'minute':unit)+(count===1?'':'s')
    }
    const suggestions=[]
    for (const option of field.list?.options || []) {
      probe.value=option.value
      if (probe.value && probe.validity.valid && !option.disabled && !option.hidden) suggestions.push(spokenValue(probe.value))
    }
    return 'any '+name+range+(suggestions.length?'. Suggestions include '+suggestions.join(', '):range?'':', for example '+example)
  }
  function choices(field) {
    if (field.type==='checkbox') return {choices:field.required?'yes (required)':'yes or no'}
    if (field instanceof HTMLSelectElement) {
      const options=selectable(field)
      return {options,choices:options.map(o=>o.text).join(', ') || 'no available options'}
    }
    if (calendars[field.type]) return {choices:calendarChoices(field)}
    return {}
  }

  function promptFor(field) {
    const name=label(field)
    const lang=field.closest('[lang]')?.lang || document.documentElement.lang
    return {label:name,description:description(field,name),lang,...choices(field)}
  }
  function spokenAnswer(field) {
    if (field.type==='checkbox') return field.indeterminate?'mixed':field.checked?'checked':'unchecked'
    if (field instanceof HTMLSelectElement) {
      return [...field.selectedOptions].filter(o=>o.value).map(o=>clean(o.label)).join(', ')
    }
    return calendars[field.type] ? spokenValue(field.value) : clean(field.value)
  }

  let active, panel, current
  let autoRead=false, focusTimer, focused, announced
  function stopAnnouncement() {
    clearTimeout(focusTimer)
    if (announced) send({kind:'stopFocus',id:announced})
    announced=null
  }
  function announce(field,follow=false) {
    stopAnnouncement()
    focused=field
    if (!field || (!autoRead && (!follow || (window===top && !panel)))) return
    // Skip fields passed over quickly while tabbing through a form.
    focusTimer=setTimeout(()=>{
      if ((!autoRead && !follow) || document.hidden || !field.matches(':focus') ||
          !eligible(field) || !visible(field)) return
      announced=token()
      send({kind:'focus',id:announced,field:promptFor(field),follow,autoRead})
    },75)
  }
  chrome.storage.local.onChanged.addListener(changes=>{
    if (!changes.autoRead) return
    autoRead=changes.autoRead.newValue===true
    if (!autoRead) stopAnnouncement()
  })
  chrome.storage.local.get('autoRead').then(settings=>{
    autoRead=settings.autoRead===true
    if (autoRead && document.hasFocus()) {
      let field=document.activeElement
      while (field?.shadowRoot?.activeElement) field=field.shadowRoot.activeElement
      if (field?.matches('input,textarea,select')) announce(field)
    }
  })
  function pick(field,{follow=false,previous=null,undone=false,navigated=false}={}) {
    if (!eligible(field)) return
    const move=previous || undone || navigated
    field.focus({preventScroll:!move})
    if (!eligible(field) || (move && field.getRootNode().activeElement!==field)) return
    // The panel announces explicit picks. Suppress the matching focus event.
    stopAnnouncement()
    focused=field
    const id = token()
    const type = field.type
    const range = hasSelection.has(type) ? [field.selectionStart,field.selectionEnd] : null
    const prompt=promptFor(field)
    active = {id,field,type,range,expected:stateOf(field),options:prompt.options,previous,
      replace:navigated==='back',openingUntil:performance.now()+500}
    send({kind:follow?'follow':'pick',target:{id,type,...prompt,min:field.min,max:field.max,advanced:!!previous,undone,navigated}})
    refresh()
    return true
  }
  const order=f=>f.tabIndex>0 ? f.tabIndex : Number.MAX_SAFE_INTEGER
  function adjacentField(field,step) {
    // Re-read the live form after its change handlers have shown or hidden fields.
    const fields=field.form ? field.form.elements : field.getRootNode().querySelectorAll('input,textarea,select')
    const list=[...fields].filter(f=>f===field || (f.form===field.form && f.tabIndex>=0 &&
      f.matches('input,textarea,select') && eligible(f) && visible(f)))
    list.sort((a,b)=>order(a)-order(b))
    const index=list.indexOf(field)
    return index<0 ? null : list[index+step]
  }
  function stateOf(field) {
    if (field.type==='checkbox') return {checked:field.checked,indeterminate:field.indeterminate}
    return field instanceof HTMLSelectElement ? [...field.selectedOptions] : field.value
  }
  function unchanged(field,expected) {
    const state=stateOf(field)
    if (field.type==='checkbox') return state.checked===expected.checked && state.indeterminate===expected.indeterminate
    return Array.isArray(state) ? state.length===expected.length && state.every((o,i)=>o===expected[i]) : state===expected
  }
  function setState(field,state) {
    if (field.type==='checkbox') {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'checked').set.call(field,state.checked)
      field.indeterminate=state.indeterminate
    } else if (field instanceof HTMLSelectElement) {
      field.selectedIndex=-1
      for (const option of state) option.selected=true
    } else {
      const proto=field.type==='textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto,'value').set.call(field,state)
    }
  }
  function notifyEdit(field) {
    for (const event of ['input','change']) field.dispatchEvent(new Event(event,{bubbles:true,composed:true}))
  }

  // Preserve the user's selection even after focus moves into the iframe.
  // Only the local isolated script keeps a copy of the original value.
  function edit({id,action,value,advance}) {
    if (!active || active.id!==id) return {error:'Select the field again.'}
    if (action==='skip' || action==='back') {
      const {field,type}=active
      if (document.hidden || !eligible(field) || field.type!==type || !visible(field)) return {error:'Select the field again.'}
      const next=adjacentField(field,action==='skip'?1:-1)
      if (!next) {
        if (action==='skip') return {boundary:'Already at the last field.'}
        active.replace=true
        return {boundary:'Already at the first field.',currentValue:spokenAnswer(field)}
      }
      // Carry only the last real edit across navigation. Moving creates no undo entry.
      const previous=active.previous || (active.undo ? active : null)
      return pick(next,{follow:true,navigated:action,previous}) ? {moved:true} : {error:'Could not focus that field.'}
    }
    const restore = action==='undo'
    const entry=restore && active.previous ? active.previous : active
    const {field,type,expected,range,undo} = entry
    if (!eligible(field) || field.type!==type || !visible(field) || !unchanged(field,expected)) {
      return {error:'The field changed. Select it again before inserting.'}
    }
    // Return a spoken value only to the panel that requested Back. Ordinary
    // focus messages and the cross-frame relay never carry field contents.
    if (action==='readValue') {
      if (!entry.replace || document.hidden) return {error:'Select the field again.'}
      return {currentValue:spokenAnswer(field)}
    }
    if (restore && !undo) return {error:'No edit to undo.'}
    let next = restore ? undo.value : value
    let caret
    if (!restore && range) {
      const [start,end] = entry.replace ? [0,expected.length] : range
      const gap = start===expected.length && /\S$/.test(expected) && !['url','tel'].includes(type) ? ' ' : ''
      caret = start + gap.length + value.length
      next = expected.slice(0,start) + gap + value + expected.slice(end)
    }
    if (type==='checkbox') {
      if (!restore && (typeof value!=='boolean' || (field.required && !value))) return {retry:choices(field)}
      setState(field,restore ? next : {checked:next,indeterminate:false})
    } else if (field instanceof HTMLSelectElement) {
      if (restore) {
        if (next.some(o=>!field.contains(o))) return {error:'The options changed. Select the field again.'}
        setState(field,next)
      } else {
        const fresh=choices(field)
        const pick=fresh.options.find(o=>o.value===value)
        const original=entry.options.find(o=>o.value===value)
        entry.options=fresh.options
        if (!pick || pick.text!==original?.text) return {retry:fresh}
        const option=field.options[value]
        if (field.multiple && !entry.replace) option.selected=true
        else Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'selectedIndex').set.call(field,option.index)
      }
    } else {
      if (!restore) {
        if (field.maxLength>=0 && next.length>field.maxLength) return {invalid:true,error:'That text is too long for this field.'}
        if (field.minLength>0 && next.length<field.minLength) return {invalid:true,error:'Use at least '+field.minLength+' characters.'}
        const probe = field.cloneNode(false)
        probe.value = next ?? ''
        if (!probe.value || !probe.validity.valid) {
          if (calendars[type]) return {retry:choices(field)}
          return {invalid:true,error:probe.validationMessage || 'Check the format or allowed range for this field.'}
        }
      }
      setState(field,next)
    }
    const selection = restore ? undo.range : range ? [caret,caret] : null
    if (selection) field.setSelectionRange(...selection)
    const applied=stateOf(field)
    notifyEdit(field)
    // A site can reject a replacement in its own change handler. Keep
    // the original available for Skip without overwriting intervening edits.
    if (!restore && entry.replace && !field.validity.valid && eligible(field) &&
        field.type===type && unchanged(field,applied) &&
        (!Array.isArray(expected) || expected.every(o=>field.contains(o)))) {
      const error=field.validationMessage || 'Try another answer.'
      setState(field,expected)
      if (range) field.setSelectionRange(...range)
      notifyEdit(field)
      return {invalid:true,error}
    }
    entry.undo = restore ? null : {value:expected,range}
    entry.expected = applied
    entry.range = selection
    entry.previous = null
    if (restore && entry!==active) pick(field,{follow:true,undone:true})
    if (advance && !restore && active===entry && !document.hidden && eligible(field)) {
      if (field.type!==type || !unchanged(field,entry.expected)) return {error:'The field changed. Select it again.'}
      if (!field.validity.valid) {
        if (range) {
          entry.range=[range[0],caret]
          field.setSelectionRange(...entry.range)
        }
        return {invalid:true,error:field.validationMessage || 'Try another answer.'}
      }
      const following=adjacentField(field,1)
      if (following) pick(following,{follow:true,previous:entry})
    }
    entry.replace=false
    return {ok:true,undo:!restore}
  }

  const host = document.createElement('div')
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;display:block!important;'
  const root = host.attachShadow({mode:'closed'})
  const style = document.createElement('style')
  style.textContent = `
    button {pointer-events:auto;position:fixed;display:grid;place-items:center;cursor:pointer;
      box-sizing:border-box;padding:0;border:1px solid #dcd7ff;border-radius:50%;
      color:#5636d9;background:#f5f3ff;box-shadow:0 1px 3px #34278020}
    @media (prefers-color-scheme:dark) {
      button {border-color:#7969b9;color:#c9bfff;background:#322c57;box-shadow:0 1px 3px #080a1740}
    }
    button:hover,button:focus-visible,button[aria-expanded=true] {background:#5737e5;color:white;border-color:#5737e5}
    button:focus-visible {outline:2px solid #9783fb;outline-offset:2px}
    button[hidden] {display:none}
    svg {width:66%;height:66%}
    .measure button {pointer-events:none}
  `
  const buttons = document.createElement('div')
  root.append(style,buttons)
  // A microphone lives outside the site's search popup. Keep its press
  // and release together even when docking moves the popup under the mouse.
  for (const type of ['pointerdown','pointerup','mousedown','mouseup','click']) {
    buttons.addEventListener(type,e=>e.stopPropagation())
  }
  const controls = new Map()
  // Reuse the live field scan for forms that render after navigation.
  let firstTimer
  function cancelFirst() {
    clearTimeout(firstTimer)
    firstTimer=undefined
  }
  function focusFirst() {
    if (document.hidden || !panel) return cancelFirst()
    const fields=[...controls.keys()].filter(f=>f.tabIndex>=0 && eligible(f) && visible(f))
    fields.sort((a,b)=>order(a)-order(b) ||
      (a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_PRECEDING ? 1 : -1))
    for (const field of fields) {
      if (pick(field,{follow:true,navigated:'first'})) return cancelFirst()
    }
  }
  function release() {
    if (current) send({kind:'release',owner:current.owner,id:current.id})
    current = null
  }
  // Only the private extension iframe can connect. No messages or transcripts
  // pass through the site's window or any page-controlled DOM node.
  const panelUrl = chrome.runtime.getURL('panel.html')
  if (window===top) chrome.runtime.onConnect.addListener(port=>{
    if (port.name!=='tell' || port.sender?.url!==panelUrl) return
    panel=port
    port.onMessage.addListener(message=>{
      if (panel!==port) return
      cancelFirst()
      if (message.kind!=='first' || document.hidden) return
      firstTimer=setTimeout(()=>{
        cancelFirst()
        port.postMessage({kind:'noFields'})
      },10000)
      refresh()
    })
    port.onDisconnect.addListener(()=>{
      if (panel!==port) return
      cancelFirst()
      panel=null
      release()
    })
    if (current) port.postMessage({kind:'target',target:current})
    else if (focused && focused.matches(':focus') && eligible(focused)) announce(focused,true)
  })
  chrome.runtime.onMessage.addListener((m,sender,reply)=>{
    if (sender.id!==chrome.runtime.id) return
    if (m.kind==='adopt' && sender.url===panelUrl) {
      if (m.id===announced && focused?.matches(':focus') && !document.hidden && visible(focused)) {
        pick(focused,{follow:true})
        refresh()
      }
      return reply(true)
    }
    if (m.kind==='edit' && sender.url===panelUrl) return reply(edit(m))
    if (m.kind==='release') {
      if (active?.id===m.id) active=null
      refresh()
      return reply(true)
    }
    if (window!==top) return
    if (m.kind==='focus' || m.kind==='stopFocus') {
      panel?.postMessage(m)
      return reply(!!panel)
    }
    if (m.kind==='follow' && !panel) {
      send({kind:'release',owner:m.owner,id:m.target.id})
      return reply(false)
    }
    if (m.kind==='pick' || m.kind==='follow') {
      release()
      current = {...m.target,owner:m.owner}
      if (panel) panel.postMessage({kind:'target',target:current})
      else send({kind:'connectPanel'})
    }
    if (m.kind==='lost' && current?.id===m.id) {
      release()
      panel?.postMessage({kind:'lost',id:m.id})
    }
    if (m.kind==='escape' || m.kind==='suspend') panel?.postMessage(m)
    reply(true)
  })

  function visible(field) {
    const css = getComputedStyle(field)
    return field.getClientRects().length && css.visibility==='visible' && css.opacity!=='0' &&
      css.pointerEvents!=='none' && css.webkitTextSecurity==='none'
  }
  function place() {
    pending = false
    if (firstTimer) focusFirst()
    buttons.className='measure'
    const positions=[]
    for (const [field,b] of controls) {
      if (!field.isConnected) {
        resize.unobserve(field)
        b.remove()
        controls.delete(field)
        continue
      }
      const box = field.getBoundingClientRect()
      let pos
      const checkbox=field.type==='checkbox'
      if ((checkbox ? box.width>=8 && box.height>=8 : box.width>=24 && box.height>=14) && box.bottom>0 && box.top<innerHeight && box.right>0 &&
          box.left<innerWidth && eligible(field) && visible(field)) {
        const size = Math.min(24,Math.max(16,box.height-4))
        const rtl = getComputedStyle(field).direction==='rtl'
        const y = box.top + Math.min(18,box.height/2)
        const tree = field.getRootNode()
        // Keep the small checkbox and its following label clickable.
        const left = checkbox ? !rtl : rtl
        const edge = left ? box.left : box.right
        const d = left ? -1 : 1
        const outside = edge+d*(size/2+4)
        const neighbor = tree.elementFromPoint(outside,y)
        const room = outside>=size/2 && outside+size/2<=innerWidth && neighbor && neighbor.contains(field)
        const inset = hasSelection.has(field.type) || field.type==='email' ? 0 : 21
        const x = room ? outside : edge-d*(size/2+3+inset)
        if (tree.elementFromPoint(edge-d*5,y)===field && (room || (!checkbox && tree.elementFromPoint(x,y)===field))) {
          pos = 'width:'+size+'px;height:'+size+'px;left:'+(x-size/2)+'px;top:'+(y-size/2)+'px'
        }
      }
      positions.push([field,b,pos,pos && label(field)])
    }
    buttons.className=''
    for (const [field,b,pos,name] of positions) {
      b.hidden = !pos
      if (pos) {
        b.style.cssText=pos
        b.title='Dictate into '+name+' (Alt+V)'
        b.setAttribute('aria-label',b.title)
        b.setAttribute('aria-expanded',String(active?.field===field))
      }
    }
    if (active) {
      const {field,type,id,openingUntil} = active
      const valid = eligible(field) && field.type===type
      if (valid && visible(field)) return
      // Docking animates the viewport width. Allow a temporarily hidden
      // control to reappear, but never follow a replacement DOM node.
      if (valid && performance.now()<openingUntil) {
        if (!active.recheck) active.recheck=setTimeout(refresh,Math.ceil(openingUntil-performance.now()))
        return
      }
      active=null
      send({kind:'lost',id})
    }
  }
  let pending=false
  function refresh() {
    if (!pending) requestAnimationFrame(place)
    pending=true
  }
  const resize = new ResizeObserver(refresh)
  function add(field) {
    if (controls.has(field)) return
    const b = document.createElement('button')
    b.type='button'
    b.tabIndex=-1 // Keep Tab in the form. Alt+V opens Tell from the field.
    b.hidden=true
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg')
    svg.setAttribute('viewBox','0 0 24 24')
    const path=document.createElementNS(svg.namespaceURI,'path')
    path.setAttribute('d','M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 10v1a7 7 0 0 0 14 0v-1M12 18v4M9 22h6')
    path.setAttribute('fill','none')
    path.setAttribute('stroke','currentColor')
    path.setAttribute('stroke-width','2')
    path.setAttribute('stroke-linecap','round')
    svg.append(path)
    b.append(svg)
    b.onpointerdown=e=>{
      if (e.isTrusted && e.button===0) b.setPointerCapture(e.pointerId)
    }
    // Open on press so the button doesn't take the caret and Chrome can
    // finish the pointer interaction in the form after docking the panel.
    b.onmousedown=e=>{
      if (!e.isTrusted || e.button!==0) return
      e.preventDefault()
      pick(field)
      refresh()
    }
    b.onclick=e=>{
      // Keyboard and assistive activation have no preceding mouse press.
      if (e.isTrusted && e.detail===0) {pick(field);refresh()}
    }
    buttons.append(b)
    controls.set(field,b)
    resize.observe(field)
  }
  function scan(node) {
    if (node===host || !node.querySelectorAll) return
    if (node.matches?.('input,textarea,select')) add(node)
    for (const field of node.querySelectorAll('input,textarea,select')) add(field)
    if (node.shadowRoot) watch(node.shadowRoot)
    for (const el of node.querySelectorAll('*')) if (el.shadowRoot) watch(el.shadowRoot)
  }
  const seen = new WeakSet()
  function watch(tree) {
    if (seen.has(tree)) return
    seen.add(tree)
    const changes = new MutationObserver(records=>{
      for (const record of records) for (const node of record.addedNodes) scan(node)
      refresh()
    })
    changes.observe(tree,{subtree:true,childList:true,attributes:true,attributeFilter:[
      'type','style','class','disabled','readonly','hidden','inert','autocomplete','aria-hidden','aria-disabled','aria-readonly'
    ]})
    tree.addEventListener('scroll',refresh,true)
    scan(tree)
  }
  document.documentElement.append(host)
  watch(document)
  resize.observe(document.documentElement)
  window.addEventListener('resize',refresh)
  // A script calling focus() must never be enough to start recording.
  let tabbing=false, pressed
  document.addEventListener('pointerdown',e=>{
    if (!e.isTrusted || e.button!==0) return
    cancelFirst()
    const field=e.composedPath()[0]
    // Opening the native menu can delay click until an option is picked.
    if (field instanceof HTMLSelectElement) {
      pressed=field
      if (field.matches(':focus')) announce(field,true)
      setTimeout(()=>{pressed=null},0)
    }
  },true)
  document.addEventListener('click',e=>{
    const field=e.composedPath()[0]
    if (e.isTrusted && field.matches?.('input:focus,textarea:focus') && eligible(field)) announce(field,true)
  },true)
  document.addEventListener('focusin',e=>{
    const field=e.composedPath()[0]
    if (!e.isTrusted || !field.matches?.('input,textarea,select')) return
    add(field)
    refresh()
    if (field!==focused) announce(field,tabbing || pressed===field)
    if (!eligible(field)) send({kind:'suspend'})
  },true)
  document.addEventListener('focusout',e=>{
    if (e.composedPath()[0]===focused && document.hasFocus()) announce(null)
  },true)
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) {cancelFirst();announce(null)}
  })
  document.addEventListener('selectionchange',()=>{
    const field=active?.field
    if (field && active.range && field.matches(':focus') && field.value===active.expected) {
      active.range=[field.selectionStart,field.selectionEnd]
    }
  })
  document.addEventListener('keydown',e=>{
    if (!e.isTrusted || e.repeat) return
    cancelFirst()
    if (e.key==='Tab') {
      tabbing=true
      setTimeout(()=>{tabbing=false},0)
    }
    if (e.key==='Escape') {
      if (panel || active) send({kind:'escape'})
      else stopAnnouncement()
    }
    const field=e.composedPath()[0]
    if (e.altKey && e.code==='KeyV' && field.matches?.('input,textarea,select') && eligible(field)) {
      e.preventDefault()
      pick(field)
      refresh()
    }
  },true)
  window.addEventListener('pagehide',()=>{
    cancelFirst()
    stopAnnouncement()
    if (active) send({kind:'lost',id:active.id})
    panel?.disconnect()
    panel=null
    release()
    active=null
  })
  refresh()
})()
