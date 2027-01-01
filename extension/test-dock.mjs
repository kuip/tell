// The native side panel is a separate Chrome target, outside Playwright's page
// frame tree. Attach only to this test extension's dock in the temporary profile.
import {setTimeout as delay} from 'node:timers/promises'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

async function until(check, description) {
  const limit=Date.now()+10000
  do {
    const value=await check()
    if (value) return value
    await delay(40)
  } while (Date.now()<limit)
  throw Error('Timed out waiting for '+description)
}

export async function dock(page,extensionUrl,onDownload,tabId) {
  const cdp=await page.context().newCDPSession(page)
  const prefix=new URL('dock.html',extensionUrl).href+'?'
  const target=await until(async()=>{
    const {targetInfos}=await cdp.send('Target.getTargets')
    return targetInfos.find(t=>t.url.startsWith(prefix) &&
      (tabId===undefined || new URL(t.url).searchParams.get('tab')===String(tabId)))
  },'Tell side panel')
  const {sessionId}=await cdp.send('Target.attachToTarget',{targetId:target.targetId,flatten:false})
  let seq=0
  const requests=new Map()
  function send(method,params={}) {
    const id=++seq
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('No response to '+method)),10000)
      requests.set(id,reply=>{
        clearTimeout(timer)
        requests.delete(id)
        if (reply.error) reject(Error(reply.error.message))
        else resolve(reply.result)
      })
      cdp.send('Target.sendMessageToTarget',{sessionId,message:JSON.stringify({id,method,params})}).catch(reject)
    })
  }
  cdp.on('Target.receivedMessageFromTarget',event=>{
    if (event.sessionId!==sessionId) return
    const m=JSON.parse(event.message)
    if (m.method==='Fetch.requestPaused') {
      const {requestId,request}=m.params
      const file=new URL(request.url).pathname.split('/').pop()
      const folder=process.env.TELL_TEST_PACKS
      onDownload()
      if (!folder || !['en-ru-uk.tzf.gz','silero_vad.onnx.gz'].includes(file)) {
        return send('Fetch.failRequest',{requestId,errorReason:'Aborted'})
      }
      return send('Fetch.fulfillRequest',{requestId,responseCode:200,
        responseHeaders:[{name:'Access-Control-Allow-Origin',value:'*'}],
        body:readFileSync(join(folder,file)).toString('base64')})
    }
    requests.get(m.id)?.(m)
  })
  await send('Fetch.enable',{patterns:[{urlPattern:'https://huggingface.co/*'}]})
  async function evaluate(fn,arg) {
    const expression='('+fn.toString()+')(document.querySelector("iframe")?.contentDocument,'+JSON.stringify(arg)+')'
    const reply=await send('Runtime.evaluate',{expression,returnByValue:true,userGesture:true})
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception.description)
    return reply.result.value
  }
  const wait=(fn,arg)=>until(()=>evaluate(fn,arg),fn.toString())
  async function click(id) {
    const point=await evaluate((doc,id)=>{
      const button=doc.getElementById(id)
      if (button.disabled) throw Error(id+' is disabled')
      button.scrollIntoView({block:'nearest'})
      const frame=document.querySelector('iframe').getBoundingClientRect()
      const rect=button.getBoundingClientRect()
      return {x:frame.left+rect.left+rect.width/2,y:frame.top+rect.top+rect.height/2}
    },id)
    for (const type of ['mousePressed','mouseReleased']) {
      await send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1})
    }
  }
  await wait(doc=>doc?.querySelector('#record')?.disabled===false && !doc.hidden && doc.defaultView.innerWidth>200)
  // The native panel slides into place before it accepts pointer input.
  await delay(300)
  const select=(id,value)=>evaluate((doc,[id,value])=>{
    const field=doc.getElementById(id)
    if (field.disabled) throw Error(id+' is disabled')
    field.value=value
    if (field.value!==value) throw Error('Missing '+id+' option '+value)
    field.dispatchEvent(new doc.defaultView.Event('change',{bubbles:true}))
  },[id,value])
  return {evaluate,wait,click,
    colorScheme:value=>send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value}]}),
    fill:text=>evaluate((doc,text)=>{
      const field=doc.getElementById('words')
      field.value=text
      field.dispatchEvent(new Event('input'))
    },text),
    engine:name=>select('engine',name),
    mode:name=>select('mode',name),
    close:()=>evaluate(doc=>{setTimeout(()=>doc.getElementById('close').click(),50)})
  }
}
