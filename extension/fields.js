(() => {
  const types = new Set(['text','search','email','url','tel','number','date','time','month','week','datetime-local','textarea'])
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
      clean(field.title) || clean(field.name) || (field.type==='textarea'?'Text area':'Text field')).slice(0,90)
  }
  function description(field,name) {
    const text=referenced(field,'aria-describedby') || clean(field.getAttribute('aria-description')) ||
      clean(field.title) || clean(field.placeholder)
    return text.toLowerCase()===name.toLowerCase()?'':text.slice(0,500)
  }

  function promptFor(field) {
    const name=label(field)
    const lang=field.closest('[lang]')?.lang || document.documentElement.lang
    return {label:name,description:description(field,name),lang}
  }

  let active, panel, current
  let autoRead=false, focusTimer, focused, announced
  function stopAnnouncement() {
    clearTimeout(focusTimer)
    if (announced) send({kind:'stopFocus',id:announced})
    announced=null
  }
  function announce(field) {
    stopAnnouncement()
    focused=field
    if (!autoRead || !field) return
    // Skip fields passed over quickly while tabbing through a form.
    focusTimer=setTimeout(()=>{
      if (!autoRead || document.hidden || !field.matches(':focus') ||
          !eligible(field) || !visible(field)) return
      announced=token()
      send({kind:'focus',id:announced,field:promptFor(field)})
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
      if (field?.matches('input,textarea')) announce(field)
    }
  })
  function pick(field) {
    if (!eligible(field)) return
    field.focus({preventScroll:true})
    if (!eligible(field)) return
    // The panel announces explicit picks. Suppress the matching focus event.
    stopAnnouncement()
    focused=field
    const id = token()
    const type = field.type
    const range = hasSelection.has(type) ? [field.selectionStart,field.selectionEnd] : null
    active = {id,field,type,range,expected:field.value,openingUntil:performance.now()+500}
    send({kind:'pick',target:{id,type,...promptFor(field),min:field.min,max:field.max}})
  }

  // Preserve the user's selection even after focus moves into the iframe.
  // Only the local isolated script keeps a copy of the original value.
  function edit({id,action,value}) {
    if (!active || active.id!==id) return {error:'Select the field again.'}
    const {field,type,expected,range,undo} = active
    if (!eligible(field) || field.type!==type || !visible(field) || field.value!==expected) {
      return {error:'The field changed. Select it again before inserting.'}
    }
    const restore = action==='undo'
    if (restore && !undo) return {error:'No edit to undo.'}
    let next = restore ? undo.value : value
    let caret
    if (!restore && range) {
      const [start,end] = range
      const gap = start===expected.length && /\S$/.test(expected) && !['url','tel'].includes(type) ? ' ' : ''
      caret = start + gap.length + value.length
      next = expected.slice(0,start) + gap + value + expected.slice(end)
    }
    if (!restore) {
      if (field.maxLength>=0 && next.length>field.maxLength) return {error:'That text is too long for this field.'}
      const probe = field.cloneNode(false)
      probe.value = next
      if (!probe.value || !probe.validity.valid) return {error:'Check the format or allowed range for this field.'}
    }
    const proto = type==='textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto,'value').set.call(field,next)
    const selection = restore ? undo.range : range ? [caret,caret] : null
    if (selection) field.setSelectionRange(...selection)
    active.undo = restore ? null : {value:expected,range}
    active.expected = field.value
    active.range = selection
    for (const event of ['input','change']) field.dispatchEvent(new Event(event,{bubbles:true,composed:true}))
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
    port.onDisconnect.addListener(()=>{
      if (panel!==port) return
      panel=null
      release()
    })
    if (current) port.postMessage({kind:'target',target:current})
  })
  chrome.runtime.onMessage.addListener((m,sender,reply)=>{
    if (sender.id!==chrome.runtime.id) return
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
    if (m.kind==='pick') {
      release()
      current = {...m.target,owner:m.owner}
      if (panel) panel.postMessage({kind:'target',target:current})
      else send({kind:'connectPanel'})
    }
    if (m.kind==='lost' && current?.id===m.id) {
      release()
      panel?.postMessage({kind:'lost',id:m.id})
    }
    if (m.kind==='escape') panel?.postMessage({kind:'escape'})
    reply(true)
  })

  function visible(field) {
    const css = getComputedStyle(field)
    return field.getClientRects().length && css.visibility==='visible' && css.opacity!=='0' &&
      css.pointerEvents!=='none' && css.webkitTextSecurity==='none'
  }
  function place() {
    pending = false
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
      if (box.width>=24 && box.height>=14 && box.bottom>0 && box.top<innerHeight && box.right>0 &&
          box.left<innerWidth && eligible(field) && visible(field)) {
        const size = Math.min(24,Math.max(16,box.height-4))
        const rtl = getComputedStyle(field).direction==='rtl'
        const y = box.top + Math.min(18,box.height/2)
        const tree = field.getRootNode()
        const edge = rtl ? box.left : box.right
        const d = rtl ? -1 : 1
        const outside = edge+d*(size/2+4)
        const neighbor = tree.elementFromPoint(outside,y)
        const room = outside>size/2 && outside+size/2<innerWidth && neighbor && neighbor.contains(field)
        const inset = hasSelection.has(field.type) || field.type==='email' ? 0 : 21
        const x = room ? outside : edge-d*(size/2+3+inset)
        if (tree.elementFromPoint(edge-d*5,y)===field && (room || tree.elementFromPoint(x,y)===field)) {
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
    if (node.matches?.('input,textarea')) add(node)
    for (const field of node.querySelectorAll('input,textarea')) add(field)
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
  document.addEventListener('focusin',e=>{
    const field=e.composedPath()[0]
    if (!e.isTrusted || !field.matches?.('input,textarea')) return
    add(field)
    refresh()
    if (field!==focused) announce(field)
  },true)
  document.addEventListener('focusout',e=>{
    if (e.composedPath()[0]===focused && document.hasFocus()) announce(null)
  },true)
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) announce(null)
  })
  document.addEventListener('selectionchange',()=>{
    const field=active?.field
    if (field && active.range && field.matches(':focus') && field.value===active.expected) {
      active.range=[field.selectionStart,field.selectionEnd]
    }
  })
  document.addEventListener('keydown',e=>{
    if (!e.isTrusted || e.repeat) return
    if (e.key==='Escape') {
      if (panel || active) send({kind:'escape'})
      else stopAnnouncement()
    }
    const field=e.composedPath()[0]
    if (e.altKey && e.code==='KeyV' && field.matches?.('input,textarea') && eligible(field)) {
      e.preventDefault()
      pick(field)
      refresh()
    }
  },true)
  window.addEventListener('pagehide',()=>{
    stopAnnouncement()
    if (active) send({kind:'lost',id:active.id})
    panel?.disconnect()
    panel=null
    release()
    active=null
  })
  refresh()
})()
