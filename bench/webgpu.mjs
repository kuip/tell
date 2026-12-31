// Local headless Chrome, no microphone or external service. Same PCM and model for both paths.
import {createReadStream, readFileSync,statSync} from 'node:fs'
import {createServer} from 'node:http'
import {randomUUID} from 'node:crypto'
import {gunzipSync} from 'node:zlib'
import {basename} from 'node:path'
const {chromium}=await import(process.env.TELL_PLAYWRIGHT || 'playwright')
const [model,vad,language,...clips]=process.argv.slice(2)
if(!clips.length) throw Error('Expected model, detector, language, and one or more raw PCM files')
const fault=process.env.TELL_GPU_FAULT
const backends=(process.env.BACKENDS||'wasm,gpu').split(',')
if(backends.some(b=>!['wasm','encoder','gpu'].includes(b))) throw Error('Unknown speech backend')
// Stream large GGUF files over loopback. Sending a 735 MB file through
// Playwright's base64 route fulfillment exceeds the string size limit.
const key='/'+randomUUID()
const server=createServer((req,res)=>{
  if(req.url!==key || req.method!=='GET'){res.writeHead(404).end();return}
  res.writeHead(200,{'Content-Length':statSync(model).size,'Cache-Control':'no-store'})
  createReadStream(model).pipe(res)
})
await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
try {
  // Isolate the two WASM heaps, GPU contexts and model transfers.
  for(const backend of backends){
    const browser=await chromium.launch({channel:process.env.TELL_CHANNEL || 'chrome',args:['--enable-gpu']})
    try { await run(browser,backend) } finally { await browser.close() }
  }
} finally { server.close() }

