// Exercise both origins in an isolated Chrome profile, with all traffic local.
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
const {chromium}=await import(process.env.TELL_PLAYWRIGHT || 'playwright')
const dir=process.env.TELL_EXTENSION_DIR || fileURLToPath(new URL('.',import.meta.url))
const packs=process.env.TELL_TEST_PACKS
assert.ok(packs,'Set TELL_TEST_PACKS to the TinyASR and detector fixture directory.')
const site='https://kuip.github.io/tell/'
const files=['silero_vad.onnx.gz','en-ru-uk.tzf.gz']
const downloads=[]
const context=await chromium.launchPersistentContext('',{
  channel:'chromium',headless:true,serviceWorkers:'block',
  args:['--host-resolver-rules=MAP huggingface.co ~NOTFOUND,MAP kuip.github.io ~NOTFOUND','--disable-extensions-except='+dir,'--load-extension='+dir]
})
try {
  context.setDefaultTimeout(20000)
  const worker=context.serviceWorkers()[0] || await context.waitForEvent('serviceworker')
  const panelUrl=new URL('panel.html',worker.url()).href
  const page=context.pages()[0]
  const panel=await context.newPage()
  // Simulate an existing playground preference and a fresh extension.
  await page.addInitScript(()=>{
    if (window === top && location.origin === 'https://kuip.github.io') localStorage.setItem('tell-engine','blood')
  })
  await context.route(/^https:/,route=>{
    const url=route.request().url()
    if(url.startsWith(site)) return route.fulfill({path:'docs/'+(url.slice(site.length)||'index.html')})
    if(url.startsWith('https://huggingface.co/')){
      const file=url.split('/').pop()
      downloads.push(file)
      if(files.includes(file))return route.fulfill({path:join(packs,file),headers:{'Access-Control-Allow-Origin':'*'}})
    }
    return route.abort()
  })
  for(const p of [panel,page]){
    p.on('pageerror',error=>console.error(error.message))
    p.on('console',m=>{if(m.type()==='error')console.error(m.text())})
  }
  async function open(target,url){
    await target.goto(url)
    await target.waitForFunction(()=>document.getElementById('status').textContent.includes('Model ready') ||
      document.getElementById('download').textContent==='Retry download')
    assert.match(await target.innerText('#status'),/Model ready/,await target.innerText('#transfer'))
  }
  async function selected(target,engine,language){
    await target.waitForFunction(([engine,language])=>
      document.querySelector('#engine').value===engine &&
      document.querySelector('#language').value===language,[engine,language],{timeout:4000})
  }
  const clear=p=>p.evaluate(async()=>{
    for(const key of await caches.keys())if(key.startsWith('tell-packs-'))await caches.delete(key)
  })
  const hasFiles=p=>p.evaluate(async()=>{
    for(const key of await caches.keys())if(key.startsWith('tell-packs-') && (await (await caches.open(key)).keys()).length)return true
    return false
  })
  await open(page,site)
  assert.deepEqual(downloads.splice(0),files)
  assert.equal(await hasFiles(page),false,'the site should not store a second copy')
  await open(panel,panelUrl)
  assert.equal(await hasFiles(panel),true)
  assert.deepEqual(downloads,[])
  await page.click('#models')
  await page.waitForFunction(()=>document.querySelector('#files').textContent.includes('Extension'))
  console.log('Page → extension reused the verified files.')
  await clear(panel)
  const rejected=await page.evaluate(async()=>{
    const frame=document.querySelector('iframe[src^="chrome-extension:"]')
    const {detector}=await import('./engine/catalog.js')
    function ask(data){
      return new Promise(resolve=>{
        const {port1,port2}=new MessageChannel()
        port1.onmessage=({data})=>{
          if(data.progress!=null)return
          port1.close()
          resolve(data.error)
        }
        frame.contentWindow.postMessage({type:'tell-model',...data},new URL(frame.src).origin,[port2])
      })
    }
    return [await ask({hash:'unknown'}),await ask({hash:detector.sha256,existing:new Blob([new Uint8Array(detector.size)])})]
  })
  assert.match(rejected[0],/Invalid model/)
  assert.match(rejected[1],/verification failed/)
  assert.equal(await hasFiles(panel),false)
  assert.deepEqual(downloads,[])
  console.log('Unknown models and corrupt imports were rejected.')
  await open(panel,panelUrl)
  assert.deepEqual(downloads.splice(0),files)
  await open(page,site)
  assert.deepEqual(downloads,[])
  console.log('Extension → page reused the verified files.')
  await clear(panel)
  await Promise.all([open(page,site),open(panel,panelUrl)])
  assert.deepEqual(downloads.splice(0),files)
  console.log('Concurrent selection downloaded each file once.')
  await clear(panel)
  await page.evaluate(async()=>{
    const {loadPack}=await import('./engine/models.js')
    const {packFor}=await import('./engine/catalog.js')
    await loadPack(packFor('en'),new AbortController().signal,()=>{})
  })
  assert.equal(await hasFiles(page),true)
  assert.deepEqual(downloads.splice(0),files)
  await open(page,site)
  await open(panel,panelUrl)
  assert.deepEqual(downloads,[])
  assert.equal(await hasFiles(panel),true)
  console.log('An existing page download was imported with no network requests.')
  await page.selectOption('#language','ru')
  await selected(panel,'blood','ru')
  await panel.selectOption('#language','uk')
  await selected(page,'blood','uk')
  await panel.goto('about:blank')
  await page.selectOption('#language','en')
  await page.frames().find(f=>f.url().endsWith('/models.html')).waitForFunction(
    ()=>JSON.parse(localStorage.getItem('tell-selection'))?.language==='en')
  await open(panel,panelUrl)
  await selected(panel,'blood','en')
  await page.goto('about:blank')
  await panel.selectOption('#language','ru')
  await page.addInitScript(()=>{
    if (window === top && location.origin === 'https://kuip.github.io') {
      localStorage.setItem('tell-selection',JSON.stringify({engine:'parakeet',language:'en'}))
    }
  })
  await open(page,site)
  await selected(page,'blood','ru')
  assert.deepEqual(downloads,[])
  console.log('Language synced in both directions while open and after reopening.')
  if(process.env.TELL_TEST_GGUF){
    // Seed a real chunked pack without copying it through Playwright's JSON protocol.
    const file=await panel.evaluate(async()=>{
      const {ggufFor}=await import('./runtime/engine/catalog.js')
      const input=document.createElement('input')
      input.type='file'
      document.body.append(input)
      return ggufFor('parakeet').file
    })
    await panel.locator('input[type=file]').setInputFiles(join(process.env.TELL_TEST_GGUF,file))
    await panel.evaluate(async()=>{
      const {readBytes,stored}=await import('./runtime/engine/models.js')
      const {ggufFor}=await import('./runtime/engine/catalog.js')
      const pack=ggufFor('parakeet')
      await readBytes(pack,new AbortController().signal,()=>{},document.querySelector('input[type=file]').files[0])
      if(!await stored(pack))throw Error('Parakeet file could not be cached')
    })
    await page.selectOption('#engine','parakeet')
    await selected(panel,'parakeet','en')
    assert.ok(await panel.isDisabled('#language'))
    await page.waitForFunction(()=>document.getElementById('status').textContent.includes('Model ready'))
    await panel.waitForFunction(()=>document.getElementById('status').textContent.includes('Model ready'))
    await panel.selectOption('#engine','blood')
    await selected(page,'blood','ru')
    assert.ok(await page.isEnabled('#language'))
    assert.deepEqual(downloads,[])
    console.log('Engine synced in both directions and restored the language after automatic detection.')
  }
} finally {await context.close()}
