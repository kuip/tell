// Read just the GGUF index. Keep encoder matrices in their original GGML
// blocks. The pinned weights are verified by models.js before worker startup.
const formats = new Map([[0,[1,4]], [1,[1,2]], [8,[32,34]], [12,[256,144]], [13,[256,176]], [14,[256,210]]])
const none = 0xffffffff
export function indexGGUF(buffer,decode=false) {
  const data = new DataView(buffer)
  const text = new TextDecoder()
  let at = 0
  function u32() { at+=4; return data.getUint32(at-4,true) }
  function u64() {
    at+=8
    const value = Number(data.getBigUint64(at-8,true))
    if (!Number.isSafeInteger(value)) throw Error('Oversized GGUF field')
    return value
  }
  function str() {
    const size = u64()
    at += size
    return text.decode(new Uint8Array(buffer,at-size,size))
  }
  function value(kind,key) {
    if (kind===8) return str()
    if (kind===9) {
      const type=u32(), count=u64()
      if(type===9 || count>10000000) throw Error('Unsupported GGUF metadata')
      const list=(['qwen3-asr.tokenizer.tokens','qwen3-asr.language_names','general.languages'].includes(key) || key?.endsWith('suppress_tokens')) ? [] : null
      for(let i=0;i<count;i++){
        const item=value(type)
        if(list) list.push(item)
      }
      return list
    }
    const getter=['Uint8','Int8','Uint16','Int16','Uint32','Int32','Float32','Uint8',,, 'BigUint64','BigInt64','Float64'][kind]
    if(!getter) throw Error('Unknown metadata type')
    const v=Number(data['get'+getter](at,true))
    at += [1,1,2,2,4,4,4,1,,,8,8,8][kind]
    return v
  }
  if(u32()!==0x46554747 || u32()!==3) throw Error('Expected GGUF v3')
  const count=u64(), pairs=u64(), cfg=Object.create(null)
  for(let i=0;i<pairs;i++){
    const key=str()
    cfg[key]=value(u32(),key)
  }
  const arch=cfg['general.architecture']
  const qwen=arch==='qwen3-asr'
  const field=key=>cfg['stt.'+arch+'.encoder.'+key]
  const d=qwen?cfg['qwen3-asr.encoder.d_model']:field('d_model')
  const layers=qwen?cfg['qwen3-asr.encoder.num_layers']:field('n_layers')
  const heads=qwen?cfg['qwen3-asr.encoder.num_heads']:field('n_heads')
  const whisper=arch==='whisper', rotary=arch==='cohere_v2'
  const bins=cfg[qwen?'qwen3-asr.frontend.n_mels':'stt.frontend.num_mels']
  const supported=['whisper/512/6','canary/512/17','canary/1024/32','cohere_v2/768/24','parakeet/1024/24']
  if(qwen){
    if(!decode || d!==896 || layers!==18 || heads!==14 || bins!==128 ||
       cfg['qwen3-asr.decoder.num_hidden_layers']!==28 || cfg['qwen3-asr.decoder.vocab_size']!==151936 ||
       cfg['qwen3-asr.tokenizer.tokens']?.length!==151705) throw Error('Unsupported Qwen3-ASR model')
  }else if(!supported.includes([arch,d,layers].join('/')) || heads!==8 || bins!==(whisper?80:128) ||
     (!whisper && (field('subsampling_channels')!==256 || field('conv_kernel')!==9 ||
      field('subsampling_factor')!==8 || field('xscaling')))) throw Error('Unsupported GGUF encoder')
  // One binding per layer works even at the WebGPU minimum binding limit.
  const groups=Array.from({length:layers+1},()=>({size:0,items:[]}))
  const decoderGroup=groups.length
  if(decode){
    const n=qwen?28:arch==='parakeet'?0:cfg['stt.'+arch+'.decoder.n_layers']
    if(!qwen && ![0,4,6,8].includes(n)) throw Error('Unsupported decoder depth')
    for(let i=0;i<=n;i++) groups.push({size:0,items:[]})
  }
  const tensors=new Map()
  for(let i=0;i<count;i++){
    const name=str(), rank=u32()
    if(rank>4) throw Error('Unsupported tensor rank')
    const dims=Array.from({length:rank},u64)
    const kind=u32(), offset=u64()
    const encoder=qwen?!name.startsWith('dec.'):name.startsWith('enc.') && !name.startsWith('enc.proj.')
    if(!encoder && !(decode && /^(dec|pred|joint|enc\.proj|enc_dec_proj)\./.test(name))) continue
    const layer=name.match(/^(?:enc|dec)\.(?:blocks|layer|blk)\.(\d+)\./)
    const group=(encoder?0:decoderGroup)+(layer?Number(layer[1])+1:0)
    const length=dims.reduce((a,b)=>a*b,1)
    const fmt=formats.get(kind)
    if(!fmt || !groups[group] || !length || length%fmt[0]) throw Error('Unsupported tensor '+name)
    const size=length/fmt[0]*fmt[1]
    const t={name,kind,offset,size,length,group,word:groups[group].size/4}
    groups[group].items.push(t)
    groups[group].size += Math.ceil(size/16)*16
    tensors.set(name,t)
  }
  const align=cfg['general.alignment']??32
  const base=Math.ceil(at/align)*align
  for(const t of tensors.values()){
    t.offset+=base
    if(t.offset+t.size>buffer.byteLength) throw Error('Truncated tensor '+t.name)
  }
  return {arch,qwen,d,layers,heads,bins,whisper,rotary,groups,tensors,cfg,decoderGroup}
}

