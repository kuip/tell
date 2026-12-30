// Adapted from tinyasr.blood's tzf.blood and gpu_encoder.blood (Apache-2.0).
// Build one immutable FP32 heap. Offsets in the shaders are in floats.
export function readZipformer(buffer) {
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)
  const text = new TextDecoder()
  let at = 4, size = 0, beam = true
  const byte = () => view.getUint8(at++)
  function word() { at += 4; return view.getUint32(at-4,true) }
  function string() {
    const n = view.getUint16(at,true)
    at += 2+n
    return text.decode(bytes.subarray(at-n,at))
  }
  function align() { at = Math.ceil(at/4)*4 }
  const cfg = {}, tensors = new Map()
  if (text.decode(bytes.subarray(0,4)) !== 'TZF3') throw Error('Expected a TZF3 model')
  for (let i=word(); i; i--) cfg[string()] = word()
  for (let i=word(); i; i--) { string(); string() }
  if (cfg.n_stacks !== 6 || cfg.pos_dim !== 48 || cfg.decoder_dim !== 512 ||
      cfg.joiner_dim !== 512 || cfg.context > 8 || cfg.arch || cfg.dec_conv2_k) {
    throw Error('Unsupported Zipformer configuration')
  }
  // The kernels specialize the front end, attention layout and last
  // projection. Other TinyASR architectures must stay on blood-stt.
  for (let i=0; i<cfg.n_stacks; i++) {
    if (cfg['encoder_dim.'+i] !== [192,256,384,512,384,256][i] ||
        cfg['downsampling_factor.'+i] !== [1,2,4,8,4,2][i] ||
        cfg['num_heads.'+i] !== (i===3 ? 8 : 4) ||
        cfg['query_head_dim.'+i] !== 32 || cfg['pos_head_dim.'+i] !== 4 ||
        cfg['value_head_dim.'+i] !== 12) throw Error('Unsupported attention layout')
  }
  for (let i=word(); i; i--) {
    const name = string(), quant = byte(), dims = Array.from({length:byte()},word)
    const length = dims.reduce((a,b)=>a*b,1), rows = dims[0] || 1, width = length/rows
    const bits = quant ? byte() : 32, group = quant ? word() : 1, half = quant && byte()
    const stride = Math.ceil(width/group)*group
    align()
    const data = at
    at += Math.ceil(rows*stride*bits/8)
    align()
    const scales = at
    if (quant) at += rows*stride/group*(half ? 2 : 4)
    if (at>buffer.byteLength || ![4,8,32].includes(bits) || !group) throw Error('Invalid tensor')
    if (!/^(encoder[._]|lang_dec|lang_embed\.|decoder\.|joiner\.)/.test(name)) continue
    if (/lstm|duration_linear|conv2_/.test(name)) beam = false
    tensors.set(name,{offset:size,length,rows,width,data,scales,stride,group,bits,half})
    // Matrix kernels index the FP32 heap in four-element vectors.
    size += Math.ceil(length/4)*4
  }
  if (tensors.has('lang_dec.weight')) beam = false
  if (tensors.get('encoder_embed.out.weight')?.width !== 2432 ||
      tensors.get('encoder_embed.convnext.pointwise_conv1.weight')?.rows !== 384 ||
      tensors.get('encoder.downsample_output.bias')?.length !== 2 ||
      !tensors.has('decoder.conv.weight') || size > 100000000) throw Error('Unsupported weights')
  function tensor(name) {
    const value = tensors.get(name)
    if (!value) throw Error('Missing GPU tensor '+name)
    return value
  }
  // One centered position table shared by every stack, up to 32 s.
  const center = 1600, pos = size
  size += (2*center+1)*cfg.pos_dim
  function fill(heap) {
    const codes = new Int8Array(buffer)
    for (const [name,t] of tensors) {
      const {offset,length,width,stride,data,scales,bits,group,half} = t
      const out = heap.subarray(offset,offset+length)
      if (bits===32) out.set(new Float32Array(buffer,data,length))
      else {
        const scale = half ? new Float16Array(buffer,scales,t.rows*stride/group)
                           : new Float32Array(buffer,scales,t.rows*stride/group)
        for (let r=0; r<t.rows; r++) {
          for (let k=0; k<width; k+=group) {
            const start = r*stride+k, s = scale[start/group], n = Math.min(width-k,group)
            for (let j=0; j<n; j++) {
              const q = start+j
              const code = bits===8 ? codes[data+q] : ((bytes[data+(q>>1)] >> ((q&1)*4)) & 15)-8
              out[r*width+k+j] = code*s
            }
          }
        }
      }
      if (name.endsWith('downsample.bias') || name==='encoder.downsample_output.bias') {
        const max = Math.max(...out)
        let total = 0
        for (let i=0; i<length; i++) total += out[i] = Math.exp(out[i]-max)
        for (let i=0; i<length; i++) out[i] /= total
      }
      // The embedding front end stores channels last.
      if (name==='encoder_embed.out.weight' || /^encoder_embed\.conv\.[47]\.weight$/.test(name)) {
        const cols = name==='encoder_embed.out.weight' ? 19 : 9
        const copy = out.slice()
        for (let i=0; i<length; i++) {
          const c = i%width, channels = width/cols
          out[i] = copy[i-c + (c%channels)*cols + Math.floor(c/channels)]
        }
      }
    }
    const d = cfg.pos_dim, scale = Math.sqrt(d)
    for (let v=-center; v<=center; v++) {
      const theta = Math.atan(scale*Math.sign(v)*Math.log1p(Math.abs(v)/scale)*2*Math.PI/d)
      const start = pos+(center+v)*d
      for (let j=0; j<d/2; j++) {
        heap[start+2*j] = Math.cos(theta*(j+1))
        heap[start+2*j+1] = Math.sin(theta*(j+1))
      }
      heap[start+d-1] = 1
    }
  }
  return {beam,cfg,tensor,size,fill,position:n=>pos+(center-n+1)*cfg.pos_dim}
}

