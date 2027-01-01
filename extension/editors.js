// Shared only by Tell's isolated content scripts. A native editing host owns
// a DOM range. CodeMirror and Docs own their own selections and undo stacks.
const tellEditors=(()=>{
  const docsFrame='iframe.docs-texteventtarget-iframe'
  const docsPage=where=>where.hostname==='docs.google.com' && where.pathname.startsWith('/document/')
  const docs=docsPage(location)
  const cmInput='.CodeMirror > div:first-child > textarea,.CodeMirror .CodeMirror-code[contenteditable],.cm-editor .cm-content[contenteditable]'
  function kind(field) {
    if (docs && field.matches(docsFrame)) return 'docs'
    if (field.matches('input,textarea,select')) return field.matches(cmInput) ? 'code' : undefined
    if (!field.hasAttribute('contenteditable') || !field.isContentEditable || field.parentElement?.isContentEditable) return
    return field.matches(cmInput) ? 'code' : 'rich'
  }
  function surface(field) {
    if (docs && field.matches(docsFrame)) return document.querySelector('.kix-appview-editor,#docs-editor')
    if (field.matches(cmInput)) return field.closest('.CodeMirror,.cm-editor')
    return field
  }
  function docsInput(frame) {
    const el=frame.contentDocument?.activeElement
    if (document.activeElement===frame && el?.isContentEditable &&
        !el.closest('[inert],[hidden],[aria-disabled="true"],[aria-readonly="true"]')) return el
  }
  // Listen from the parent even when Docs recreates its about:blank input
  // document. A key in a different frame must never select this editor.
  function watchFrame(frame,keydown) {
    const attach=()=>frame.contentDocument?.addEventListener('keydown',keydown,true)
    frame.addEventListener('load',attach)
    attach()
  }
  function clicked(node) {
    if (!node?.closest) return
    if (node.matches('input,textarea,select')) return node
    const focused=node.getRootNode().activeElement
    if (docs && focused?.matches(docsFrame) && surface(focused)?.contains(node)) return focused
    if (focused?.matches(cmInput) && surface(focused).contains(node)) return focused
    if (node.isContentEditable && focused?.contains(node) && kind(focused)) return focused
  }
  function selection(field) {
    return field.getRootNode().getSelection()
  }
  function inside(field,range) {
    if (!range || !field.contains(range.commonAncestorContainer)) return false
    return [range.startContainer,range.endContainer].every(node=>
      (node.nodeType===Node.TEXT_NODE ? node.parentElement : node)?.isContentEditable)
  }
  function caret(field) {
    const sel=selection(field)
    const range=sel.rangeCount===1 && sel.getRangeAt(0)
    return inside(field,range) ? range.cloneRange() : null
  }
  function capture(field) {
    const mode=kind(field)
    if (!mode) return
    if (mode==='rich') return {mode,range:caret(field),expected:field.innerHTML}
    return {mode,input:mode==='docs'?docsInput(field):field,surface:surface(field)}
  }
  // Only adjust automatically dictated phrases at a word boundary. Keep a
  // literal edit inside a word, on a selection, or in the review box exact.
  function spaced(value,text,offset) {
    const left=text.charAt(offset-1), right=text.charAt(offset)
    if ((!left || /\s/.test(left)) && /[\p{L}\p{N}]/u.test(right) && /\S$/.test(value)) return value+' '
    if (/[\p{L}\p{N}.!?]/u.test(left) && (!right || /\s/.test(right)) && /^[\p{L}\p{N}]/u.test(value)) return ' '+value
    return value
  }
  function paste(input,value) {
    const win=input.ownerDocument.defaultView
    const clipboardData=new win.DataTransfer()
    clipboardData.setData('text/plain',value)
    return !input.dispatchEvent(new win.ClipboardEvent('paste',{
      clipboardData,bubbles:true,cancelable:true,composed:true
    }))
  }
  const changed={error:'The editor changed. Select it again before inserting.'}
  const declined={error:'Check the editor. If the text is missing, copy the transcript and paste it there.'}
  function insert(field,editor,value,dictated,allowed) {
    if (document.hidden || kind(field)!==editor.mode || field.getRootNode().activeElement!==field) return changed
    if (editor.mode!=='rich') {
      const {input}=editor
      if (!input || surface(field)!==editor.surface || (editor.mode==='docs' && docsInput(field)!==input)) return changed
      input.focus({preventScroll:true})
      if (!allowed() || input.getRootNode().activeElement!==input) return changed
      if (editor.mode==='docs') {
        // An accepted paste is a handoff. The document lives behind a canvas.
        return paste(input,value) ? {ok:true,sent:true,undo:false} : declined
      }
      // CodeMirror can cancel paste even when editing is disabled.
      const code=editor.surface.querySelector('.CodeMirror-code,.cm-content')
      if (!code) return declined
      const changes=new MutationObserver(()=>{})
      changes.observe(code,{childList:true,characterData:true,subtree:true})
      try {
        paste(input,value)
        return changes.takeRecords().length ? {ok:true,undo:false} : declined
      } finally {
        changes.disconnect()
      }
    }
    if (field.innerHTML!==editor.expected) return changed
    const range=caret(field) || editor.range
    if (!inside(field,range)) return {error:'Place the cursor inside the editor and try again.'}
    if (dictated && range.collapsed && range.startContainer.nodeType===Node.TEXT_NODE) {
      value=spaced(value,range.startContainer.data,range.startOffset)
    }
    const sel=selection(field)
    sel.removeAllRanges()
    sel.addRange(range)
    // Let the page veto the edit. Chrome's plain-text command preserves
    // surrounding markup and native Undo without interpreting dictated HTML.
    if (!field.dispatchEvent(new InputEvent('beforeinput',{
      inputType:'insertText',data:value,bubbles:true,composed:true,cancelable:true
    }))) return declined
    if (!allowed() || field.getRootNode().activeElement!==field || !caret(field) ||
        field.innerHTML!==editor.expected) return changed
    if (!document.execCommand('insertText',false,value)) return declined
    editor.expected=field.innerHTML
    editor.range=caret(field)
    return {ok:true,undo:false}
  }
  return {
    selector:'input,textarea,select,[contenteditable]'+(docs?','+docsFrame:''),
    inDocsFrame:window.frameElement?.matches(docsFrame) && docsPage(parent.location),
    kind,surface,docsInput,watchFrame,clicked,caret,capture,insert,spaced
  }
})()