async function run(browser,backend){
  const page=await browser.newPage()
  page.setDefaultTimeout(0)
  page.on('console',m=>console.log(m.text()))
  const files=new Map([['/model',model],['/vad',vad],...clips.map((file,i)=>['/clip'+i,file])])
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname
    if(path===key) return route.continue()
    if(path==='/') return route.fulfill({contentType:'text/html',body:'Tell benchmark'})
    if(fault==='setup' && path.endsWith('.wgsl')) return route.abort()
    if(fault==='decoder' && path==='/engine/gguf-gpu.js'){
      const code=readFileSync('docs'+path,'utf8').replace('stats.batches++',
        'stats.batches++; if(stats.batches===1) device.destroy()')
      return route.fulfill({body:code,contentType:'text/javascript'})
    }
    if(fault==='loss' && ['/engine/webgpu.js','/engine/gguf-gpu.js'].includes(path)){
      const code=readFileSync('docs'+path,'utf8').replace('if(failure) throw failure',
        'if(stats.passes===1) device.destroy(); if(failure) throw failure')
      return route.fulfill({body:code,contentType:'text/javascript'})
    }
    if(files.has(path)){
      const data=readFileSync(files.get(path))
      return route.fulfill({body:data[0]===31 && data[1]===139 ? gunzipSync(data) : data})
    }
    if(!/^\/(engine|core|vendor\/blood-stt)\/[\w.-]+$/.test(path)) return route.abort()
    return route.fulfill({path:'docs'+path,contentType:path.endsWith('.js')?'text/javascript':'application/octet-stream'})
  })
  await page.goto('http://127.0.0.1:'+server.address().port+'/')
  console.log('Chrome',browser.version(),basename(model),language)
  await page.evaluate(async ({language,names,runs,compare,backend,pace,live,fault,modelPath})=>{
    const {bloodFile,hasDot}=await import('/engine/runtimes.js')
    const read=async path=>(await fetch(path)).arrayBuffer()
    const vad=await read('/vad')
    const clips=await Promise.all(names.map(async (_,i)=>Float32Array.from(new Int16Array(await read('/clip'+i)),v=>v/32768)))
    const now=()=>performance.now()
    const model=await read(modelPath)
    const {ggufPacks}=await import('/engine/catalog.js')
    const engine=ggufPacks.find(p=>p.size===model.byteLength)?.engine
    const start=now()
    const worker=new Worker('/engine/worker.js',{type:'module'})
    let updates,resolve,reject
    const next=()=>new Promise((yes,no)=>{resolve=yes;reject=no})
    worker.onerror=e=>reject(Error(e.message))
    worker.onmessage=({data})=>{
      if(data.type==='error') reject(Error(data.message))
      else if(data.type==='partial') { if(data.text) updates.push([now(),data.text]) }
      else resolve(data)
    }
    worker.postMessage({type:'load',engine,model,vad,backend,live},[model])
    const loaded=await next()
    if(!!loaded.gpu!==(backend!=='wasm' && fault!=='setup')) throw Error('Unexpected backend '+JSON.stringify(loaded))
    if(loaded.gpu?.encoder && !!loaded.gpu.decoder!==(backend==='gpu')) throw Error('Unexpected decoder')
    console.log(loaded.gpu ? (loaded.gpu.decoder?'WebGPU decoder':'WebGPU encoder') : engine==='qwen'?(hasDot?'qwen-dot.wasm':'qwen.wasm'):bloodFile(),'load ms',Math.round(now()-start),JSON.stringify(loaded.gpu))
    let recording=0, lastPasses=0, lastBatches=0
    for(const [i,clip] of clips.entries()){
      // In comparison mode the first clip is timed. Score every remaining
      // transcript once, including empty results on very short clips.
      const scoring=compare && i>0
      const values=[]
      for(let r=0;r<=(scoring ? 0 : runs);r++){
        updates=[]
        worker.postMessage({type:'start',language,recording:++recording})
        const begin=now()
        for(let j=0;j<clip.length;j+=640){
          const chunk=clip.slice(j,j+640)
          const target=begin+(j+chunk.length)/16
          if(pace && r) while(target-now()>0.5) await new Promise(ok=>setTimeout(ok,target-now()))
          worker.postMessage({type:'audio',chunk,captured:performance.timeOrigin+now()},[chunk.buffer])
        }
        const stop=now()
        worker.postMessage({type:'stop'})
        const {text,gpu}=await next()
        const end=now()
        if(backend!=='wasm' && !fault && !gpu) throw Error('Unexpected GPU fallback')
        if((!scoring || text) && backend!=='wasm' && (fault ? !!gpu : !(gpu?.passes>lastPasses))) throw Error('Unexpected GPU state after recording')
        if((!scoring || text) && loaded.gpu?.decoder && !fault && !(gpu?.batches>lastBatches)) throw Error('Decoder did not run')
        lastBatches=gpu?.batches??0
        lastPasses=gpu?.passes??0
        const row={elapsed:end-begin,first:updates.length ? updates[0][0]-begin : null,updates:updates.filter(([t])=>t<stop).length,
          stop:end-stop,text}
        if(r && live && pace && !fault && !row.updates) throw Error('No live previews '+JSON.stringify(row))
        if(!text && !scoring) throw Error('No recognition '+JSON.stringify(row))
        if(r) values.push(row)
        else console.log('warmup',names[i],JSON.stringify(row),JSON.stringify(gpu))
      }
      if(values.length){
        const result={}
        for(const key of ['elapsed','first','updates','stop']){
          const times=values.map(v=>v[key]).sort((a,b)=>a-b)
          result[key]=times.includes(null) ? null : Math.round(times[Math.floor(times.length/2)])
        }
        result.transcripts=[...new Set(values.map(v=>v.text))]
        console.log(names[i],JSON.stringify(result))
      }
    }
    worker.terminate()
  },{language,fault,modelPath:model.endsWith('.gguf')?key:'/model',names:clips.map(f=>basename(f)),runs:Number(process.env.RUNS??3),compare:process.env.COMPARE==='1',
    backend,pace:process.env.PACE!=='0',live:process.env.LIVE!=='0'})
}