// Record a single pass. Scratch offsets are reused between stages, with no
// CPU synchronization between layers. Only the encoder rows and tokens return.
export function encode(model,t,lang,dispatch) {
  const {tensor,cfg} = model
  const w = name => tensor(name).offset
  const ceil = Math.ceil
  let top = 0, peak = 0
  function reserve(size) {
    const at = top
    top += ceil(size/4)*4
    peak = Math.max(peak,top)
    return at
  }
  function run(name,total,args,width=128) {
    dispatch(name,ceil(total/width),1,args)
  }
  function mm(name,src,dst,rows,act=0,add=0,position=false) {
    const weight = tensor(name+'.weight')
    if(weight.rows%4 || weight.width%4 || src%4 || dst%4) throw Error('Unsupported GPU matrix layout')
    const bias = position ? 0xffffffff : w(name+'.bias')
    dispatch('mm',ceil(weight.rows/32),ceil(rows/32),[
      src,weight.offset,dst,rows,weight.rows,weight.width,bias,act,add,+position
    ])
  }
  function copy(src,dst,sd,dd,n,start=0,len=dd) {
    run('copy_cols',n*len,[src,dst,n*len,sd,dd,start,len])
  }
  function down(src,dst,n,d,ds,weight) {
    const count = ceil(n/ds)*d
    run('downsample',count,[src,dst,count,d,ds,n,w(weight)])
  }
  const t0=t-2, t1=Math.floor((t0-3)/2)+1, tc=t1-2
  const e='encoder_embed.', ne=e+'convnext.'
  const audio=reserve(t*80)
  const a=reserve(Math.max(640*t0,2432*tc))
  const col=reserve(Math.max(t1*39*72,tc*19*288,tc*19*384))
  const b=reserve(Math.max(t1*39*32,2432*tc))
  run('conv3',t0*640,[audio,w(e+'conv.0.weight'),w(e+'conv.0.bias'),a,t0])
  run('im2col3',t1*39*72,[a,col,t1*39*72,8,39,80,2],256)
  mm(e+'conv.4',col,b,t1*39,2)
  run('im2col3',tc*19*288,[b,col,tc*19*288,32,19,39,1],256)
  mm(e+'conv.7',col,a,tc*19,2)
  run('dw7',tc*2432,[a,w(ne+'depthwise_conv.weight'),w(ne+'depthwise_conv.bias'),b,tc])
  mm(ne+'pointwise_conv1',b,col,tc*19,1)
  mm(ne+'pointwise_conv2',col,a,tc*19,0,1)
  // Reuse everything except 'a' after the projection.
  let dim=cfg['encoder_dim.0'], cur=col
  mm(e+'out',a,cur,tc)
  dispatch('biasnorm',tc,1,[cur,dim,w(e+'out_norm.bias'),w(e+'out_norm.log_scale'),0,w('lang_embed.weight')+lang*dim])
  top=cur+tc*512
  let other=reserve(tc*512)
  const full=reserve(tc*512)
  const saved=top
  for(let s=0;s<cfg.n_stacks;s++){
    top=saved
    const d=cfg['encoder_dim.'+s], ds=cfg['downsampling_factor.'+s]
    const heads=cfg['num_heads.'+s], k=cfg['cnn_module_kernel.'+s]
    const n=ceil(tc/ds), hid=3*d/4
    const base='encoder.encoders.'+s+'.'
    if(d!==dim){
      copy(cur,other,dim,d,tc)
      const prev=cur
      cur=other
      other=prev
      dim=d
    }
    const x=ds===1 ? cur : reserve(n*d)
    if(ds!==1) down(cur,x,tc,d,ds,base+'downsample.bias')
    const orig=reserve(n*d), q=reserve(n*heads*68), pos=reserve((2*n-1)*heads*4)
    const scores=reserve(n*n*heads), h=reserve(n*Math.max(cfg['feedforward_dim.'+s],3*hid))
    const gate=reserve(n*d), out=reserve(n*d)
    for(let layer=0;layer<cfg['num_encoder_layers.'+s];layer++){
      const l=base+(ds===1?'':'encoder.')+'layers.'+layer+'.'
      const proj=(part,act=0)=>mm(l+part+'.in_proj',x,h,n,act)
      const add=(part,input)=>mm(l+part+'.out_proj',input,x,n,0,1)
      const ff=index=>{
        const part='feed_forward'+index
        proj(part,1)
        add(part,h)
      }
      copy(x,orig,d,d,n)
      mm(l+'self_attn_weights.in_proj',x,q,n)
      mm(l+'self_attn_weights.linear_pos',model.position(n),pos,2*n-1,0,0,true)
      run('scores',n*n*heads,[q,pos,scores,n,heads],256)
      dispatch('softmax_rows',n*heads,1,[scores,n])
      ff(1)
      proj('nonlin_attention')
      run('gate',n*hid,[h,gate,n*hid,hid,3])
      run('attn_apply',n*hid,[scores,gate,out,n,hid,hid,h])
      add('nonlin_attention',out)
      for(let j=1;j<=2;j++){
        const sa='self_attn'+j, conv='conv_module'+j
        const vd=cfg['value_head_dim.'+s], width=heads*vd
        proj(sa)
        run('attn_apply',n*width,[scores,h,out,n,width,vd,0])
        add(sa,out)
        proj(conv)
        run('gate',n*d,[h,gate,n*d,d,2])
        const dw=l+conv+'.depthwise_conv.'
        run('conv_dw',n*d,[gate,out,n,d,k,w(dw+'causal_conv.weight'),w(dw+'causal_conv.bias'),
          w(dw+'chunkwise_conv.weight'),w(dw+'chunkwise_conv.bias'),w(dw+'chunkwise_conv_scale')])
        add(conv,out)
        ff(j+1)
        if(j===1) run('bypass',n*d,[orig,x,n*d,d,x,1,w(l+'bypass_mid.bypass_scale')])
      }
      dispatch('biasnorm',n,1,[x,d,w(l+'norm.bias'),w(l+'norm.log_scale'),orig,w(l+'bypass.bypass_scale')])
    }
    if(ds!==1) run('bypass',tc*d,[cur,cur,tc*d,d,x,ds,w(base+'out_combiner.bypass_scale')])
    // Keep the extra channels of earlier, wider stacks.
    const start=Math.max(0,...Array.from({length:cfg.n_stacks-s-1},(_,i)=>cfg['encoder_dim.'+(s+1+i)]))
    if(d>start) copy(cur,full,d,512,tc,start,d-start)
  }
  const frames=ceil(tc/2)
  down(full,0,tc,512,2,'encoder.downsample_output.bias')
  return {frames,peak}
}

