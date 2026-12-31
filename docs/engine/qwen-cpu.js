import {collect} from './decoder.js'

// The compact GGUF blocks have the same group-relative addresses as
// WebGPU. Copy them only if CPU inference is actually needed.
export function qwenCPU(x,model,buffer){
  const memory=x.memory
  x.tables()
  const start=memory.buffer.byteLength
  const size=model.groups.reduce((n,g)=>n+g.size,0)
  const arena=start+size
  memory.grow(Math.ceil((size+128*1024*1024)/65536))
  const bytes=new Uint8Array(memory.buffer)
  const scratch=new Float32Array(memory.buffer,arena)
  let cursor=start
  const groups=model.groups.map(group=>{
    const base=cursor
    for(const t of group.items) bytes.set(new Uint8Array(buffer,t.offset,t.size),base+t.word*4)
    cursor+=group.size
    return base
  })
  const ptr=i=>arena+4*i
  return (input,graph)=>{
    const {state,init,head,step,limit,prefix}=graph
    if(graph.peak>scratch.length || prefix>160 || prefix+limit>512) throw Error('Outside Qwen WASM bounds')
    scratch.set(input)
    const result=new Uint32Array(limit+2)
    let q,k
    function execute(jobs){
      for(const [group,op,rows,,args] of jobs){
        const [a,b,c,d,e,f,g,h,i]=args
        const base=groups[group], w=j=>j===0xffffffff?0:base+4*j
        switch(op){
          case 'conv_first': x.conv_first(ptr(a),ptr(b),c,w(d),w(e)); break
          case 'patches': x.patches(ptr(a),ptr(b),c,d); break
          case 'channels': x.channels(ptr(a),ptr(b),c); break
          case 'position': x.position(ptr(a),b); break
          case 'mm1': case 'mm8': case 'mm12':
            x.matrix(ptr(a),w(b),ptr(c),d,e,f,w(g),h,i,Number(op.slice(2)))
            break
          case 'mv12': x.matrix(ptr(a),w(b),ptr(c),1,args[14],d,w(e),f,g===2?3:g,12); break
          case 'norm': x.norm(ptr(a),ptr(b),c,w(d),w(e),rows); break
          // Fuse score calculation, softmax and application on the CPU.
          case 'scores': q=ptr(a); k=ptr(b); break
          case 'softmax': break
          case 'apply_attention': x.encode_attention(q,k,ptr(b),ptr(c),d); break
          case 'qwen_embed':
            for(let j=0;j<e;j++){
              const pos=e===1?state[0]:j
              if(pos>=9 && pos<9+d) scratch.copyWithin(a+j*1024,c+(pos-9)*1024,c+(pos-8)*1024)
              else x.embed(ptr(a+j*1024),w(b),state[8+pos])
            }
            break
          case 'qwen_cache': x.cache(ptr(a),ptr(b),ptr(c),ptr(d),ptr(e),f,state[0]); break
          case 'qwen_attention': x.decode_attention(ptr(a),ptr(b),ptr(c),ptr(d),e,state[0]); break
          case 'candidates': break
          case 'choose': {
            const token=x.best(ptr(a),b)
            if(token===151643 || token===151645) state[1]=1
            else {
              state[8+prefix+state[2]++]=token
              state[0]++
            }
            break
          }
          default: throw Error('Unknown Qwen operation '+op)
        }
      }
    }
    execute(init)
    for(let j=0;j<limit;j++){
      if(j) execute(step)
      execute(head)
      if(collect(graph,state,result,result[0])) break
    }
    return result.subarray(2,2+result[0])
  }
}
