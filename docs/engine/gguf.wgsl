// Tell single-utterance GGUF encoders. GGML block layouts and operation
// order follow blood-stt ears/gguf, fast and whisper (Apache-2.0).
struct Params {
  a:u32, b:u32, c:u32, d:u32, e:u32, f:u32, g:u32, h:u32,
  i:u32, j:u32, k:u32, l:u32, m:u32, n:u32, o:u32, q:u32,
}
@group(0) @binding(0) var<storage,read> w:array<u32>;
@group(0) @binding(1) var<storage,read_write> x:array<f32>;
@group(0) @binding(2) var<uniform> p:Params;
const NONE=0xffffffffu;
fn f(i:u32)->f32 { return bitcast<f32>(w[i]); }
fn four(i:u32)->vec4f{return vec4f(f(i),f(i+1),f(i+2),f(i+3));}
fn load4(i:u32)->vec4f{return vec4f(x[i],x[i+1],x[i+2],x[i+3]);}
fn octet(i:u32)->u32 { return (w[i/4]>>((i%4)*8))&255u; }
fn bytes4(i:u32)->u32 {
  let r=w[i/4];
  if((i&2u)==0u){return r;}
  return (r>>16u)|(w[i/4+1]<<16u);
}
fn half_at(i:u32)->f32 { return unpack2x16float(w[i/4])[i%4/2]; }

// Unpack four consecutive weights. Only the current 32x16 tile is expanded.
fn weights(start:u32,i:u32,kind:u32)->vec4f {
  if(kind==0){
    let a=start+i;
    return vec4f(f(a),f(a+1),f(a+2),f(a+3));
  }
  if(kind==1){
    let a=start+i/2;
    return vec4f(unpack2x16float(w[a]),unpack2x16float(w[a+1]));
  }
  if(kind==8){
    let a=start*4+i/32*34;
    return vec4f(unpack4xI8(bytes4(a+2+i%32)))*half_at(a);
  }
  let j=i%256;
  if(kind==14){
    let a=start*4+i/256*210;
    let h=j%128/32;
    let lo=bytes4(a+j/128*64+h%2*32+j%32)>>(h/2*4);
    let hi=bytes4(a+128+j/128*32+j%32)>>(h*2);
    let scale=f32(i32(octet(a+192+j/16)^128u)-128)*half_at(a+208);
    return (vec4f(unpack4xU8((lo&0x0f0f0f0fu)|((hi&0x03030303u)<<4u)))-32.)*scale;
  }
  // Q4_K and Q5_K have the same scale and minimum layout.
  let a=start*4+i/256*select(144u,176u,kind==13);
  let g=j/32;
  let sm=unpack2x16float(w[a/4]);
  // Three packed words store eight scale/minimum pairs. Select the
  // halves without branching or extracting the same bytes twice.
  let shift=g%4*8;
  let lowS=w[a/4+1]>>shift;
  let lowM=w[a/4+2]>>shift;
  let high=w[a/4+3]>>shift;
  let s=select(lowS&63u,(high&15u)|((lowS>>2u)&48u),g>=4);
  let m=select(lowM&63u,((high>>4u)&15u)|((lowM>>2u)&48u),g>=4);
  let lowOffset=a+16+select(0u,32u,kind==13)+g/2*32+j%32;
  var bits=(w[lowOffset/4]>>(g%2*4))&0x0f0f0f0fu;
  if(kind==13){bits|=((w[(a+16+j%32)/4]>>g)&0x01010101u)<<4u;}
  return vec4f(unpack4xU8(bits))*(sm.x*f32(s))-sm.y*f32(m);
}

fn act(v:f32,kind:u32)->f32{
  // Saturate the GELU tail before tanh. Some Metal drivers produce NaN
  // for the large negative arguments in Whisper's feed-forward layers.
  if(kind==1){return 0.5*v*(1.+tanh(clamp(0.79788456*v*(1.+0.044715*v*v),-10.,10.)));}
  if(kind==2){return v/(1.+exp(-v));}
  if(kind==3){return max(v,0.);}
  return v;
}

