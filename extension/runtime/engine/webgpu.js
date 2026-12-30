// Dedicated worker only. One queue submission per full-context pass. JSPI
// suspends the WASM caller until the GPU has returned its encoder rows.
import {readZipformer,encode,search,unpack} from './zipformer.js'

export async function createGPU(buffer) {
  const adapter=await navigator.gpu.requestAdapter()
  if(!adapter || adapter.info?.isFallbackAdapter) throw Error('No hardware WebGPU adapter')
  const model=readZipformer(buffer)
  if(typeof Float16Array==='undefined') throw Error('Half precision scales unavailable')
  const bytes=model.size*4
  const device=await adapter.requestDevice({requiredLimits:{
    maxStorageBufferBindingSize:bytes,maxBufferSize:Math.max(bytes,268435456)
  }})
  try { return await setup(model,device,adapter.info) }
  catch(error) { device.destroy(); throw error }
}

async function setup(model,device,info) {
  const {STORAGE,COPY_DST,COPY_SRC,MAP_READ,UNIFORM}=GPUBufferUsage
  const make=(size,usage,mappedAtCreation=false)=>device.createBuffer({size,usage,mappedAtCreation})
  let failure
  device.lost.then(reason=>{failure=Error(reason.message || 'GPU lost')})
  device.addEventListener('uncapturederror',event=>{failure=event.error})
  device.pushErrorScope('validation')
  device.pushErrorScope('out-of-memory')
  const response=await fetch(new URL('./zipformer.wgsl',import.meta.url))
  if(!response.ok) throw Error('Cannot load TinyASR kernels')
  let code=await response.text()
  if(model.beam) {
    const decoder=await fetch(new URL('./rnnt.wgsl',import.meta.url))
    if(!decoder.ok) throw Error('Cannot load TinyASR beam kernels')
    code+='\n'+await decoder.text()
  }
  const module=device.createShaderModule({code})
  const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error')
  if(errors.length) throw Error(errors.map(m=>m.lineNum+': '+m.message).join('\n'))
  const layout=device.createBindGroupLayout({entries:['read-only-storage','storage','uniform'].map((type,binding)=>({
    binding,visibility:GPUShaderStage.COMPUTE,buffer:{type,hasDynamicOffset:binding===2}
  }))})
  const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]})
  const pipes={}
  const compiling=Array.from(code.matchAll(/@compute\s+@workgroup_size\([^)]+\)\s+fn (\w+)/g),async ([,entryPoint])=>{
    pipes[entryPoint]=await device.createComputePipelineAsync({layout:pipelineLayout,compute:{module,entryPoint}})
  })
  const weights=make(model.size*4,STORAGE,true)
  model.fill(new Float32Array(weights.getMappedRange()))
  weights.unmap()
  const args=new Uint32Array(64*4096)
  const uniforms=make(args.byteLength,UNIFORM|COPY_DST)
  const seed=make(65536,COPY_SRC|COPY_DST)
  const readback=make(800*521*4,MAP_READ|COPY_DST)
  let scratch,group
  await Promise.all(compiling)
  const oom=await device.popErrorScope(), invalid=await device.popErrorScope()
  if(oom || invalid || failure) throw oom || invalid || failure
  const stats={vendor:info?.vendor,architecture:info?.architecture,passes:0,searches:0,weights:model.size*4}
  async function run(input,ids,rows,tokens,lang) {
    if(failure) throw failure
    const jobs=[]
    function dispatch(name,x,y,params){
      const index=jobs.length*64
      args.set(params,index)
      jobs.push([pipes[name],x,y,index*4])
    }
    const {frames,peak}=encode(model,input.length/80,lang,dispatch)
    const length=frames*512
    if(ids.length>8192 || lang>=model.cfg.n_langs) throw Error('Unsupported vocabulary')
    const beamStart=jobs.length*256
    const beam=model.beam && tokens.length>1 ? search(model,frames,ids,dispatch) : null
    const output=length+(beam?.count ?? 0)
    if(length>rows.length || frames>800 || (beam && tokens.length<2+2*frames)) throw Error('Invalid encoder size')
    device.pushErrorScope('validation')
    device.pushErrorScope('out-of-memory')
    if(!scratch || peak*4>scratch.size){
      scratch?.destroy()
      const size=Math.max(16*1024*1024,2**Math.ceil(Math.log2(peak*4)))
      scratch=make(size,STORAGE|COPY_SRC|COPY_DST)
      group=device.createBindGroup({layout,entries:[
        {binding:0,resource:{buffer:weights}},
        {binding:1,resource:{buffer:scratch}},
        {binding:2,resource:{buffer:uniforms,size:64}}
      ]})
      stats.scratch=size
    }
    const cmd=device.createCommandEncoder()
    let pass=cmd.beginComputePass()
    for(const [pipe,x,y,offset] of jobs){
      // Seed the beam only after the encoder releases its scratch space.
      if(beam && offset===beamStart){
        pass.end()
        device.queue.writeBuffer(seed,0,beam.initial)
        cmd.copyBufferToBuffer(seed,0,scratch,length*4,beam.initial.byteLength)
        pass=cmd.beginComputePass()
      }
      pass.setPipeline(pipe)
      pass.setBindGroup(0,group,[offset])
      pass.dispatchWorkgroups(x,y)
    }
    pass.end()
    cmd.copyBufferToBuffer(scratch,0,readback,0,output*4)
    device.queue.writeBuffer(scratch,0,input)
    device.queue.writeBuffer(uniforms,0,args,0,jobs.length*64)
    device.queue.submit([cmd.finish()])
    const [memory,validation]=await Promise.all([device.popErrorScope(),device.popErrorScope()])
    if(memory || validation) throw memory || validation
    await readback.mapAsync(GPUMapMode.READ,0,output*4)
    try {
      if(failure) throw failure
      const data=new Float32Array(readback.getMappedRange(0,output*4))
      rows.set(data.subarray(0,length))
      if(!Number.isFinite(rows[0]) || !Number.isFinite(rows[length-1])) throw Error('Nonfinite GPU output')
      tokens[0]=frames
      if(beam){
        unpack(data.subarray(length),tokens,frames,ids)
        stats.searches++
      } else if(tokens.length>1) tokens[1]=0xffffffff
      stats.passes++
    } finally { readback.unmap() }
  }
  return {run,stats,destroy:()=>device.destroy()}
}
