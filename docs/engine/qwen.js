import {indexGGUF} from './gguf.js'
import {qwenGraph} from './qwen-graph.js'
import {runtime,hasDot} from './runtimes.js'
import {recoverable} from './recognition.js'

// Qwen byte-level BPE. Only the short language names vary in the
// prompt. Merge the lowest ranked pair first, including the space.
export function tokenizer(cfg){
  const tokens=cfg['qwen3-asr.tokenizer.tokens']
  const ids=new Map(tokens.map((s,i)=>[s,i]))
  const bytes=new Map()
  let offset=256
  for(let b=0;b<256;b++){
    const visible=b>=33 && b<=126 || b>=161 && b<=172 || b>=174
    bytes.set(String.fromCodePoint(visible?b:offset++),b)
  }
  const decoder=new TextDecoder()
  return {
    prompt(code){
      const i=cfg['general.languages'].indexOf(code)
      if(i<0) throw Error('Unsupported Qwen language')
      const name=[...'Ġ'+cfg['qwen3-asr.language_names'][i]]
      for(;;){
        let best=Infinity, at=-1
        for(let j=1;j<name.length;j++){
          const rank=ids.get(name[j-1]+name[j])
          if(rank<best){best=rank;at=j}
        }
        if(at===-1) break
        name.splice(at-1,2,name[at-1]+name[at])
      }
      return ['<|im_start|>','system','Ċ','<|im_end|>','Ċ','<|im_start|>','user','Ċ','<|audio_start|>',
        '<|audio_end|>','<|im_end|>','Ċ','<|im_start|>','assistant','Ċ','language',...name,'<asr_text>']
        .map(s=>{
          if(!ids.has(s)) throw Error('Missing prompt token')
          return ids.get(s)
        })
    },
    text(sequence){
      const out=[]
      for(const id of sequence){
        if(id>=151643) break
        for(const ch of tokens[id]) out.push(bytes.get(ch))
      }
      return decoder.decode(Uint8Array.from(out)).trim()
    }
  }
}

function detector(v,vad){
  const ptr=v.blood_alloc(vad.byteLength,16)
  new Uint8Array(v.memory.buffer,ptr,vad.byteLength).set(new Uint8Array(vad))
  const handle=v.tell_vad_load(ptr,vad.byteLength)
  if(!handle) throw Error('Cannot load speech detector')
  v.blood_free(ptr,vad.byteLength)
  const samples=v.blood_alloc(2048,16)
  return (pcm,reset)=>{
    new Float32Array(v.memory.buffer,samples,512).set(pcm)
    return v.tell_vad_chunk(handle,samples,512,reset)
  }
}

const max=128000 // eight seconds, the encoder's attention window
export function features(x,model,buffer){
  let end=x.__heap_base.value
  function reserve(n){const start=end;end+=n*4;return start}
  const pcm=reserve(max), mel=reserve(800*128), window=reserve(400), filters=reserve(201*128)
  x.memory.grow(Math.ceil((end-x.memory.buffer.byteLength)/65536))
  for(const [name,ptr] of [['window',window],['filterbank',filters]]){
    const t=model.tensors.get('frontend.'+name)
    new Uint8Array(x.memory.buffer,ptr,t.size).set(new Uint8Array(buffer,t.offset,t.size))
  }
  x.init(window)
  return samples=>{
    const n=Math.max(8000,samples.length)
    const data=new Float32Array(x.memory.buffer,pcm,n)
    data.set(samples)
    data.fill(0,samples.length)
    x.features(pcm,n,filters,mel)
    const frames=Math.floor(n/160)
    const padded=frames<=100?frames:Math.ceil(frames/100)*100
    const input=new Float32Array(x.memory.buffer,mel,padded*128)
    input.fill(0,frames*128)
    return {frames,input}
  }
}

