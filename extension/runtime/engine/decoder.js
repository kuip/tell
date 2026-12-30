// One graph per phrase. Cross-attention projections run once. The same
// commands then reuse GPU-resident key/value caches for each generated token.
import {projections} from './gguf.js'

const none=0xffffffff
export function decoderGraph(model,t,prompt) {
  const {arch,whisper,rotary,cfg,tensors,decoderGroup:base}=model
  const tdt=arch==='parakeet', canary=arch==='canary'
  const get=k=>cfg['stt.'+arch+'.decoder.'+k]
  const d=tdt?640:get('d_model'), vocab=tdt?8198:get('vocab_size')
  const end=tdt?cfg['tokenizer.ggml.blank_token_id']:cfg['tokenizer.ggml.eos_token_id']
  const limit=tdt?t*5:whisper?224:448
  const prefix=prompt.length
  const languages=whisper?cfg['general.languages'].length:0
  const firstLanguage=whisper?cfg['stt.whisper.sot_token_id']+1:0
  if(!Number.isInteger(t) || t<1 || t>(whisper?1500:512)) throw Error('Invalid decoder length')
  if(tdt ? prefix || end!==8192 :
    !prefix || prefix>16 || d!==(whisper?512:1024) || get('n_heads')!==8 ||
    !(end>0 && end<vocab && vocab<=65535) || prompt.some(id=>id>=vocab))
    throw Error('Invalid decoder configuration')
  const words=8+prefix+(tdt?2:1)*limit
  const state=new Uint32Array(words+(whisper?vocab:0))
  state[3]=prefix
  state[6]=tdt?8192:0
  state.set(prompt,8)
  if(whisper){
    for(const id of cfg['stt.whisper.suppress_tokens']) state[words+id]=3
    for(const id of cfg['stt.whisper.begin_suppress_tokens']) state[words+id]|=1
  }
  const init=[],step=[],head=[],advance=[]
  let top=t*model.d, group=base, list=init
  // All matrix inputs and outputs are addressed as vec4 rows. Vocabulary
  // sizes (e.g. Whisper's 51865) need padding before the next allocation.
  function alloc(n){const a=top;top+=Math.ceil(n/4)*4;return a}
  function emit(name,n,args,m=1){list.push([group,name,n,m,args])}
  function tensor(name,length) {
    const a=tensors.get(name)
    if(!a || a.group!==group || a.length!==length) throw Error('Invalid decoder tensor '+name)
    return a
  }
  function vec(key,n,optional=false) {
    if(optional && !tensors.has(key)) return none
    const a=tensor(key,n)
    if(a.kind!==0) throw Error('Expected FP32 '+key)
    return a.word
  }
  function norm(key,src,dst,size=d,rows=1){
    emit('norm',rows,[src,dst,size,vec(key+'.weight',size),vec(key+'.bias',size,true)])
  }
  function mm(key,src,dst,k,n){
    const a=tensor(key+'.weight',k*n)
    emit('mm'+a.kind,n/32,[src,a.word,dst,t,n,k,vec(key+'.bias',n,true),0,0,none],Math.ceil(t/32))
  }
  // mode 1 adds a residual, 2 multiplies a gate. Predictor operations
  // (flag 1) skip a blank, since the previous prediction still applies.
  function mv(key,src,dst,k=d,n=d,act=0,mode=0,flag=0){
    const recurrent=key.endsWith('.Wx') || key.endsWith('.Wh')
    const a=tensor(recurrent?key:key+'.weight',k*n)
    const bias=key.endsWith('.Wh')?none:vec((recurrent?key.slice(0,-3):key)+'.bias',n,true)
    emit('mv'+a.kind,n,[src,a.word,dst,k,bias,act,mode,flag])
  }
  function choose(logits){
    // Reduce blocks of 512 logits independently. Only block winners are
    // revisited in the serial token/duration decision.
    const count=whisper?end+1:tdt?end+1:vocab
    const blocks=Math.ceil(count/512)
    const winners=alloc(blocks*2)
    const args=[logits,count,end,limit,whisper?words:0,firstLanguage,languages,tdt?t:0,winners,blocks]
    emit('candidates',blocks,args)
    emit('choose',1,args)
  }
  if(tdt){
    const rows=alloc(t*d), gates=alloc(d*4), token=alloc(d), prediction=alloc(d), logits=alloc(vocab)
    mm('joint.enc',0,rows,model.d,d)
    const clear=top
    const h=[alloc(d),alloc(d)], c=[alloc(d),alloc(d)]
    emit('zero_hidden',4*d/128,[clear])
    list=step
    const emb=tensor('pred.embed.weight',8193*d)
    if(emb.kind!==8) throw Error('Unexpected predictor format')
    emit('predictor',5,[emb.word,token])
    for(let i=0;i<2;i++){
      const name='pred.lstm.'+i
      mv(name+'.Wx',i?h[0]:token,gates,d,d*4,0,0,1)
      mv(name+'.Wh',h[i],gates,d,d*4,0,1,1)
      emit('lstm',5,[gates,h[i],c[i]])
    }
    mv('joint.pred',h[1],prediction,d,d,0,0,1)
    emit('joint',5,[rows,prediction,token,t])
    mv('joint.out',token,logits,d,vocab)
    choose(logits)
  } else {
    const heads=8, e=d/heads, kv=rotary?d/2:d, wide=get(whisper?'ffn_dim':'d_ff')
    const cap=prefix+limit
    const audio=d===model.d?0:alloc(t*d)
    if(rotary){
      group=0
      norm('enc.final_norm',0,0,model.d,t)
      group=base
      mm('enc_dec_proj',0,audio,model.d,d)
    }else if(audio) mm('enc.proj',0,audio,model.d,d)
    const x=alloc(d), y=alloc(d), q=alloc(d), k=alloc(kv), v=alloc(kv)
    const hidden=alloc(wide), logits=alloc(vocab)
    const embedding=whisper?'dec.token_embd':'dec.embed.token'
    const emb=tensor(embedding+'.weight',d*vocab)
    if(emb.kind!==14) throw Error('Unexpected token embedding format')
    const positions=rotary?none:whisper?vec('dec.pos_emb.weight',448*d):vec('dec.embed.pos_enc',1024*d)
    list=step
    emit('embed_token',d/512,[x,emb.word,d,positions])
    if(canary) norm('dec.embed.norm',x,x)
    for(let i=0;i<get('n_layers');i++){
      group=base+1+i
      const l=(canary?'dec.layer.':'dec.blocks.')+i+'.'
      const own=l+'self_attn.', cross=l+'cross_attn.', out=canary?'o':'out'
      const ck=alloc(t*d),cv=alloc(t*d),sk=alloc(cap*kv),sv=alloc(cap*kv)
      list=init
      list.push([group,...projections(tensor,vec,[cross+'k',cross+'v'],audio,ck,d,t)])
      if(rotary) norm(cross+'k_norm',ck,ck,e,t*heads)
      list=step
      norm(l+(canary?'norm1':'norm_self'),x,y)
      list.push([group,...projections(tensor,vec,[own+'q',own+'k',own+'v'],y,q,d,0,kv)])
      if(rotary){
        norm(own+'q_norm',q,q,e,heads)
        norm(own+'k_norm',k,k,e,kv/e)
      }
      emit('cache_token',d/128,[q,k,v,sk,sv,kv,e,+rotary])
      emit('attend',heads,[q,sk,sv,y,e,kv,0])
      mv(own+out,y,x,d,d,0,1)
      norm(l+(canary?'norm2':'norm_cross'),x,y)
      mv(cross+'q',y,q)
      if(rotary) norm(cross+'q_norm',q,q,e,heads)
      emit('attend',heads,[q,ck,cv,y,e,d,t])
      mv(cross+out,y,x,d,d,0,1)
      norm(l+(canary?'norm3':rotary?'norm_ff':'norm_ffn'),x,y)
      const f=l+'ffn.'
      if(rotary){
        mv(f+'gate_proj',y,hidden,d,wide,2)
        mv(f+'up_proj',y,hidden,d,wide,0,2)
      }else mv(f+(canary?'up':'fc1'),y,hidden,d,wide,canary?3:1)
      mv(f+(canary?'down':rotary?'down_proj':'fc2'),hidden,x,wide,d,0,1)
    }
    group=base
    list=head
    norm(canary?'dec.norm':'dec.final_norm',x,y)
    mv(canary?'dec.head':embedding,y,logits,d,vocab)
    choose(logits)
    list=advance
    emit('advance_prompt',1,[])
  }
  return {init,step,head,advance,peak:top,words,state,limit,tdt,vocab,end,prefix,t,whisper,firstLanguage,languages}
}