// The matrix entry point uses the same scratch binding as aligned vec4 rows.
// Other entry points use scalar indices, including unaligned token logits.
@group(0) @binding(1) var<storage,read_write> vectors:array<vec4f>;
var<workgroup> ta:array<vec4f,128>;
var<workgroup> tb:array<vec4f,128>;
override format:u32=0;
@compute @workgroup_size(8,8)
fn mm(@builtin(workgroup_id) b:vec3u,@builtin(local_invocation_id) id:vec3u,
      @builtin(local_invocation_index) lane:u32) {
  let r=b.y*32; let c=b.x*32;
  let m=p.d; let n=p.e; let k=p.f;
  let weight=select(p.b,select(p.k,p.m,b.z==2),b.z!=0);
  let bias=select(p.g,select(p.l,p.n,b.z==2),b.z!=0);
  let dst=p.c+b.z*m*n;
  var sums:array<vec4f,4>;
  for(var base=0u;base<k;base+=16){
    for(var a=lane;a<128;a+=64){
      let row=a/4; let q=base+a%4*4;
      var v=vec4f(0.);
      if(row+r<m){
        let i=p.a+(r+row)*k+q;
        v=vectors[i/4];
      }
      // Interleave the four rows owned by each lane so adjacent lanes
      // load adjacent vectors when consuming both shared tiles.
      let slot=(row/4+row%4*8)*4+a%4;
      ta[slot]=v;
      tb[slot]=weights(weight,(c+row)*k+q,format);
    }
    workgroupBarrier();
    for(var z=0u;z<4;z++){
      let i=id.x*4+z;
      let wt=transpose(mat4x4f(tb[i],tb[i+32],tb[i+64],tb[i+96]));
      for(var u=0u;u<4;u++){sums[u]+=wt*ta[id.y*4+u*32+z];}
    }
    workgroupBarrier();
  }
  for(var u=0u;u<4;u++){
    let row=r+id.y*4+u;
    if(row>=m){break;}
    let col=c+id.x*4;
    let off=row*n+col; let i=(dst+off)/4;
    var a=sums[u];
    if(bias!=NONE){a+=four(bias+col);}
    if(p.h==1){a=0.5*a*(1.+tanh(clamp(0.79788456*a*(1.+0.044715*a*a),vec4f(-10.),vec4f(10.))));}
    if(p.h==2){a=a/(1.+exp(-a));}
    if(p.h==3){a=max(a,vec4f(0.));}
    if(p.j!=NONE){a+=four(p.j+off);}
    if(p.i==1){a+=vectors[i];}
    if(p.i==2){a=vectors[i]+0.5*a;}
    if(p.i==3){a*=vectors[i];}
    vectors[i]=a;
  }
}

fn linear(id:vec3u)->u32{return id.x+id.y*8388480;}
@compute @workgroup_size(128)
fn windows(@builtin(global_invocation_id) id:vec3u){
  let g=linear(id);
  if(g>=p.f*p.d*3){return;}
  let row=g/(p.d*3)*p.e+g%3-1;
  var v=0.;
  if(row<p.c){v=x[p.a+row*p.d+g/3%p.d];}
  x[p.b+g]=v;
}

@compute @workgroup_size(128)
fn copy(@builtin(global_invocation_id) id:vec3u){
  let g=linear(id);
  if(g<p.c){x[p.b+g]=x[p.a+g];}
}

// Strided padded convolution in channel-last order. The first stage has
// one input channel. Stages two and three are depthwise then pointwise.
@compute @workgroup_size(128)
fn subsample(@builtin(global_invocation_id) id:vec3u){
  let g=linear(id);
  if(g>=((p.c+1)/2)*(p.d/2)*256){return;}
  let ch=g%256; let r=g/256/(p.d/2); let col=g/256%(p.d/2);
  var v=f(p.f+ch);
  for(var i=0u;i<9;i++){
    let y=r*2+i/3-1; let z=col*2+i%3-1;
    if(y<p.c && z<p.d){
      v+=x[p.a+(y*p.d+z)*p.g+ch%p.g]*f(p.e+ch*9+i);
    }
  }
  x[p.b+g]=act(v,p.h);
}
@compute @workgroup_size(128)
fn flatten(@builtin(global_invocation_id) id:vec3u){
  let g=linear(id);
  if(g<p.c){x[p.b+g]=x[p.a+g/4096*4096+g%16*256+g/16%256];}
}

var<workgroup> red:array<f32,256>;
fn reduce(v:f32,l:u32,largest:bool)->f32{return reduceN(v,l,largest,64);}
fn reduceN(v:f32,l:u32,largest:bool,n:u32)->f32{
  red[l]=v;
  workgroupBarrier();
  for(var s=n/2;s>0;s>>=1){
    if(l<s){red[l]=select(red[l]+red[l+s],max(red[l],red[l+s]),largest);}
    workgroupBarrier();
  }
  let result=red[0];
  workgroupBarrier();
  return result;
}
@compute @workgroup_size(64)
fn norm(@builtin(workgroup_id) row:vec3u,@builtin(local_invocation_index) l:u32){
  let off=row.x*p.c; let rms=p.e==NONE;
  var sum=0.;
  for(var j=l;j<p.c;j+=64){sum+=x[p.a+off+j];}
  let mean=select(reduce(sum,l,false)/f32(p.c),0.,rms);
  sum=0.;
  for(var j=l;j<p.c;j+=64){let v=x[p.a+off+j]-mean;sum+=v*v;}
  let scale=inverseSqrt(reduce(sum,l,false)/f32(p.c)+select(1e-5,select(2.44140625e-10,1e-6,p.f==1),rms));
  for(var j=l;j<p.c;j+=64){
    var v=(x[p.a+off+j]-mean)*scale*f(p.d+j);
    if(!rms){v+=f(p.e+j);}
    x[p.b+off+j]=v;
  }
}

