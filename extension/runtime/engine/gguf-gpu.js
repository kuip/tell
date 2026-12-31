// Submit the encoder once, then decode in bounded batches. Inputs and
// caches stay on device. Any rejected pass triggers WASM replay.
import {decoderGraph,collect} from './decoder.js'
import {indexGGUF,encoderGraph} from './gguf.js'

export async function createGPU(buffer,decode=true,qwen) {
  const adapter=await navigator.gpu.requestAdapter()
  if(!adapter || adapter.info?.isFallbackAdapter) throw Error('No hardware WebGPU adapter')
  const model=qwen?.model??indexGGUF(buffer,decode)
  const subgroup=decode && adapter.features.has('subgroups') && adapter.info?.subgroupMinSize>=32
  const device=await adapter.requestDevice({requiredFeatures:subgroup?['subgroups']:[]})
  try { return await setup(device,adapter.info,model,buffer,decode,qwen) }
  catch(error) { device.destroy(); throw error }
}

async function setup(device,info,model,buffer,decode,qwen) {
  let failure
  device.lost.then(reason=>{failure=Error(reason.message || 'Device lost')})
  device.addEventListener('uncapturederror',e=>{failure=e.error})
  function begin(){
    device.pushErrorScope('validation')
    device.pushErrorScope('out-of-memory')
  }
  async function check(){
    const [oom,invalid]=await Promise.all([device.popErrorScope(),device.popErrorScope()])
    if(oom || invalid || failure) throw oom || invalid || failure
  }
  const response=await fetch(new URL('./gguf.wgsl',import.meta.url))
  if(!response.ok) throw Error('Missing GGUF shaders')
  let code=await response.text()
  if(decode){
    const extra=await fetch(new URL('./decoder.wgsl',import.meta.url))
    if(!extra.ok) throw Error('Missing decoder shaders')
    code+='\n'+await extra.text()
  }
  if(qwen){
    const extra=await fetch(new URL('./qwen.wgsl',import.meta.url))
    if(!extra.ok) throw Error('Missing Qwen shaders')
    code+='\n'+await extra.text()
  }
  if(decode){
    // Each matrix row uses exactly 32 threads. Only replace the portable
    // reduction when the whole workgroup fits in one hardware subgroup.
    if(device.features.has('subgroups')){
      code='enable subgroups;\n'+code+'\nfn row_sum(v:f32,l:u32)->f32{return subgroupAdd(v);}'
    }else code+='\nfn row_sum(v:f32,l:u32)->f32{return portable_sum(v,l);}'
  }
  begin()
  const module=device.createShaderModule({code})
  const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error')
  if(errors.length) throw Error(errors.map(m=>m.lineNum+' '+m.message).join('\n'))
  const bindings=['read-only-storage','storage','uniform']
  if(decode) bindings.push('storage')
  const layout=device.createBindGroupLayout({entries:bindings.map((type,binding)=>({
    binding,visibility:GPUShaderStage.COMPUTE,buffer:{type,hasDynamicOffset:binding===2}
  }))})
  const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]})
  const names=new Set()
  if(!qwen) encoderGraph(model,80,(_,name)=>names.add(name))
  if(decode){
    const g=qwen?.example??decoderGraph(model,10,model.arch==='parakeet'?[]:[1])
    for(const [,name] of [...g.init,...g.step,...g.head,...g.advance]) names.add(name)
  }
  const pipes=new Map()
  await Promise.all([...names].map(async name=>{
    const mm=/^m[mv]/.test(name)
    const compute={module,entryPoint:mm?name.slice(0,2):name}
    if(mm) compute.constants={format:Number(name.slice(2))}
    pipes.set(name,await device.createComputePipelineAsync({layout:pipelineLayout,compute}))
  }))
  const {STORAGE,COPY_SRC,COPY_DST,UNIFORM,MAP_READ}=GPUBufferUsage
  const make=(size,usage,mappedAtCreation=false)=>device.createBuffer({size,usage,mappedAtCreation})
  const weights=model.groups.map(({size,items})=>{
    const gpu=make(size,STORAGE,true)
    const target=new Uint8Array(gpu.getMappedRange())
    for(const t of items) target.set(new Uint8Array(buffer,t.offset,t.size),t.word*4)
    gpu.unmap()
    return gpu
  })
  const sequence=decode?make(256*1024,STORAGE|COPY_SRC|COPY_DST):null
  const params=new Uint32Array(1536*64)
  const uniforms=make(params.byteLength,UNIFORM|COPY_DST)
  const readback=make(4*1024*1024,COPY_DST|MAP_READ)
  await check()
  const stats={vendor:info?.vendor,architecture:info?.architecture,encoder:model.arch,
    weights:weights.reduce((total,b)=>total+b.size,0),passes:0}
  if(decode){
    stats.decoder=model.arch
    stats.batches=0
    stats.subgroups=device.features.has('subgroups')
  }
  let scratch,groups
  async function run(input,ids,rows,result,prepared) {
    if(failure) throw failure
    const frames=input.length/model.bins
    if(!Number.isInteger(frames) || !frames || (!decode && ids.length)) throw Error('Invalid GGUF features')
    let offset=0
    function job([group,name,n,m,args,z=1]){
      const pos=offset
      params.fill(0,pos,pos+16)
      params.set(args,pos)
      offset+=64
      if(n>65535 && m===1){m=Math.ceil(n/65535); n=65535}
      return [group,pipes.get(name),n,m,pos*4,z]
    }
    const jobs=[]
    const enc=prepared?{peak:0}:encoderGraph(model,frames,(...args)=>jobs.push(job(args)))
    const graph=prepared??(decode?decoderGraph(model,enc.output/model.d,ids):null)
    const peak=Math.max(enc.peak,graph?.peak??0)
    const bytes=(graph?graph.words:enc.output)*4
    if((graph ? rows.length || result.length!==2+graph.limit*(graph.tdt?2:1) : rows.length!==enc.output)
       || bytes>readback.size || peak*4>device.limits.maxStorageBufferBindingSize)
      throw Error('Outside GPU inference bounds')
    begin()
    if(!scratch || peak*4>scratch.size){
      scratch?.destroy()
      const size=Math.max(8*1024*1024,2**Math.ceil(Math.log2(peak*4)))
      scratch=make(size,STORAGE|COPY_SRC|COPY_DST)
      groups=weights.map(weight=>device.createBindGroup({layout,entries:[
        {binding:0,resource:{buffer:weight}},
        {binding:1,resource:{buffer:scratch}},
        {binding:2,resource:{buffer:uniforms,size:64}},
        ...(decode?[{binding:3,resource:{buffer:sequence}}]:[])
      ]}))
      stats.scratch=size
    }
    let step,head
    if(graph){
      device.queue.writeBuffer(sequence,0,graph.state)
      jobs.push(...graph.init.map(job))
      step=graph.step.map(job)
      head=graph.head.map(job)
      const advance=graph.advance.map(job)
      for(let i=0;i<ids.length-1;i++){
        jobs.push(...step,...(model.whisper && i===0 && !ids[1]?head:advance))
      }
    }
    device.queue.writeBuffer(scratch,0,input)
    device.queue.writeBuffer(uniforms,0,params,0,offset)
    // Reuse the step uniforms across tokens, and only map the small
    // sequence buffer between batches. EOS is checked on the device.
    let finished=false
    const batch=qwen?3:graph?.tdt?16:6
    for(let i=0;i<(graph?.limit??1) && !finished;i+=batch){
      if(i) begin()
      const encoder=device.createCommandEncoder()
      const pass=encoder.beginComputePass()
      let lastPipeline
      function dispatch(commands){
        for(const [group,pipe,n,m,pos,z] of commands){
          if(pipe!==lastPipeline){pass.setPipeline(pipe);lastPipeline=pipe}
          pass.setBindGroup(0,groups[group],[pos])
          pass.dispatchWorkgroups(n,m,z)
        }
      }
      if(!i) dispatch(jobs)
      if(graph){
        for(let j=0;j<batch && i+j<graph.limit;j++){
          if(!qwen || i+j>0) dispatch(step)
          dispatch(head)
        }
      }
      pass.end()
      encoder.copyBufferToBuffer(sequence??scratch,0,readback,0,bytes)
      device.queue.submit([encoder.finish()])
      await check()
      await readback.mapAsync(GPUMapMode.READ,0,bytes)
      try{
        if(failure) throw failure
        const mapped=readback.getMappedRange(0,bytes)
        if(graph){
          finished=collect(graph,new Uint32Array(mapped),result,result[0])
          stats.batches++
        }else{
          const data=new Float32Array(mapped)
          for(let i=0;i<data.length;i++) if(!Number.isFinite(data[i])) throw Error('Invalid encoder result')
          rows.set(data)
          finished=true
        }
      } finally { readback.unmap() }
    }
    if(!finished) throw Error('Decoder exceeded step limit')
    stats.passes++
  }
  // The Blood bridge also passes a language index as a fifth argument.
  // Only Qwen supplies its own prefilled graph.
  return {
    run:qwen ? (input,graph,result)=>run(input,[],[],result,graph)
             : (input,ids,rows,result)=>run(input,ids,rows,result),
    stats,destroy:()=>device.destroy()
  }
}
