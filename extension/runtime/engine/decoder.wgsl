// Appended to gguf.wgsl to share the quantized tile readers and reductions.
// Position, done, count, prompt length, frame, zero-duration run, last,
// error, followed by prompt, generated tokens and Whisper suppression flags.
@group(0) @binding(3) var<storage,read_write> seq:array<u32>;

fn skip_prediction()->bool {return seq[0]!=0 && seq[6]==8192;}

// A workgroup reduces one row. All the pinned inner sizes are multiples
// of 128. Keep the original K-quant or Q8 blocks in device memory.
@compute @workgroup_size(32)
fn mv(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) lane:u32){
  // Qwen's tied output matrix exceeds the single-axis dispatch limit.
  let split=p.o>65535;
  let row=group.x+select(0u,group.y*65535,split);
  if(split && row>=p.o){return;}
  let plane=select(group.y,0u,split);
  let weight=select(p.b,select(p.k,p.m,plane==2),plane!=0);
  let bias=select(p.e,select(p.l,p.n,plane==2),plane!=0);
  let dst=p.c+select(0u,p.i+select(0u,p.j,plane==2),plane!=0);
  let activeRow=(plane==0 || row<p.j) && seq[1]==0 && (p.h==0 || !skip_prediction());
  var v=vec4f(0.);
  if(activeRow){
    if(format==12 || format==13){
      // One 256-weight block per workgroup. Reuse the packed scale and
      // minimum fields across the lower and upper 128-element halves.
      let words=select(36u,44u,format==13);
      let shift=lane/8*8;
      let nibble=lane/8%2*4;
      let packed=lane/16*8+lane%8;
      for(var i=0u;i<p.d;i+=256){
        let b=weight+(row*p.d+i)/256*words;
        let a=p.a+i+lane*4;
        let sm=unpack2x16float(w[b]);
        let s=w[b+1]>>shift;
        let m=w[b+2]>>shift;
        let h=w[b+3]>>shift;
        let off=b+4+select(0u,8u,format==13)+packed;
        var lo=(w[off]>>nibble)&0x0f0f0f0fu;
        var hi=(w[off+16]>>nibble)&0x0f0f0f0fu;
        if(format==13){
          let bits=w[b+4+lane%8]>>(lane/8);
          lo|=(bits&0x01010101u)<<4u;
          hi|=bits&0x10101010u;
        }
        let first=vec4f(unpack4xU8(lo))*(sm.x*f32(s&63u))-sm.y*f32(m&63u);
        let second=vec4f(unpack4xU8(hi))*(sm.x*f32((h&15u)|((s>>2u)&48u)))-sm.y*f32(((h>>4u)&15u)|((m>>2u)&48u));
        v+=load4(a)*first;
        v+=load4(a+128)*second;
      }
    }else{
      for(var i=lane*4;i<p.d;i+=128){
        v+=load4(p.a+i)*weights(weight,row*p.d+i,format);
      }
    }
  }
  let sum=row_sum(dot(v,vec4f(1.)),lane);
  if(lane==0 && activeRow){
    var z=sum;
    if(bias!=NONE){z+=f(bias+row);}
    z=act(z,p.f);
    if(p.g==1){z+=x[dst+row];}
    if(p.g==2){z*=x[dst+row];}
    x[dst+row]=z;
  }
}

@compute @workgroup_size(128)
fn embed_token(@builtin(global_invocation_id) id:vec3u){
  let i=id.x*4; let pos=seq[0];
  let token=seq[8+pos];
  var v=weights(p.b,token*p.c+i,14);
  if(p.d!=NONE){
    let a=p.d+pos*p.c+i;
    v+=vec4f(f(a),f(a+1),f(a+2),f(a+3));
  }
  for(var j=0u;j<4;j++){x[p.a+i+j]=v[j];}
}

@compute @workgroup_size(1)
fn advance_prompt(){seq[0]++;}

fn spin(a:u32,j:u32,h:u32,pos:u32)->f32{
  let angle=f32(pos)*pow(10000.,-f32(j%h)/f32(h));
  let other=select(j+h,j-h,j%(2*h)>=h);
  return x[a+j]*cos(angle)+x[a+other]*select(-sin(angle),sin(angle),other<j);
}
@compute @workgroup_size(128)
fn cache_token(@builtin(global_invocation_id) id:vec3u){
  let j=id.x; let pos=seq[0]; let h=p.g/2;
  if(j<p.f){
    var k=x[p.b+j];
    if(p.h!=0){k=spin(p.b,j,h,pos);}
    x[p.d+pos*p.f+j]=k;
    x[p.e+pos*p.f+j]=x[p.c+j];
  }
  if(p.h!=0 && j%(2*h)<h){
    let a=spin(p.a,j,h,pos); let b=spin(p.a,j+h,h,pos);
    x[p.a+j]=a; x[p.a+j+h]=b;
  }
}

