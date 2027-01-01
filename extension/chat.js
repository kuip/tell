// Runs in the same isolated world as fields.js. Never use a page command,
// Enter key or an arbitrary form submit as a substitute for a Send button.
const tellChat=(()=>{
  const chatGPT=/^(?:www\.)?chatgpt\.com\.?$/i.test(location.hostname)
  const clean=value=>value.replace(/[\u200b\ufeff]/g,'').replace(/\s+/g,' ').trim()
  // ProseMirror changes placeholder attributes and trailing breaks when
  // focus moves. Compare the actual message, keeping internal whitespace.
  function draftText(field) {
    // ChatGPT renders suggested follow-ups inside a noneditable widget.
    // It can contribute to innerText even though the message box is empty.
    if (chatGPT && field.matches('[data-composer-markdown]') &&
        field.querySelector(':scope > p[data-empty-paragraph=true]:only-child')) return ''
    return (field.value ?? field.innerText).replace(/[\u200b\ufeff]/g,'').replaceAll('\u00a0',' ').trim()
  }
  const visible=node=>!node.closest('[hidden],[aria-hidden="true"],[inert]') &&
    node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})
  const formOf=element=>element.form || element.closest('form')
  function sendButtons(field) {
    const form=formOf(field)
    for (let scope=field.parentElement;scope;scope=scope.parentElement) {
      const buttons=scope.querySelectorAll('button,[role=button],input:is([type=submit],[type=button])')
      const matches=[...buttons].filter(button=>{
        if (formOf(button)!==form || field.contains(button)) return false
        if (!form && scope.matches('main,body') && field.parentElement!==scope && button.parentElement!==scope) return false
        const name=button.getAttribute('aria-label') || button.title || button.innerText || button.value || ''
        return (button.matches('[data-testid="send-button"],[data-testid="send-message-button"]') ||
          /^send(?: (?:message|prompt))?(?: \(enter\))?$/i.test(clean(name))) &&
          visible(button)
      })
      if (matches.length || scope===form || scope.matches('[role=dialog],[role=form],main,body')) return matches
    }
    return []
  }
  // The caller has already filtered out private, hidden and read-only fields.
  function composer(fields) {
    let best=null, score=0
    for (const field of fields) {
      if (!(field.type==='text' || field.type==='textarea' || field.isContentEditable) ||
          tellEditors.kind(field)==='code' || field.closest('[role=search],[role=searchbox]')) continue
      const label=[field.placeholder,field.getAttribute('aria-label'),
        field.getAttribute('aria-placeholder'),field.getAttribute('data-placeholder'),
        ...Array.from(field.labels || [],label=>label.innerText)].join(' ').trim()
      const name=[field.id,field.name,field.getAttribute('data-testid'),label].join(' ')
        .replaceAll('_',' ').replace(/([a-z])([A-Z])/g,'$1 $2')
      if (/\bsearch\b/i.test(name)) continue
      const prompt=field.id==='prompt-textarea' ||
        (chatGPT && field.matches('[data-composer-markdown][role=textbox]'))
      // A contact form can have both a Message field and a Send button.
      const form=formOf(field)
      if (!prompt && form && [...form.querySelectorAll('input,textarea')].some(other=>
        other!==field && ['text','email','tel','password','textarea'].includes(other.type) && visible(other))) continue
      const rank=prompt ? 3 :
        /\b(message|chat|prompt|ask|reply|composer)\b/i.test(name) ? 2 :
        !label && field.getRootNode().querySelector('[role=log],'+incoming) && sendButtons(field).length===1 ? 1 : 0
      if (!rank) continue
      const priority=rank*2+Number(field===field.getRootNode().activeElement)
      if (priority>score) best=field
      else if (priority===score) best=null
      score=Math.max(priority,score)
    }
    return best
  }
  let noteSend
  function send(field) {
    if (document.hidden || !field?.isConnected || !visible(field)) return {error:'Select the chat box again.'}
    const draft=clean(draftText(field))
    if (!draft) return {error:'Write a message before saying “send”.'}
    const buttons=sendButtons(field)
    if (buttons.length!==1) return {error:buttons.length?'More than one Send button found.':'No Send button found for this chat.'}
    const [button]=buttons
    if (button.closest(':disabled,[aria-disabled="true"]') || getComputedStyle(button).pointerEvents==='none') {
      return {error:'Send is disabled. Wait and try again.'}
    }
    noteSend?.(draft)
    button.click()
    return {ok:true}
  }

  const incoming=(chatGPT?'[data-chatgpt-assistant-response],[data-turn-response=answer] [data-final-response],':'')+
    '[data-message-author-role=assistant],[data-turn=assistant],[data-role=assistant],'+
    '[data-author=assistant],[data-author=bot],[data-sender=assistant],[data-sender=bot],'+
    '[data-direction=incoming],[data-sender=other],.assistant-message,.message.incoming'
  const outgoing='[data-message-author-role=user],[data-turn=user],[data-role=user],[data-author=user],'+
    '[data-author=me],[data-author=self],[data-sender=me],[data-sender=self],[data-sender=user],'+
    '[data-is-self=true],[data-direction=outgoing],.outgoing,.user-message'
  const streaming='[aria-busy=true],[data-streaming=true],[data-is-streaming=true],.result-streaming'
  const stop='[data-testid="stop-button"],button[aria-label="Stop generating" i],button[aria-label="Stop streaming" i],button[data-composer-primary-action][aria-label="Stop" i]'
  const skip='button,[role=button],[role=toolbar],input,textarea,select,[contenteditable]:not([contenteditable=false]),script,style,svg,[aria-hidden=true],[hidden],[inert],[data-markdown-copy=exclude]'
  function messageText(node) {
    // Keep Markdown paragraphs and inline text, omitting Copy and feedback controls.
    if (node.nodeType===Node.TEXT_NODE) return node.data
    if (!node.matches || node.matches(skip)) return ''
    if (chatGPT && node.matches('h1,h2,h3,h4,h5,h6,[role=heading]') && /^ChatGPT said:$/i.test(clean(node.textContent))) return ''
    if (node.matches('br')) return ' '
    if (!visible(node) && getComputedStyle(node).display!=='contents') return ''
    const body=node.querySelector(skip) ? Array.from(node.childNodes,messageText).join('') : node.innerText
    return getComputedStyle(node).display==='inline' ? body : ' '+body+' '
  }
  function replyText(node) {
    // Some assistants split one response into Markdown blocks around
    // citations or tools. Read every block, without duplicating nested text.
    const selector='.markdown,[data-message-content],.message-content,[data-response-body],[data-markdown-text-style="assistant-message"]'
    const blocks=[...node.querySelectorAll(selector)].filter(block=>
      !node.contains(block.parentElement?.closest(selector)))
    return clean(blocks.length ? blocks.map(messageText).join(' ') : messageText(node))
  }
  function messages() {
    const nodes=[...document.querySelectorAll(incoming+',[role=log] > *')].filter(node=>
      !node.closest(outgoing+','+skip) && !node.querySelector(incoming+','+outgoing))
    if (chatGPT) {
      // Some ChatGPT turns expose an author heading instead of an
      // author-role attribute. Never treat a heading in the answer as an author.
      for (const heading of document.querySelectorAll('h4,[role=heading]')) {
        if (!/^ChatGPT said:$/i.test(clean(heading.textContent)) ||
            heading.closest('.markdown,'+outgoing+','+incoming)) continue
        const turn=heading.closest('article,section,[data-testid^="conversation-turn-"],[data-turn-id]')
        if (!turn || turn.closest(skip) || turn.querySelector(incoming+','+outgoing) || nodes.includes(turn)) continue
        nodes.push(turn)
      }
      nodes.sort((a,b)=>a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1)
    }
    return nodes
  }
  const generating=()=>[...document.querySelectorAll(stop)].some(visible)
  const unfinished=node=>node.closest(streaming) || node.querySelector(streaming) ||
    (chatGPT && node.closest('[data-talvt-turn-state]:not([data-talvt-turn-state="complete"])'))
  function latest() {
    const node=messages().at(-1)
    if (!node) return {error:'No reply found on this page.'}
    if (generating() || unfinished(node)) return {error:'Wait for the reply to finish.'}
    const text=replyText(node)
    return text ? {text,lang:node.closest('[lang]')?.lang} : {error:'No readable answer found.'}
  }
  function watch(onReply,getEntry) {
    const seen=new WeakSet(), ids=new Set()
    let path=location.pathname, pending=new Map(), timer, settleTimer
    let anchor, historyUntil=0, sentAt=-Infinity, draft='', awaitingAnswer=false
    noteSend=text=>{draft=text;sentAt=performance.now();historyUntil=0;awaitingAnswer=true}
    // A manual send also opens a new conversation and clears the draft.
    // Observe the user's action without intercepting the site's event.
    function manual(event) {
      if (!event.isTrusted) return
      const entry=getEntry()
      const field=entry?.field
      if (!field?.isConnected) return
      if (event.type==='keydown') {
        if (event.key!=='Enter' || event.shiftKey || event.isComposing || !field.contains(event.target)) return
      } else if (!sendButtons(field).some(button=>event.composedPath().includes(button))) return
      const text=clean(draftText(field))
      if (!text) return
      entry.manual=true
      noteSend(text)
    }
    document.addEventListener('click',manual,true)
    document.addEventListener('keydown',manual,true)
    function scan(initial=false) {
      clearTimeout(timer)
      timer=undefined
      clearTimeout(settleTimer)
      const now=performance.now()
      if (now-sentAt>30000) draft=''
      // ChatGPT assigns a conversation URL just after sending the first prompt.
      // Opening a different thread should instead establish fresh history.
      if (location.pathname!==path) {
        const created=now-sentAt<15000 && !/\/c\//.test(path) && /\/c\//.test(location.pathname)
        path=location.pathname
        if (!created) {
          ids.clear()
          anchor=null
          awaitingAnswer=false
          historyUntil=now+900 // Allow time for a thread to load after the URL changes.
        }
      }
      const busy=generating()
      const next=new Map()
      let delay=Infinity
      const nodes=messages()
      for (const node of nodes) {
        if (seen.has(node)) continue
        const id=node.dataset.messageId || node.dataset.chatgptSearchUnitKey ||
          node.closest('[data-turn-key]')?.dataset.turnKey || node.closest('[data-turn-id]')?.dataset.turnId || node.id
        if (id && ids.has(id)) continue
        // Scrolling up can load older turns above the first visible reply.
        const older=anchor?.isConnected && (anchor.compareDocumentPosition(node)&Node.DOCUMENT_POSITION_PRECEDING)
        // A stream already in progress when Tell attaches is not history.
        // Only the newest turn can still be generating.
        if (node===nodes.at(-1) && unfinished(node)) {
          awaitingAnswer=true
          continue
        }
        if (node===nodes.at(-1) && ((busy && !initial) || !replyText(node))) continue
        // ChatGPT mounts saved turns asynchronously and reuses them when
        // scrolling. Only a new submission or stream makes one a new reply.
        const history=chatGPT && node.closest('[data-virtualized-turn]') && !awaitingAnswer
        if (!initial && !document.hidden && !older && !history && now>=historyUntil) {
          if (busy || unfinished(node)) continue
          const text=replyText(node)
          if (!text) continue
          // Some live logs echo our own draft without an author marker.
          if (!node.matches(incoming) && text===draft) draft=''
          else {
            const previous=pending.get(id || node)
            const ready=previous?.text===text ? previous.ready : now+900
            if (ready>now) {
              next.set(id || node,{text,ready})
              delay=Math.min(delay,ready-now)
              continue
            }
            if (chatGPT) awaitingAnswer=false
            onReply({text,lang:node.closest('[lang]')?.lang})
          }
        }
        if (!anchor?.isConnected) anchor=node
        seen.add(node)
        if (id) ids.add(id)
      }
      pending=next
      if (delay<Infinity) settleTimer=setTimeout(scan,delay)
    }
    scan(true)
    // Coalesce DOM updates while tokens stream in. Unrelated page updates
    // must not restart the quiet period of a completed reply.
    const observer=new MutationObserver(()=>{
      if (!timer) timer=setTimeout(scan,100)
    })
    observer.observe(document,{childList:true,characterData:true,subtree:true,attributes:true,
      attributeFilter:['data-message-author-role','data-message-id','data-streaming','data-is-streaming','data-testid',
        'data-talvt-turn-state','data-final-response','data-chatgpt-assistant-response','data-response-body',
        'aria-busy','aria-label','aria-hidden','hidden','inert','class','style']})
    return ()=>{
      noteSend=undefined
      document.removeEventListener('click',manual,true)
      document.removeEventListener('keydown',manual,true)
      observer.disconnect()
      clearTimeout(timer)
      clearTimeout(settleTimer)
    }
  }
  return {chatGPT,composer,draftText,send,watch,latest}
})()