// The plain RNN-T packs use four hypotheses. Pass the exact allowed token
// IDs selected by blood-stt, including per-language vocabulary restrictions.
export function search(model,frames,ids,dispatch) {
  const w=name=>model.tensor(name).offset
  const state=frames*512
  const count=9+frames*8, vocab=state+count
  // Beam records and the language vocabulary are scalar. Round up before
  // the first vector store so it cannot overwrite a permitted token ID.
  const projected=Math.ceil((vocab+ids.length)/4)*4
  const pred=projected+frames*512, joint=pred+2048, logits=joint+2048
  const initial=new Float32Array(count+ids.length)
  initial[0]=1
  initial.set(ids,count)
  dispatch('mm',16,Math.ceil(frames/32),[0,w('joiner.encoder_proj.weight'),projected,frames,512,512,
    w('joiner.encoder_proj.bias'),0,0,0])
  for(let i=0;i<frames;i++) {
    dispatch('predict',16,1,[state,pred,w('decoder.embedding.weight'),w('decoder.conv.weight'),model.cfg.context])
    dispatch('joint',16,1,[state,pred,joint,w('joiner.decoder_proj.weight'),w('joiner.decoder_proj.bias'),projected+i*512])
    dispatch('beam_logits',Math.ceil(ids.length*4/128),1,[state,joint,logits,w('joiner.output_linear.weight'),
      w('joiner.output_linear.bias'),vocab,ids.length])
    dispatch('beam_step',1,1,[state,logits,ids.length,vocab,i])
  }
  return {state,count,initial}
}

export function unpack(state,tokens,frames,ids) {
  const n=state[0]
  if(!Number.isInteger(n) || n<1 || n>4) throw Error('Invalid beam count')
  let best=0
  for(let h=1;h<n;h++) if(state[5+h]>=state[5+best]) best=h
  let head=state[1+best], end=frames
  const path=[]
  while(head!==0){
    const frame=Math.floor((head-1)/4)
    const id=state[7+head*2]
    if(!Number.isInteger(head) || frame<0 || frame>=end || !ids.includes(id)) throw Error('Invalid beam result')
    path.push([id,frame])
    end=frame
    head=state[8+head*2]
  }
  tokens[1]=path.length
  tokens.set(path.reverse().flat(),2)
}