@compute @workgroup_size(128)
fn waves(@builtin(global_invocation_id) id:vec3u){
  let g=linear(id);
  if(g>=(2*p.b-1)*p.c){return;}
  let angle=(f32(p.b-1)-f32(g/p.c))*pow(10000.,-f32(g%p.c/2*2)/f32(p.c));
  x[p.a+g]=select(sin(angle),cos(angle),g%2==1);
}
@compute @workgroup_size(128)
fn rotate(@builtin(global_invocation_id) id:vec3u){
  let g=linear(id);
  if(g>=p.e){return;}
  let h=p.d/2; let col=g%h; let j=g/h*p.d+col;
  let angle=f32(j/p.c)*pow(10000.,-f32(col)/f32(h));
  for(var i=0u;i<2;i++){
    let off=select(p.a,p.b,i==1)+j;
    let a=x[off]; let b=x[off+h];
    x[off]=a*cos(angle)-b*sin(angle);
    x[off+h]=b*cos(angle)+a*sin(angle);
  }
}

@compute @workgroup_size(128)
fn scores(@builtin(global_invocation_id) id:vec3u){
  let g=linear(id); let t=p.d; let d=p.e; let e=p.f;
  if(g>=t*t*p.j){return;}
  let h=g/(t*t); let i=g/t%t; let j=g%t;
  let qa=p.a+i*d+h*e;
  let ka=p.b+j*d+h*e;
  var v=0.;
  if(p.g==NONE){
    for(var u=0u;u<e/4;u++){
      v+=dot(load4(qa+u*4),load4(ka+u*4));
    }
  }else{
    let rel=p.i+(t-1-i+j)*d+h*e;
    for(var u=0u;u<e/4;u++){
      let c=h*e+u*4;
      let q=load4(qa+u*4);
      v+=dot(q+four(p.g+c),load4(ka+u*4))+dot(q+four(p.h+c),load4(rel+u*4));
    }
  }
  x[p.c+g]=v*inverseSqrt(f32(e));
}
@compute @workgroup_size(64)
fn softmax(@builtin(workgroup_id) row:vec3u,@builtin(local_invocation_index) l:u32){
  let off=p.a+row.x*p.b;
  var a=-1e30;
  for(var j=l;j<p.b;j+=64){a=max(a,x[off+j]);}
  let m=reduce(a,l,true);
  var sum=0.;
  for(var j=l;j<p.b;j+=64){let e=exp(x[off+j]-m);x[off+j]=e;sum+=e;}
  let inv=1./reduce(sum,l,false);
  for(var j=l;j<p.b;j+=64){x[off+j]*=inv;}
}
@compute @workgroup_size(128)
fn apply_attention(@builtin(global_invocation_id) id:vec3u){
  let g=linear(id);let t=p.d;let d=p.e;
  if(g>=t*d){return;}
  let h=g%d/p.f; let row=(h*t+g/d)*t;
  var v=0.;
  for(var j=0u;j<t;j++){v+=x[p.a+row+j]*x[p.b+j*d+g%d];}
  x[p.c+g]=v;
}

@compute @workgroup_size(128)
fn glu(@builtin(global_invocation_id) id:vec3u){
  let g=linear(id);
  if(g>=p.c){return;}
  let i=p.a+g/p.d*2*p.d+g%p.d;
  x[p.b+g]=x[i]/(1.+exp(-x[i+p.d]));
}
@compute @workgroup_size(128)
fn depthwise(@builtin(global_invocation_id) id:vec3u){
  let g=linear(id); let d=p.d;
  if(g>=p.c*d){return;}
  let c=g%d;
  var v=0.;
  if(p.f!=NONE){v=f(p.f+c);}
  for(var j=0u;j<9;j++){
    let row=g/d+j-4;
    if(row<p.c){v+=x[p.a+row*d+c]*f(p.e+c*9+j);}
  }
  v=(v-f(p.i+c))*inverseSqrt(f(p.j+c)+1e-5)*f(p.g+c)+f(p.h+c);
  x[p.b+g]=act(v,2);
}