export function utterance(vad,decode,prompt,partial,live,gpu){
  const pcm=new Float32Array(max+640)
  let length,checked,voice,quiet,next,previous,settled,ids
  function clear(){
    length=checked=quiet=0
    voice=false
    next=10240
  }
  function detect(){
    while(checked+512<=length){
      const p=vad(pcm.subarray(checked,checked+512),checked===0)
      checked+=512
      if(p>(voice && !quiet?0.35:0.5)){voice=true;quiet=0}
      else quiet++
    }
  }
  function publish(text){
    if(text && text!==previous) partial(text)
    previous=text
  }
  const append=text=>[settled,text].filter(Boolean).join(' ')
  return {
    start(language){
      clear()
      ids=prompt(language)
      settled=previous=''
    },
    cancel(){clear();settled=previous=''},
    async push(chunk,allowDraft=true){
      if(chunk.length>640) throw Error('Expected at most 40 ms of audio.')
      pcm.set(chunk,length)
      length+=chunk.length
      detect()
      // Keep the detector state but discard prolonged leading silence.
      // A late command should cost no more than a short phrase.
      if(!voice && checked>=32000){
        pcm.copyWithin(0,checked-8192,length)
        length-=checked-8192
        checked=8192
      }
      if(length>=max || voice && quiet>=16){
        // In continuous speech cut at the quietest recent 32 ms boundary.
        let cut=length
        if(length>=max){
          cut=max
          let best=Infinity
          for(let i=max-8000;i<=max-512;i+=512){
            let energy=0
            for(let j=i;j<i+512;j++) energy+=pcm[j]*pcm[j]
            if(energy<best){best=energy;cut=i+256}
          }
        }
        if(voice) settled=append(await decode(pcm.subarray(0,cut),ids))
        const remaining=length-cut
        pcm.copyWithin(0,cut,length)
        clear()
        length=remaining
        // Stop may follow the split immediately, before any more frames.
        detect()
        publish(settled)
      }else if(live && allowDraft && voice && length>=next){
        const begin=performance.now()
        publish(append(await decode(pcm.subarray(0,length),ids)))
        const cost=performance.now()-begin
        next=length+16*Math.max(gpu?320:800,cost*(cost>=1000?3:2))
      }
    },
    async finish(){
      const text=voice?append(await decode(pcm.subarray(0,length),ids)):settled
      clear()
      settled=previous=''
      return text
    }
  }
}

async function read(path){
  const response=await fetch(new URL(path,import.meta.url))
  if(!response.ok) throw Error('Cannot load Qwen runtime')
  return response.arrayBuffer()
}

export async function qwen(data,partial,readFile=read){
  const {model:buffer,vad,backend,live=true}=data
  const model=indexGGUF(buffer,true)
  const tokens=tokenizer(model.cfg)
  const [kernels,voice]=await Promise.all([readFile(hasDot && !data.portable?'./qwen-dot.wasm':'./qwen.wasm'),readFile('../vendor/blood-stt/vad.wasm')])
  const {instance}=await WebAssembly.instantiate(kernels,{math:Math})
  const x=instance.exports
  const extract=features(x,model,buffer)
  const detect=detector(await runtime(voice),vad)
  function session(run,emit,gpu){
    return utterance(detect,async (samples,ids)=>{
      const {frames,input}=extract(samples)
      const graph=qwenGraph(model,frames,ids)
      return tokens.text(await run(input,graph))
    },tokens.prompt,emit,live,gpu)
  }
  async function cpu(emit){
    const {qwenCPU}=await import('./qwen-cpu.js')
    const decoder=session(qwenCPU(x,model,buffer),emit,false)
    decoder.memory=x.memory
    return decoder
  }
  if(backend!=='wasm' && navigator.gpu){
    let gpu
    try{
      const {createGPU}=await import('./gguf-gpu.js')
      gpu=await createGPU(buffer,true,{model,example:qwenGraph(model,100,tokens.prompt('en'))})
      const run=async (input,graph)=>{
        const result=new Uint32Array(2+graph.limit)
        await gpu.run(input,graph,result)
        return result.subarray(2,2+result[0])
      }
      return recoverable(session(run,partial,true),gpu,cpu,partial)
    }catch(error){
      gpu?.destroy()
      console.warn('Qwen WebGPU unavailable. Using WASM.',error)
    }
  }
  return cpu(partial)
}
