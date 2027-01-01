(() => {
  // The parent handles the Docs input frame alongside its visible editor.
  if (tellEditors.inDocsFrame) return
  const {autoChat,draftText}=tellChat
  const {selector:fieldSelector}=tellEditors
  const types = new Set(['text','search','email','url','tel','number','date','time','month','week','datetime-local','textarea','select-one','select-multiple','checkbox'])
  const hasSelection = new Set(['text','search','tel','url','textarea'])
  const token = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), n=>n.toString(16).padStart(8,'0')).join('')
  async function send(data) {
    // Chrome can retire the old scripts while updating an unpacked extension.
    try {return await chrome.runtime.sendMessage(data)}
    catch {return {error:'Reload this page to reconnect Tell.'}}
  }
  function eligible(field) {
    const editor=tellEditors.kind(field)
    const surface=editor==='docs' ? tellEditors.surface(field) : field
    return field.isConnected && (types.has(field.type) || !!editor) && !field.readOnly && !field.matches(':disabled')
      && (editor!=='docs' || (surface && !!tellEditors.docsInput(field)))
      && !surface.closest('[inert],[hidden],[aria-hidden="true"],[aria-disabled="true"],[aria-readonly="true"]')
      && !/(?:password|one-time-code|cc-)/i.test(field.getAttribute('autocomplete'))
      && !/(?:password|passcode|one.?time.?code|\bpwd\b|\botp\b|\bcvv\b|\bcvc\b|card.?number)/i.test(
        field.getAttribute('name')+' '+field.id+(editor?' '+field.getAttribute('aria-label'):''))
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
    const editor=tellEditors.kind(field)
    if (editor==='docs') return 'Google Docs'
    return (referenced(field,'aria-labelledby') || clean(field.getAttribute('aria-label')) ||
      clean(Array.from(field.labels||[],instruction).join(' ')) || clean(field.placeholder) ||
      clean(field.getAttribute('aria-placeholder')) ||
      (editor==='code' && (location.hostname==='hackmd.io'?'HackMD':'Code editor')) ||
      clean(field.title) || clean(field.name) || (editor?'Text editor':field.type==='checkbox'?'Checkbox':field.type==='textarea'?'Text area':'Text field')).slice(0,90)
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
    // All multiline editors have the same speech controls. Only insertion
    // depends on who owns the selection.
    const type=tellEditors.kind(field) ? 'textarea' : field.type
    return {type,label:name,description:description(field,name),lang,...choices(field)}
  }
  function spokenAnswer(field) {
    if (field.type==='checkbox') return field.indeterminate?'mixed':field.checked?'checked':'unchecked'
    if (field instanceof HTMLSelectElement) {
      return [...field.selectedOptions].filter(o=>o.value).map(o=>clean(o.label)).join(', ')
    }
    return calendars[field.type] ? spokenValue(field.value) : clean(field.value)
  }

  let active, panel, current, chat
  let autoRead=false, focusTimer, focused, announced
  // For a focused editor inside an iframe, Chrome reports the frame as
  // activeElement but only the input in its document matches :focus.
  function hasFocus(field) {
    return field && field.getRootNode().activeElement===field
  }
  function stopAnnouncement() {
    clearTimeout(focusTimer)
    if (announced) send({kind:'stopFocus',id:announced})
    announced=null
  }
  function announce(field,follow=false) {
    stopAnnouncement()
    focused=field
    if (!field || (!autoRead && (!follow || (window===top && !panel)))) return
    // A layout shift can redirect the click after a press focused the
    // field. Allow that press to request speech, never microphone access.
    const readWhenClosed=autoRead && !panel && (follow || pressed===field)
    // Skip fields passed over quickly while tabbing through a form.
    focusTimer=setTimeout(()=>{
      if ((!autoRead && !follow) || document.hidden || !hasFocus(field) ||
          !eligible(field) || !visible(field)) return
      announced=token()
      const selected=active?.field===field ? active.id : undefined
      send({kind:'focus',id:announced,field:promptFor(field),follow,readWhenClosed,selected})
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
      if (field?.matches(fieldSelector)) announce(field)
    }
  })
  function pick(field,{follow=false,previous=null,undone=false,navigated=false,replace=false}={}) {
    if (!eligible(field)) return
    if (chat && !isComposer(field)) return
    const move=previous || undone || navigated
    // Refocusing a frame discards its nested editor's selection.
    if (!hasFocus(field)) field.focus({preventScroll:!move})
    if (!eligible(field) || ((move || chat) && !hasFocus(field))) return
    // The panel announces explicit picks. Suppress the matching focus event.
    stopAnnouncement()
    focused=field
    const id = token()
    const type = field.type
    const editor=tellEditors.capture(field)
    const range = !editor && hasSelection.has(type) ? [field.selectionStart,field.selectionEnd] : null
    const prompt=promptFor(field)
    active = {id,field,type,editor,range,expected:editor?undefined:stateOf(field),options:prompt.options,previous,
      replace:replace && !editor,openingUntil:performance.now()+500}
    if (chat) {
      watchChat()
      if (editor) active.draft=draftText(field)
      if (prompt.label==='Text editor' || prompt.label==='Text area') prompt.label='Chat message'
    }
    send({kind:follow?'follow':'pick',target:{id,editor:editor?.mode,chat:!!chat,
      ...prompt,min:field.min,max:field.max,advanced:!!previous,undone,navigated}})
    refresh()
    return true
  }
  const order=f=>f.tabIndex>0 ? f.tabIndex : Number.MAX_SAFE_INTEGER
  const tabbable=f=>f.tabIndex>=0 || (!f.hasAttribute('tabindex') && f.isContentEditable)
  const formOf=f=>'form' in f ? f.form : f.closest('form')
  function adjacentField(field,step) {
    // Re-read the live form after its change handlers have shown or hidden fields.
    // Editable divs don't appear in form.elements.
    const form=formOf(field)
    const fields=field.getRootNode().querySelectorAll(fieldSelector)
    const list=[...fields].filter(f=>f===field || (formOf(f)===form && tabbable(f) && eligible(f) && visible(f)))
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

  function isComposer(field) {
    return tellChat.composer([field])===field
  }
  function chatSession(enabled) {
    chat?.stop?.()
    chat=null
    if (!enabled || !panel || document.hidden) return
    // A chat app can mount the composer after the rest of the page.
    chat={findComposer:true}
    if (current?.chat && current.id===active?.id) watchChat()
    else if (autoChat) watchChat(true)
    refresh()
  }
  function watchChat(findComposer=false) {
    // Chat sites may replace the composer while streaming a reply. Keep the
    // observer independent of that editor's lifetime on a known chat site.
    chat.findComposer=findComposer
    chat.stop ??= tellChat.watch(reply=>{
      if (panel && !document.hidden) panel.postMessage({kind:'reply',...reply})
    },()=>active)
  }
  function resetDraft(entry) {
    const {field}=entry
    if (entry.editor) {
      entry.editor=tellEditors.capture(field)
      entry.draft=draftText(field)
    }
    else {
      entry.expected=field.value
      entry.range=[field.selectionStart,field.selectionEnd]
    }
    entry.undo=entry.stop=null
    entry.sent=entry.manual=false
  }
  function chatEdit(entry,action) {
    const {field,type}=entry
    if (!chat || document.hidden || field.type!==type || !eligible(field) || !visible(field) ||
        !hasFocus(field) || !isComposer(field)) return {error:'Select the message box again.'}
    // The site can clear the same composer asynchronously after sending.
    const empty=!draftText(field)
    if (empty && (entry.sent || entry.manual || (action==='apply' && entry.editor))) resetDraft(entry)
    if (entry.sent) return {error:'Wait for the message box to clear.'}
    const {editor}=entry
    // ProseMirror may normalize placeholder and paragraph markup after
    // the input event. Only accept that if the visible draft is identical.
    if (editor && field.innerHTML!==editor.expected && entry.draft===draftText(field)) {
      editor.expected=field.innerHTML
    }
    if (action!=='send') return
    if (editor ? field.innerHTML!==editor.expected : !unchanged(field,entry.expected)) {
      return {error:'The message changed. Select it again before sending.'}
    }
    const result=tellChat.send(field)
    if (result.ok) {
      entry.sent=true
      entry.undo=null
      refresh()
    }
    return result
  }
  // Native typing is also a draft the user can choose to send. Page scripts
  // replacing a draft do not have this permission.
  document.addEventListener('input',e=>{
    if (chat && e.isTrusted && active?.field===e.composedPath()[0] && !active.inserting && isComposer(active.field)) resetDraft(active)
  },true)

  // Preserve the user's selection even after focus moves into the iframe.
  // Only the local isolated script keeps a copy of the original value.
  async function edit({id,action,value,advance,dictated,mode}) {
    if (!active || active.id!==id) return {error:'Select the field again.'}
    if (action==='isFocused') {
      const {field}=active
      return {focused:hasFocus(field) && eligible(field) && visible(field)}
    }
    if (mode==='chat' || action==='send') {
      const result=chatEdit(active,action)
      if (result) return result
    }
    if (mode==='dictation' && action==='apply' && (document.hidden || !hasFocus(active.field))) {
      return {error:'Place the cursor in the editor again.'}
    }
    if (action==='skip' || action==='back') {
      const {field,type}=active
      if (document.hidden || !eligible(field) || field.type!==type || !visible(field)) return {error:'Select the field again.'}
      const next=adjacentField(field,action==='skip'?1:-1)
      if (!next) {
        if (action==='skip') return {boundary:'Already at the last field.'}
        if (active.editor) return {boundary:'Already at the first field.'}
        active.replace=true
        return {boundary:'Already at the first field.',currentValue:spokenAnswer(field)}
      }
      // Carry only the last real edit across navigation. Moving creates no undo entry.
      const previous=active.previous || (active.undo ? active : null)
      const replace=action==='back'
      return pick(next,{follow:true,navigated:action,previous,replace}) ? {moved:true} : {error:'Could not focus that field.'}
    }
    const restore = action==='undo'
    const entry=restore && active.previous ? active.previous : active
    if (entry.editor) {
      const allowed=()=>entry===active && eligible(entry.field) && visible(entry.field)
      if (action!=='apply' || !allowed()) return {error:'Select the editor again.'}
      let result
      entry.inserting=true
      try {
        result=await tellEditors.insert(entry.field,entry.editor,value,dictated,allowed,mode==='chat' && tellChat)
      } finally {
        entry.inserting=false
      }
      if (result.ok && mode==='chat') entry.draft=draftText(entry.field)
      if (result.ok && advance && allowed()) {
        const following=adjacentField(entry.field,1)
        if (following) pick(following,{follow:true,navigated:'skip'})
      }
      return result
    }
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
    // Dictation can be turned on after using Back in form mode.
    const writingText=mode==='chat' || (mode==='dictation' && type==='textarea')
    if (writingText) entry.replace=false
    let next = restore ? undo.value : value
    let caret
    if (!restore && range) {
      // A selectionchange can still be queued when the user presses Insert.
      if (type==='textarea' && hasFocus(field)) {
        range[0]=field.selectionStart
        range[1]=field.selectionEnd
      }
      const [start,end] = entry.replace ? [0,expected.length] : range
      const replaceStop=writingText && dictated && start===end && entry.stop===start &&
        expected[start-1]==='.' && tellEditors.replacesStop(value)
      const left=expected.slice(0,replaceStop ? start-1 : start), right=expected.slice(end)
      if (dictated && start===end) value=tellEditors.spaced(value,left,right)
      else if (start===expected.length && /\S$/.test(expected) && !/^\s/.test(value) &&
          !['url','tel','textarea'].includes(type)) value=' '+value
      caret = left.length + value.length
      next = left + value + right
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
        if (!writingText && field.minLength>0 && next.length<field.minLength) return {invalid:true,error:'Use at least '+field.minLength+' characters.'}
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
    entry.stop=!restore && writingText && dictated && /\S\.$/.test(value) ? caret : null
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
    button,span {position:fixed;pointer-events:none;user-select:none;box-sizing:border-box;
      min-width:19px;padding:0 1px;text-align:center;font:700 11px/16px system-ui,sans-serif;font-variant-numeric:tabular-nums;
      color:#fff;border:1px solid #fff;border-radius:6px;box-shadow:0 1px 3px #11182740}
    button {pointer-events:auto;cursor:pointer;background:#5839d9}
    button:hover,button:focus-visible,button[aria-pressed=true] {background:#39209d;outline:2px solid #ad9bff}
    button[hidden] {display:none}
    .measure button {pointer-events:none}
    .link {background:#007568}
    .button {background:#a24b04}
  `
  const buttons = document.createElement('div')
  root.append(style,buttons)
  // A field number lives outside the site's search popup. Keep its press
  // and release together even when docking moves the popup under the mouse.
  for (const type of ['pointerdown','pointerup','mousedown','mouseup','click']) {
    buttons.addEventListener(type,e=>e.stopPropagation())
  }
  const controls = new Map()
  // Number the same live elements that voice commands use. All badges live
  // in Tell's closed shadow tree and leave the page's own hit targets intact.
  const buttonSelector='button,input:is([type=button],[type=reset],[type=submit],[type=image]),[role=button]'
  const actionSelector=buttonSelector+',a[href],[role=link]'
  const actionRoots=new Set()
  let actions
  function pageActions() {
    if (actions) return actions
    actions=[]
    for (const tree of actionRoots) {
      if (!tree.isConnected) actionRoots.delete(tree)
      else actions.push(...tree.querySelectorAll(actionSelector))
    }
    return actions
  }
  const badges=new Map()
  const byPosition=(a,b)=>{
    const position=a.compareDocumentPosition(b)
    return position & Node.DOCUMENT_POSITION_DISCONNECTED ? 0 :
      position & Node.DOCUMENT_POSITION_PRECEDING ? 1 : -1
  }
  const byTab=(a,b)=>order(a)-order(b) || byPosition(a,b)
  function fieldsInOrder() {
    return [...controls.keys()].filter(f=>(tabbable(f) || f.type==='textarea' || tellEditors.kind(f)) &&
      eligible(f) && visible(f)).sort(byTab)
  }
  function items() {
    const lists={field:fieldsInOrder(),link:[],button:[]}
    if (window!==top) return lists
    for (const node of pageActions()) {
      if (!node.isConnected || types.has(node.type) || node.matches('input[type=password]') || node.closest(':disabled,[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"]') ||
          !visible(node)) continue
      const kind=node.matches('[role=button]') || !node.matches('a[href],[role=link]') ? 'button' : 'link'
      lists[kind].push(node)
    }
    lists.link.sort(byPosition)
    lists.button.sort(byPosition)
    return lists
  }
  function numberItems() {
    const showing=new Map()
    const lists=items()
    for (const [kind,nodes] of Object.entries(lists)) {
      nodes.forEach((node,i)=>{
        const surface=kind==='field' ? tellEditors.surface(node) : node
        const rect=surface.getClientRects()[0]
        if (!rect.width || !rect.height || rect.bottom<=0 || rect.top>=innerHeight ||
            rect.right<=0 || rect.left>=innerWidth) return
        if (kind==='field' && (rect.width<8 || rect.height<8)) return
        const x=Math.max(1,rect.left), y=Math.max(1,rect.top)
        // The top-left corner of a round or pill-shaped button can be empty.
        const tree=surface.getRootNode()
        const hit=kind==='button' ? tree.elementFromPoint((x+Math.min(rect.right,innerWidth))/2,(y+Math.min(rect.bottom,innerHeight))/2)
          : tree.elementFromPoint(x+Math.min(4,rect.width/2),y+Math.min(8,rect.height/2))
        if (!surface.contains(hit)) return
        const width=19+Math.max(0,String(i+1).length-2)*7
        let left=Math.max(1,Math.min(innerWidth-width,x-width-(kind==='link'?2:0)))
        let top=Math.max(1,y-(x<width ? 15 : 5))
        if (kind==='button') {
          left=Math.max(1,Math.min(innerWidth-width,x-width/3))
          top=Math.max(1,y-12)
        }
        if (kind==='field' && node.type!=='checkbox' && x<width+1 && rect.right+width+2<=innerWidth) {
          left=rect.right+2
          top=Math.max(1,y-5)
        }
        showing.set(node,{kind,index:i+1,left,top,width,name:kind==='field' ? label(node) : ''})
      })
    }
    // Finish hit testing before changing styles to avoid a layout per badge.
    for (const [field,button] of controls) button.hidden=showing.get(field)?.kind!=='field'
    for (const [node,{kind,index,left,top,width,name}] of showing) {
      let badge=kind==='field' ? controls.get(node) : badges.get(node)
      if (kind==='field') {
        badge.title='Dictate into '+name+' (Alt+V)'
        badge.setAttribute('aria-label','Field '+index+'. '+badge.title)
        badge.setAttribute('aria-pressed',String(active?.field===node))
      } else if (!badge) {
        badge=document.createElement('span')
        badge.setAttribute('aria-hidden','true')
        root.append(badge)
        badges.set(node,badge)
      }
      if (badge.className!==kind) badge.className=kind
      if (badge.textContent!==String(index)) badge.textContent=index
      badge.style.width=width+'px'
      badge.style.left=left+'px'
      badge.style.top=top+'px'
    }
    for (const [node,badge] of badges) {
      if (showing.has(node) && showing.get(node).kind!=='field') continue
      badge.remove()
      badges.delete(node)
    }
  }
  function actionName(node) {
    return referenced(node,'aria-labelledby') || clean(node.getAttribute('aria-label')) ||
      (node instanceof HTMLInputElement && (clean(node.alt) || clean(node.value) ||
        (['submit','reset'].includes(node.type) && node.type))) ||
      clean(node.innerText) || clean(node.querySelector('img[alt]')?.alt) || clean(node.title)
  }
  const nameKey=text=>text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
  function act({kind,index,name,newTab,direction}) {
    if (!panel || document.hidden || !['field','link','button','scroll'].includes(kind)) return {error:'Open Tell on the page first.'}
    cancelFirst()
    if (kind==='scroll') {
      if (!['up','down'].includes(direction)) return {error:'Say “Page up” or “Page down”.'}
      let scroller=document.scrollingElement
      // Some apps keep the document fixed and scroll the main pane instead.
      if (!scroller || scroller.scrollHeight<=scroller.clientHeight || /hidden|clip/.test(getComputedStyle(scroller).overflowY)) {
        const center=document.elementsFromPoint(innerWidth/2,innerHeight/2)
        scroller=[...document.querySelectorAll('main,[role=main]'),...center.reverse()].find(el=>
          el.clientHeight && el.scrollHeight>el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY) &&
          !el.matches(fieldSelector) && visible(el))
      }
      if (!scroller) return {error:'This page cannot scroll.'}
      const before=scroller.scrollTop
      scroller.scrollBy({top:scroller.clientHeight*(direction==='down'?1:-1),behavior:'instant'})
      if (scroller.scrollTop===before) return {error:direction==='down'?'Already at the bottom.':'Already at the top.'}
      return {scrolled:direction}
    }
    const nodes=items()[kind]
    if (index===undefined) {
      const key=nameKey(name)
      const matches=[]
      nodes.forEach((node,i)=>{
        if (key && nameKey(kind==='field'?label(node):actionName(node))===key) matches.push(i+1)
      })
      if (matches.length>1) return {error:'More than one '+kind+' matches. Say the '+kind+' number, '+matches.join(' or ')+'.'}
      index=matches[0]
    }
    const node=nodes[index-1]
    if (!node) return {missing:true,error:'No matching '+kind+'. Try another name or number.'}
    if (kind==='field') {
      return pick(node,{follow:true,navigated:'jump'}) ? {moved:true} : {error:'Could not focus that field.'}
    }
    if (kind==='link') {
      const href=node.getAttribute('href')
      if (href!==null) {
        let url
        try {url=new URL(href,node.baseURI)} catch {}
        if (!url || !['http:','https:'].includes(url.protocol) || url.username || url.password) {
          return {error:'This link is not a web address.'}
        }
        if (newTab) return {url:url.href}
      } else if (newTab) return {error:'This link has no address to open in a new tab.'}
    }
    if (typeof node.click!=='function') return {error:'This control cannot be clicked.'}
    node.scrollIntoView({block:'nearest',inline:'nearest'})
    node.click()
    return {clicked:kind+' '+index}
  }
  // Reuse the live field scan for forms that render after navigation.
  let firstTimer
  function cancelFirst() {
    clearTimeout(firstTimer)
    firstTimer=undefined
  }
  function focusFirst() {
    if (document.hidden || !panel) return cancelFirst()
    for (const field of fieldsInOrder()) {
      if (tabbable(field) && pick(field,{follow:true,navigated:'first'})) return cancelFirst()
    }
  }
  function release() {
    if (current) send({kind:'release',owner:current.owner,id:current.id})
    current = null
  }
  // Only the private extension iframe can connect. No messages or transcripts
  // pass through the site's window or any page-controlled DOM node.
  const panelUrl = chrome.runtime.getURL('panel.html')
  // The panel's editing connection belongs to the top document. Each frame
  // gets a separate visibility signal so even embedded forms lose their
  // numbers when Chrome closes the panel.
  let numbers
  function hideNumbers() {
    numbers=null
    host.remove()
    for (const badge of badges.values()) badge.remove()
    badges.clear()
    for (const button of controls.values()) button.hidden=true
    actions=null
  }
  chrome.runtime.onConnect.addListener(port=>{
    if (port.name!=='tell-numbers' || port.sender?.url!==panelUrl) return
    numbers=port
    port.onDisconnect.addListener(()=>{
      if (numbers===port) hideNumbers()
    })
    refresh()
  })
  if (window===top) chrome.runtime.onConnect.addListener(port=>{
    if (port.name!=='tell' || port.sender?.url!==panelUrl) return
    panel=port
    // Choose the mode before handling any field selected on this page.
    port.postMessage({kind:'site',autoChat})
    actions=null
    refresh()
    port.onMessage.addListener(message=>{
      if (panel!==port) return
      if (message.kind==='chat') return chatSession(message.enabled)
      if (message.kind==='deselect' && current?.id===message.id) return release()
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
      chatSession(false)
      cancelFirst()
      panel=null
      actions=null
      refresh()
      release()
    })
    if (current) port.postMessage({kind:'target',target:current})
    else if (hasFocus(focused) && eligible(focused)) announce(focused,true)
    else port.postMessage({kind:'noSelection'})
  })
  chrome.runtime.onMessage.addListener((m,sender,reply)=>{
    if (sender.id!==chrome.runtime.id) return
    if (m.kind==='latestReply' && sender.url===panelUrl && chat && panel && !document.hidden) {
      return reply(tellChat.latest())
    }
    if (m.kind==='adopt' && sender.url===panelUrl) {
      if (m.id===announced && hasFocus(focused) && !document.hidden && visible(focused)) {
        pick(focused,{follow:true})
        refresh()
      }
      return reply(true)
    }
    if (m.kind==='browser' && sender.url===panelUrl) return reply(act(m.command))
    if (m.kind==='edit' && sender.url===panelUrl) {
      edit(m).then(reply,()=>reply({error:'Check the editor and select it again.'}))
      return true
    }
    if (m.kind==='release') {
      if (active?.id===m.id) active=null
      refresh()
      return reply(true)
    }
    if (window!==top) return
    if (m.kind==='focus' || m.kind==='stopFocus') {
      panel?.postMessage(m)
      return reply(!!panel || autoChat)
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
    field=tellEditors.surface(field)
    if (!field) return false
    const css = getComputedStyle(field)
    return field.getClientRects().length && field.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) && css.visibility==='visible' && css.opacity!=='0' &&
      css.pointerEvents!=='none' && css.webkitTextSecurity==='none'
  }
  function place() {
    pending = false
    if (firstTimer) focusFirst()
    buttons.className='measure'
    for (const [field,button] of controls) {
      if (field.isConnected) continue
      resize.unobserve(field)
      button.remove()
      controls.delete(field)
    }
    if (numbers) {
      numberItems()
      if (!host.isConnected) document.documentElement.append(host)
    }
    buttons.className=''
    if (chat?.findComposer && !document.hidden) {
      const field=tellChat.composer(fieldsInOrder())
      if (field) pick(field,{follow:true})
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
      if (chat) {
        chat.findComposer=true
        refresh()
      }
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
    if (tellEditors.kind(field)==='docs') tellEditors.watchFrame(field,e=>keydown(e,field))
    const b = document.createElement('button')
    b.type='button'
    b.tabIndex=-1 // Keep Tab in the form. Alt+V opens Tell from the field.
    b.hidden=true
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
    if (node.matches?.(fieldSelector)) add(node)
    for (const field of node.querySelectorAll(fieldSelector)) add(field)
    if (node.shadowRoot) watch(node.shadowRoot)
    for (const el of node.querySelectorAll('*')) if (el.shadowRoot) watch(el.shadowRoot)
  }
  const seen = new WeakSet()
  function watch(tree) {
    if (window===top) actionRoots.add(tree)
    if (seen.has(tree)) return
    seen.add(tree)
    const changes = new MutationObserver(records=>{
      for (const record of records) {
        for (const node of record.addedNodes) scan(node)
        if (record.attributeName==='contenteditable' && record.target.hasAttribute('contenteditable')) add(record.target)
        if (record.attributeName==='class' && record.target instanceof HTMLIFrameElement &&
            tellEditors.kind(record.target)==='docs') add(record.target)
        if (record.type==='childList' || ['href','role','type'].includes(record.attributeName)) actions=null
      }
      refresh()
    })
    changes.observe(tree,{subtree:true,childList:true,attributes:true,attributeFilter:[
      'href','role','tabindex','type','contenteditable','style','class','disabled','readonly','hidden','inert','autocomplete','aria-hidden','aria-disabled','aria-readonly'
    ]})
    tree.addEventListener('scroll',refresh,true)
    scan(tree)
  }
  watch(document)
  // An iframe may be added after the panel connected to the existing frames.
  if (window!==top) send({kind:'frameReady'})
  resize.observe(document.documentElement)
  window.addEventListener('resize',refresh)
  // A script calling focus() must never be enough to start recording.
  let tabbing=false, pressed
  document.addEventListener('pointerdown',e=>{
    if (!e.isTrusted || e.button!==0) return
    cancelFirst()
    const field=e.composedPath()[0]
    pressed=field
    setTimeout(()=>{pressed=null},0)
    // Opening the native menu can delay click until an option is picked.
    if (field instanceof HTMLSelectElement && field.matches(':focus')) announce(field,true)
  },true)
  document.addEventListener('click',e=>{
    if (!e.isTrusted) return
    const field=tellEditors.clicked(e.composedPath()[0])
    if (hasFocus(field) && !(field instanceof HTMLSelectElement) && eligible(field)) announce(field,true)
  },true)
  document.addEventListener('focusin',e=>{
    const field=e.composedPath()[0]
    if (!e.isTrusted || !(field.matches?.(fieldSelector) || field.isContentEditable)) return
    add(field)
    refresh()
    if (field!==focused) announce(field,tabbing || (field instanceof HTMLSelectElement && pressed===field))
    if (!eligible(field)) send({kind:'suspend'})
  },true)
  document.addEventListener('focusout',e=>{
    if (e.composedPath()[0]===focused && document.hasFocus()) announce(null)
  },true)
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) {cancelFirst();announce(null);chatSession(false)}
  })
  document.addEventListener('selectionchange',()=>{
    const field=active?.field
    if (active?.editor?.mode==='rich' && field.matches(':focus')) {
      const range=tellEditors.caret(field)
      if (range) active.editor.range=range
    }
    if (field && active.range && field.matches(':focus') && field.value===active.expected) {
      active.range=[field.selectionStart,field.selectionEnd]
    }
  })
  function keydown(e,field) {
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
    // Leave modified shortcuts such as HackMD's Ctrl+Alt+V to the editor.
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code==='KeyV' &&
        (field.matches?.(fieldSelector) || field.isContentEditable) && eligible(field)) {
      e.preventDefault()
      pick(field)
      refresh()
    }
  }
  document.addEventListener('keydown',e=>keydown(e,e.composedPath()[0]),true)
  window.addEventListener('pagehide',()=>{
    chatSession(false)
    hideNumbers()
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
