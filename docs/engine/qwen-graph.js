// Qwen3-ASR-0.6B, speech.cpp GGUF layout 1. Both backends execute these
// instructions. All offsets are in 32-bit words, relative to a weight
// group or the shared activation arena.
const none=0xffffffff
export function qwenGraph(model,frames,prompt) {
  if(!Number.isInteger(frames) || frames<1 || frames>800) throw Error('Invalid Qwen audio length')
  const chunks=Math.ceil(frames/100), chunk=Math.min(frames,100)
  const t=(chunks-1)*13+Math.ceil((frames-100*(chunks-1))/8)
  const prefix=prompt.length+t, limit=Math.min(192,24+2*t)
  const words=8+prefix+limit, state=new Uint32Array(words)
  state[0]=prefix-1
  state[3]=prefix
  state.set(prompt.slice(0,9),8)
  state.set(prompt.slice(9),8+9+t)
  const init=[],step=[],head=[]
  let jobs=init, group=0, top=0, peak=0
  function alloc(n){
    const a=top
    top+=Math.ceil(n/4)*4
    peak=Math.max(peak,top)
    return a
  }
  function weight(name,length,kind=0){
    const w=model.tensors.get(name)
    if(!w || w.group!==group || w.kind!==kind || w.length!==length) throw Error('Invalid Qwen tensor '+name)
    return w.word
  }
  function emit(op,n,args,y=1){jobs.push([group,op,n,y,args])}
  function map(op,n,args){emit(op,Math.ceil(n/128),args)}
  function matrix(key,a,b,m,k,n,kind,act=0,add=0) {
    const enc=group<model.decoderGroup
    const w=weight(key+(enc?'.weight':''),k*n,kind)
    const bias=enc && key!=='enc.conv_out'?weight(key+'.bias',n):none
    if(m===1 && !enc){
      // Split the tied 151936-row vocabulary across dispatch planes.
      emit('mv'+kind,Math.min(65535,n),[a,w,b,k,bias,act,add===3?2:add,0,0,0,0,0,0,0,n],Math.ceil(n/65535))
    }else emit('mm'+kind,n/32,[a,w,b,m,n,k,bias,act,add,none],Math.ceil(m/32))
  }
  function norm(key,a,b,m,k){
    const enc=group<model.decoderGroup
    emit('norm',m,[a,b,k,weight(key+(enc?'.weight':''),k),enc?weight(key+'.bias',k):none,enc?0:1])
  }

  // Convolutions see separate one-second chunks. The last chunk receives
  // zero padding, but its padded rows never enter encoder attention.
  const mel=alloc(chunks*chunk*128), audio=alloc(t*1024), x=alloc(t*896)
  const mark=top
  const rows=Math.ceil(chunk/2), mid=Math.ceil(rows/2), last=Math.ceil(mid/2)
  const first=alloc(rows*64*480), second=alloc(mid*32*480), col=alloc(mid*32*4320)
  for(let i=0;i<chunks;i++){
    map('conv_first',rows*64*480,[mel+i*chunk*128,first,chunk,
      weight('enc.conv.1.weight',9*480,1),weight('enc.conv.1.bias',480)])
    for(const [j,a,b,h,w,r] of [[2,first,second,rows,64,mid],[3,second,first,mid,32,last]]){
      const count=r*w/2
      map('patches',count*4320,[a,col,h,w,count*4320])
      matrix('enc.conv.'+j,col,b,count,4320,480,1,1)
    }
    const valid=Math.min(last,t-i*13)
    map('channels',valid*7680,[first,col,valid*7680])
    matrix('enc.conv_out',col,x+i*13*896,valid,7680,896,12)
  }
  top=mark
  map('position',t*896,[x,t*896])
  const tmp=alloc(t*896), q=alloc(t*896), k=alloc(t*896), v=alloc(t*896)
  const scores=alloc(14*t*t), ff=alloc(t*3584)
  for(let i=0;i<18;i++){
    group=i+1
    const l='enc.blk.'+i+'.'
    norm(l+'attn_norm',x,tmp,t,896)
    matrix(l+'attn_q',tmp,q,t,896,896,8)
    matrix(l+'attn_k',tmp,k,t,896,896,8)
    matrix(l+'attn_v',tmp,v,t,896,896,8)
    map('scores',14*t*t,[q,k,scores,t,896,64,none,none,0,14])
    emit('softmax',14*t,[scores,t])
    map('apply_attention',896*t,[scores,v,tmp,t,896,64])
    matrix(l+'attn_out',tmp,x,t,896,896,8,0,1)
    norm(l+'ffn_norm',x,tmp,t,896)
    matrix(l+'ffn_up',tmp,ff,t,896,3584,8,1)
    matrix(l+'ffn_down',ff,x,t,3584,896,12,0,1)
  }
  group=0
  norm('enc.norm',x,tmp,t,896)
  matrix('proj.1',tmp,x,t,896,896,8,1)
  matrix('proj.2',x,audio,t,896,1024,8)
  top=audio+t*1024
  const base=model.decoderGroup, capacity=prefix+limit
  const cache=alloc(28*2*capacity*1024)
  const hidden=alloc(prefix*1024), y=alloc(prefix*1024), query=alloc(prefix*2048)
  const key=alloc(prefix*1024), value=alloc(prefix*1024), context=alloc(prefix*2048)
  const wide=alloc(prefix*3072)
  // Prefill the whole prompt in parallel. After that only one new
  // token passes through the decoder, with one persistent KV cache.
  for(const m of [prefix,1]){
    group=base
    jobs=m===1?step:init
    map('qwen_embed',m*256,[hidden,weight('dec.token_embd',151936*1024,12),audio,t,m])
    for(let i=0;i<28;i++){
      group=base+1+i
      const l='dec.blk.'+i+'.'
      const kc=cache+i*2*capacity*1024, vc=kc+capacity*1024
      norm(l+'attn_norm',hidden,y,m,1024)
      matrix(l+'attn_q',y,query,m,1024,2048,12)
      matrix(l+'attn_k',y,key,m,1024,1024,12)
      matrix(l+'attn_v',y,value,m,1024,1024,12)
      norm(l+'attn_q_norm',query,query,m*16,128)
      norm(l+'attn_k_norm',key,key,m*8,128)
      map('qwen_cache',m*1024,[query,key,value,kc,vc,m])
      emit('qwen_attention',16*m,[query,kc,vc,context,m])
      matrix(l+'attn_o',context,hidden,m,2048,1024,12,0,1)
      norm(l+'ffn_norm',hidden,y,m,1024)
      matrix(l+'ffn_gate',y,wide,m,1024,3072,12,2)
      matrix(l+'ffn_up',y,wide,m,1024,3072,12,0,3)
      matrix(l+'ffn_down',wide,hidden,m,3072,1024,12,0,1)
    }
    group=base
    norm('dec.norm',hidden+(m-1)*1024,y,1,1024)
  }
  jobs=head
  const logits=alloc(151936), count=Math.ceil(151646/512), candidates=alloc(2*count)
  matrix('dec.token_embd',y,logits,1,1024,151936,12)
  const pick=[logits,151646,151645,limit,0,0,0,0,candidates,count]
  emit('candidates',count,pick)
  emit('choose',1,pick)
  return {init,step,head,advance:[],state,peak,words,prefix,limit,vocab:151646,end:151645,logits}
}
