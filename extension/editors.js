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
    // Nested markup shares its outer editing host unless the page gives
    // the nested element its own focus target.
    if (!field.isContentEditable || (field.parentElement?.isContentEditable && !field.hasAttribute('tabindex'))) return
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
  const punctuation=/[,.!?…][”’"')\]]*$/u
  const wordStart=/^[“‘"(]?[\p{L}\p{N}]/u
  // Only replace the automatic full stop at the end of Tell's last phrase.
  // A moved cursor or a selection always uses the user's current position.
  function replacesStop(value) {
    return /^[,.!?]/.test(value)
  }
  // Only adjust dictated speech at a boundary. A break is already a
  // separator, including when it was the entire previous utterance.
  function spaced(value,left,right) {
    if (wordStart.test(value) && (punctuation.test(left) ||
        (/[\p{L}\p{N}]$/u.test(left) && (!right || /^\s/.test(right))))) value=' '+value
    if (wordStart.test(right) && /\S$/.test(value) &&
        (!left || /\s$/.test(left) || punctuation.test(left) || punctuation.test(value))) value+=' '
    return value
  }
  // The caret can be just outside a formatting span. Look through inline
  // markup, but don't join words across a paragraph or a line break.
  function nearby(field,range,before) {
    let {startContainer:node,startOffset:offset}=range
    if (node.nodeType===Node.TEXT_NODE) {
      const text=before ? node.data.slice(0,offset) : node.data.slice(offset)
      if (text) return text
    }
    const inline=n=>n.nodeType===Node.TEXT_NODE || (n.isContentEditable && getComputedStyle(n).display==='inline')
    let next=node.childNodes[before?offset-1:offset]
    while (!next && node!==field && inline(node)) {
      next=before?node.previousSibling:node.nextSibling
      node=node.parentNode
    }
    while (next?.nodeType===Node.ELEMENT_NODE && inline(next)) next=before?next.lastChild:next.firstChild
    return next?.nodeType===Node.TEXT_NODE ? next.data : ''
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
  const plain=text=>text.replaceAll('\u00a0',' ').replace(/[\u200b\ufeff]/g,'')
  // Capture both sides of the selection before the editor replaces its DOM.
  // A matching suffix alone could be text already present in the draft.
  function expectedText(field,range,text) {
    const left=range.cloneRange(), right=range.cloneRange()
    left.collapse(true)
    left.setStart(field,0)
    right.collapse(false)
    right.setEnd(field,field.childNodes.length)
    const expected=plain(left.toString()+text+right.toString())
    return expected===plain(field.textContent) ? null : expected
  }
  async function insert(field,editor,value,dictated,allowed,chat) {
    if (document.hidden || kind(field)!==editor.mode || field.getRootNode().activeElement!==field) return changed
    if (editor.mode!=='rich') {
      const {input}=editor
      if (!input || surface(field)!==editor.surface || (editor.mode==='docs' && docsInput(field)!==input)) return changed
      input.focus({preventScroll:true})
      if (!allowed() || input.getRootNode().activeElement!==input) return changed
      // The app owns the surrounding text. Only join successive successful
      // dictation inserts into this same editor, never across a break.
      if (dictated && editor.join && wordStart.test(value)) value=' '+value
      const accepted=()=>{
        editor.join=/\S$/.test(value)
        return {ok:true,sent:editor.mode==='docs',undo:false}
      }
      if (editor.mode==='docs') {
        // An accepted paste is a handoff. The document lives behind a canvas.
        return paste(input,value) ? accepted() : declined
      }
      // CodeMirror can cancel paste even when editing is disabled.
      const code=editor.surface.querySelector('.CodeMirror-code,.cm-content')
      if (!code) return declined
      const changes=new MutationObserver(()=>{})
      changes.observe(code,{childList:true,characterData:true,subtree:true})
      try {
        paste(input,value)
        return changes.takeRecords().length ? accepted() : declined
      } finally {
        changes.disconnect()
      }
    }
    if (field.innerHTML!==editor.expected) return changed
    const range=caret(field) || editor.range
    const valid=inside(field,range)
    if (valid && dictated && range.collapsed) {
      if (editor.stop && editor.stop.node===range.startContainer && editor.stop.offset===range.startOffset &&
          replacesStop(value)) range.setStart(range.startContainer,range.startOffset-1)
      value=spaced(value,nearby(field,range,true),nearby(field,range,false))
    }
    // ChatGPT's empty paragraph can contain a noneditable placeholder
    // widget and a separator image. ProseMirror owns the actual selection.
    // Let its paste handler replace the widget without moving the DOM caret.
    if (chat?.chatGPT && field.matches('.ProseMirror[data-composer-markdown]') &&
        (range?.collapsed || !valid) && !value.includes('\n')) {
      const before=field.innerText
      const handled=paste(field,value)
      if (field.innerText!==before) {
        editor.expected=field.innerHTML
        editor.range=caret(field)
        editor.stop=null
        return {ok:true,undo:false}
      }
      if (handled) return declined
      if (!allowed() || field.innerHTML!==editor.expected) return changed
    }
    if (!valid) return {error:'Place the cursor inside the editor and try again.'}
    const sel=selection(field)
    sel.removeAllRanges()
    sel.addRange(range)
    // In rich text, Shift+Enter and Enter are distinct native edits. Passing
    // newlines to insertText instead can split a paragraph twice.
    const rich=dictated && field.contentEditable!=='plaintext-only'
    const parts=rich ? value.split(/(\n\n?)/).filter(Boolean) : [value]
    for (const part of parts) {
      const inputType=rich && part==='\n' ? 'insertLineBreak' :
        rich && part==='\n\n' ? 'insertParagraph' : 'insertText'
      const data=inputType==='insertText' ? part : null
      const current=caret(field)
      if (!current) return changed
      const expected=chat?.claude && inputType==='insertText' ? expectedText(field,current,part) : null
      const proceed=field.dispatchEvent(new InputEvent('beforeinput',{
        inputType,data,bubbles:true,composed:true,cancelable:true
      }))
      if (!allowed() || field.getRootNode().activeElement!==field) return changed
      const unchanged=field.innerHTML===editor.expected
      if (proceed && unchanged && !caret(field)) return changed
      if (!proceed || !unchanged || !document.execCommand(inputType,false,data)) {
        // Claude can cancel the browser edit and commit its own transaction.
        // Never retry the insertion. Confirm the exact result before letting
        // Chat clear its transcript and listen for the next command.
        if (expected===null) return unchanged ? declined : changed
        if (field.innerHTML===editor.expected) await new Promise(resolve=>setTimeout(resolve,100))
        if (document.hidden || !allowed() || field.getRootNode().activeElement!==field) return changed
        if (plain(field.textContent)!==expected || !plain(field.innerText).includes(plain(part).trim())) return declined
      }
      editor.expected=field.innerHTML
    }
    editor.range=caret(field)
    const node=editor.range?.startContainer, offset=editor.range?.startOffset
    editor.stop=dictated && /\S\.$/.test(value) && node?.nodeType===Node.TEXT_NODE &&
      node.data[offset-1]==='.' ? {node,offset} : null
    return {ok:true,undo:false}
  }
  return {
    selector:'input,textarea,select,[contenteditable]'+(docs?','+docsFrame:''),
    inDocsFrame:window.frameElement?.matches(docsFrame) && docsPage(parent.location),
    kind,surface,docsInput,watchFrame,clicked,caret,capture,insert,spaced,replacesStop
  }
})()