// Attention projections share an input. Each dispatch plane gets its
// own packed matrix and optional bias, with consecutive output slices.
export function projections(tensor,vec,keys,src,dst,d,rows,kv=d){
  const weights=keys.map((key,i)=>{
    const width=i?kv:d
    const w=tensor(key+'.weight',d*width)
    if(w.kind!==12) throw Error('Expected Q4_K attention projection')
    return [w.word,vec(key+'.bias',width,true)]
  })
  const [w,bias]=weights.shift()
  return rows
    ? ['mm12',d/32,Math.ceil(rows/32),[src,w,dst,rows,d,d,bias,0,0,none,...weights.flat()],keys.length]
    : ['mv12',d,keys.length,[src,w,dst,d,bias,0,0,0,d,kv,...weights.flat()]]
}

// Each instruction reads only one immutable weight group. All intermediate
// activations stay in the same scratch buffer until the final encoder rows.
export function encoderGraph(model,frames,emit) {
  const {d,layers,heads,bins,whisper,rotary,tensors}=model
  const t=Math.ceil(frames/(whisper?2:8)), width=t*d
  let group=0, top=0, peak=0
  function reserve(count) {
    const first=top
    top+=count
    peak=Math.max(peak,top)
    return first
  }
  function tensor(name,length) {
    const item=tensors.get(name)
    if(!item || item.group!==group || item.length!==length) throw Error('Unexpected GPU tensor '+name)
    return item
  }
  function vec(name,length,optional=false) {
    if(optional && !tensors.has(name)) return none
    const item=tensor(name,length)
    if(item.kind!==0) throw Error('Expected FP32 '+name)
    return item.word
  }
  function op(name,count,params) { emit(group,name,Math.ceil(count/128),1,params) }
  function mm(key,src,dst,m,k,n,act=0,add=0,extra=none) {
    const item=tensor(key+'.weight',k*n)
    const bias=vec(key+'.bias',n,true)
    emit(group,'mm'+item.kind,Math.ceil(n/32),Math.ceil(m/32),
      [src,item.word,dst,m,n,k,bias,act,add,extra])
  }
  function norm(name,src,dst,size=d,rows=t) {
    emit(group,'norm',rows,1,[src,dst,size,vec(name+'.weight',size),vec(name+'.bias',size,true)])
  }
  const audio=reserve(frames*bins)
  let x
  if(whisper){
    const col=reserve(t*3*d), first=reserve(frames*d)
    op('windows',frames*3*bins,[audio,col,frames,bins,1,frames])
    mm('enc.conv.0',col,first,frames,3*bins,d,1)
    op('windows',t*3*d,[first,col,frames,d,2,t])
    x=0
    mm('enc.conv.1',col,first,t,3*d,d,1,0,vec('enc.pos_emb.weight',1500*d))
    op('copy',width,[first,x,width])
  }else{
    const c=256, a=Math.ceil(frames/2), b=Math.ceil(a/2)
    const large=reserve(a*64*c), small=reserve(b*32*c)
    const pre='enc.pre_encode.conv.'
    const act=rotary?2:3
    op('subsample',a*64*c,[audio,large,frames,128,vec(pre+'0.weight',9*c),vec(pre+'0.bias',c),1,act])
    for(const [i,src,dst,rows,cols,outRows] of [[2,large,small,a,64,b],[5,large,small,b,32,t]]){
      op('subsample',outRows*cols/2*c,[src,dst,rows,cols,vec(pre+i+'.weight',9*c),vec(pre+i+'.bias',c),c,0])
      mm(pre+(i+1),dst,src,outRows*cols/2,c,c,act)
    }
    op('flatten',t*4096,[large,small,t*4096])
    x=0
    mm('enc.pre_encode.out',small,x,t,4096,d)
  }
  top=width
  const tmp=reserve(width), q=reserve(width), k=reserve(width), v=reserve(width)
  const scores=reserve(t*t*heads), hidden=reserve(width*4)
  const pos=reserve((2*t-1)*d), rel=reserve((2*t-1)*d)
  if(!whisper && !rotary) op('waves',(2*t-1)*d,[pos,t,d])
  for(let i=0;i<layers;i++){
    group=i+1
    const l='enc.blocks.'+i+'.'
    function ff(j) {
      const f=l+'ff'+j+'.'
      norm(l+'norm_ff'+j,x,tmp)
      if(rotary){
        mm(f+'gate_proj',tmp,hidden,t,d,3*d,2)
        mm(f+'up_proj',tmp,hidden,t,d,3*d,0,3)
        mm(f+'down_proj',hidden,x,t,3*d,d,0,2)
      }else{
        mm(f+'linear1',tmp,hidden,t,d,4*d,2)
        mm(f+'linear2',hidden,x,t,4*d,d,0,2)
      }
    }
    if(!whisper) ff(1)
    norm(l+'norm_attn',x,tmp)
    const attn=l+'attn.', linear=attn+(whisper?'':'linear_')
    emit(group,...projections(tensor,vec,[linear+'q',linear+'k',linear+'v'],tmp,q,d,t))
    let u=none, bias=none
    if(rotary){
      norm(attn+'q_norm',q,q,d/heads,t*heads)
      norm(attn+'k_norm',k,k,d/heads,t*heads)
      op('rotate',width/2,[q,k,d,d/heads,width/2])
    }else if(!whisper){
      mm(linear+'pos',pos,rel,2*t-1,d,d)
      u=vec(attn+'pos_bias_u',d)
      bias=vec(attn+'pos_bias_v',d)
    }
    op('scores',heads*t*t,[q,k,scores,t,d,d/heads,u,bias,rel,heads])
    emit(group,'softmax',heads*t,1,[scores,t])
    op('apply_attention',width,[scores,v,tmp,t,d,d/heads])
    mm(linear+'out',tmp,x,t,d,d,0,1)
    if(whisper){
      norm(l+'norm_ffn',x,tmp)
      mm(l+'ffn.fc1',tmp,hidden,t,d,4*d,1)
      mm(l+'ffn.fc2',hidden,x,t,4*d,d,0,1)
    }else{
      const conv=l+'conv.'
      norm(l+'norm_conv',x,tmp)
      mm(conv+'pointwise1',tmp,hidden,t,d,2*d)
      op('glu',width,[hidden,tmp,width,d])
      op('depthwise',width,[tmp,hidden,t,d,vec(conv+'depthwise.weight',9*d),
        vec(conv+'depthwise.bias',d,true),vec(conv+'bn.weight',d),vec(conv+'bn.bias',d),
        vec(conv+'bn.running_mean',d),vec(conv+'bn.running_var',d)])
      mm(conv+'pointwise2',hidden,x,t,d,d,0,1)
      ff(2)
      if(tensors.has(l+'norm_out.weight')) norm(l+'norm_out',x,x)
    }
  }
  group=0
  // Cohere applies its final RMS norm at the decoder projection.
  if(whisper) norm('enc.final_norm',x,x)
  return {peak,output:width}
}