// One head per workgroup, including grouped-query attention for Cohere.
var<workgroup> scoresRow:array<f32,1500>;
var<workgroup> sumsRow:array<f32,512>;
@compute @workgroup_size(256)
fn attend(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) l:u32){
  let n=select(seq[0]+1,p.g,p.g!=0);
  let e=p.e; let h=group.x;
  let off=h*(p.f/e)/8*e;
  var mx=-1e30;
  for(var i=l;i<n;i+=256){
    var a=0.;
    for(var j=0u;j<e;j+=4){a+=dot(load4(p.a+h*e+j),load4(p.b+i*p.f+off+j));}
    a*=inverseSqrt(f32(e));
    scoresRow[i]=a;
    mx=max(mx,a);
  }
  let largest=reduceN(mx,l,true,256);
  var sum=0.;
  for(var i=l;i<n;i+=256){
    let a=exp(scoresRow[i]-largest);
    scoresRow[i]=a;
    sum+=a;
  }
  let scale=1./reduceN(sum,l,false,256);
  // Sum four interleaved parts of the value sequence concurrently.
  let pieces=4u;
  let stride=e*pieces;
  for(var j=l;j<stride;j+=256){
    var v=0.;
    for(var i=j/e;i<n;i+=pieces){v+=scoresRow[i]*x[p.c+i*p.f+off+j%e];}
    sumsRow[j]=v;
  }
  workgroupBarrier();
  for(var j=l;j<e;j+=256){
    var v=0.;
    for(var i=j;i<stride;i+=e){v+=sumsRow[i];}
    x[p.d+h*e+j]=v*scale;
  }
}
@compute @workgroup_size(128)
fn zero_hidden(@builtin(global_invocation_id) id:vec3u){x[p.a+id.x]=0.;}

@compute @workgroup_size(128)
fn predictor(@builtin(global_invocation_id) id:vec3u){
  if(skip_prediction()){return;}
  let j=id.x;
  var v=0.;
  if(seq[6]!=8192){v=weights(p.a,seq[6]*640+j/4*4,8)[j%4];}
  x[p.b+j]=v;
}
fn sigmoid(v:f32)->f32{return 1./(1.+exp(-v));}
fn squash(v:f32)->f32{return tanh(clamp(v,-10.,10.));}
@compute @workgroup_size(128)
fn lstm(@builtin(global_invocation_id) id:vec3u){
  if(skip_prediction()){return;}
  let j=id.x; let a=p.a+j;
  let c=sigmoid(x[a+640])*x[p.c+j]+sigmoid(x[a])*squash(x[a+1280]);
  x[p.c+j]=c;
  x[p.b+j]=sigmoid(x[a+1920])*squash(c);
}
@compute @workgroup_size(128)
fn joint(@builtin(global_invocation_id) id:vec3u){
  let j=id.x;
  x[p.c+j]=max(0.,x[p.a+min(seq[4],p.d-1)*640+j]+x[p.b+j]);
}

// Reduce a block with lowest-ID tie breaking. A non-finite score wins
// with NONE as its ID so the host can reject the entire pass for replay.
var<workgroup> ids:array<u32,64>;
fn winner(score:f32,token:u32,l:u32)->u32{
  ids[l]=token;
  scoresRow[l]=score;
  let top=reduce(score,l,true);
  var id=NONE;
  if(l==0){
    for(var j=0u;j<64;j++){if(scoresRow[j]==top){id=min(id,ids[j]);}}
  }
  return id;
}
@compute @workgroup_size(64)
fn candidates(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) l:u32){
  let language=p.e!=0 && seq[0]==0;
  let start=select(0u,p.f,language)+group.x*512;
  let stop=min(start+512,select(p.b,p.f+p.g,language));
  let mask=select(2u,1u,seq[2]==0);
  var best=-3.4e38;
  var token=NONE;
  for(var i=start+l;i<stop;i+=64){
    if(p.e!=0 && !language && (seq[p.e+i]&mask)!=0){continue;}
    let v=x[p.a+i];
    if((bitcast<u32>(v)&0x7f800000u)==0x7f800000u){best=3.4e38;token=NONE;break;}
    if(v>best){best=v;token=i;}
  }
  let id=winner(best,token,l);
  if(l==0){
    x[p.i+group.x*2]=red[0];
    x[p.i+group.x*2+1]=select(f32(id),-1.,id==NONE);
  }
}

@compute @workgroup_size(64)
fn choose(@builtin(local_invocation_index) l:u32){
  let language=p.e!=0 && seq[0]==0;
  var best=-3.4e38;
  var token=NONE;
  for(var i=l;i<p.j;i+=64){
    let a=p.i+2*i;
    if(x[a]>best){
      best=x[a];
      token=select(u32(max(0.,x[a+1])),NONE,x[a+1]<0.);
    }
  }
  let id=winner(best,token,l);
  storageBarrier();
  if(l==0 && seq[1]==0){
    if(id==NONE){seq[7]=1;seq[1]=1;return;}
    let count=seq[2];
    if(p.h!=0){
      var duration=0u;
      for(var j=0u;j<5;j++){
        let v=x[p.a+p.b+j];
        if((bitcast<u32>(v)&0x7f800000u)==0x7f800000u){seq[7]=1;seq[1]=1;return;}
        if(v>x[p.a+p.b+duration]){duration=j;}
      }
      if(id!=p.c){
        seq[8+count*2]=id; seq[9+count*2]=seq[4]; seq[2]++;
      }else{duration=max(1u,duration);}
      seq[5]=select(0u,seq[5]+1,duration==0);
      if(seq[5]>=5){duration=1;seq[5]=0;}
      seq[4]+=duration;
      seq[6]=id;
      if(seq[4]>=p.h){seq[1]=1;}
    }else if(language){seq[9]=id;}
    else if(id==p.c || (p.c==151645 && id==151643)){seq[1]=1;return;}
    else{seq[8+seq[3]+count]=id; seq[2]++;}
    if(seq[2]>=p.d){seq[1]=1;return;}
    seq[0]++;
  }
}

fn portable_sum(value:f32,lane:u32)->f32{
  red[lane]=value;
  workgroupBarrier();
  for(var s=16u;s>0;s>>=1){
    if(lane<s){red[lane]+=red[lane+s];}
    workgroupBarrier();
  }
  return red[0];
}