// Validate IDs before passing them to the WASM token tables. Stop on the
// same fourfold repetitions as blood-stt, even inside a multi-step batch.
export function collect(graph,data,result,from){
  const {prefix,tdt,limit,vocab,t,whisper,end}=graph
  const count=data[2]
  if(data[7] || count>limit || count<from || data[0]>prefix+limit)
    throw Error('Invalid GPU token state')
  if(whisper){
    result[1]=data[9]
    if(result[1]<graph.firstLanguage || result[1]>=graph.firstLanguage+graph.languages)
      throw Error('Invalid language token')
  }
  for(let i=from;i<count;i++){
    const at=8+prefix+(tdt?2*i:i), id=data[at]
    if(id>=vocab || id===end || (whisper && id>end)) throw Error('Invalid GPU token')
    if(tdt){
      const frame=data[at+1]
      if(id>=end || frame>=t || (i && frame<result[1+2*i])) throw Error('Invalid GPU alignment')
      result[2+2*i]=id
      result[3+2*i]=frame
    }else{
      result[2+i]=id
      for(let run=2;run*4<=i+1;run++){
        let j=0
        while(j<run*3 && result[2+i-j]===result[2+i-j-run]) j++
        if(j===run*3){result[0]=i+1;return true}
      }
    }
  }
  result[0]=count
  return !!data[1] || count===limit
}
