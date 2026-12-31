// First layer has just one input channel. GGML orders each 3x3
// filter by time, then frequency, then input and output channel.
@compute @workgroup_size(128)
fn conv_first(@builtin(global_invocation_id) id:vec3u){
  let g=linear(id);
  if(g>=(p.c+1)/2*64*480){return;}
  let ch=g%480; let t=g/480/64; let bin=g/480%64;
  var sum=f(p.e+ch);
  for(var i=0u;i<9;i++){
    let y=2*t+i%3-1; let z=2*bin+i/3-1;
    if(y<p.c && z<128){sum+=x[p.a+y*128+z]*half_at(p.d*4+2*(ch*9+i));}
  }
  x[p.b+g]=act(sum,1);
}
@compute @workgroup_size(128)
fn patches(@builtin(global_invocation_id) id:vec3u){
  let g=linear(id);
  if(g>=p.e){return;}
  let row=g/4320;
  let t=row/(p.d/2)*2+g%3-1;
  let bin=row%(p.d/2)*2+g/3%3-1;
  var v=0.;
  if(t<p.c && bin<p.d){v=x[p.a+(t*p.d+bin)*480+g/9%480];}
  x[p.b+g]=v;
}
@compute @workgroup_size(128)
fn channels(@builtin(global_invocation_id) id:vec3u){
  let g=linear(id);
  if(g<p.c){x[p.b+g]=x[p.a+g/7680*7680+g%16*480+g/16%480];}
}
@compute @workgroup_size(128)
fn position(@builtin(global_invocation_id) id:vec3u){
  let g=linear(id);
  if(g>=p.b){return;}
  let angle=f32(g/896%13)*pow(10000.,-f32(g%448)/447.);
  x[p.a+g]+=select(sin(angle),cos(angle),g%896>=448);
}
@compute @workgroup_size(128)
fn qwen_embed(@builtin(global_invocation_id) id:vec3u){
  let i=id.x*4;
  let row=i/1024;
  if(row>=p.e){return;}
  let pos=select(row,seq[0],p.e==1);
  var a:vec4f;
  if(pos>=9 && pos<9+p.d){a=vectors[(p.c+(pos-9)*1024+i%1024)/4];}
  else{a=weights(p.b,seq[8+pos]*1024+i%1024,12);}
  vectors[(p.a+i)/4]=a;
}
@compute @workgroup_size(128)
fn qwen_cache(@builtin(global_invocation_id) id:vec3u){
  let row=id.x/1024;
  let pos=select(row,seq[0],p.f==1);
  let j=id.x%1024;
  let angle=f32(pos)*pow(1000000.,-f32(j%64)/64.);
  let s=sin(angle); let c=cos(angle);
  let a=p.a+row*2048+j/64*128+j%64;
  let u=x[a]; let v=x[a+64];
  x[a]=u*c-v*s; x[a+64]=v*c+u*s;
  let b=p.b+id.x;
  x[p.d+pos*1024+j]=x[b]*c+select(-x[b+64],x[b-64],j%128>=64)*s;
  x[p.e+pos*1024+j]=x[p.c+id.x];
}
// Each pair of query heads shares one cached key/value head.
@compute @workgroup_size(128)
fn qwen_attention(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) l:u32){
  let row=group.x/16;
  let n=select(row,seq[0],p.e==1)+1;
  let off=group.x%16/2*128;
  let a=p.a+group.x*128;
  var mx=-1e30;
  for(var i=l;i<n;i+=128){
    var v=0.;
    for(var j=0u;j<128;j+=4){v+=dot(load4(a+j),load4(p.b+i*1024+off+j));}
    scoresRow[i]=v*inverseSqrt(128.);
    mx=max(mx,scoresRow[i]);
  }
  let m=reduceN(mx,l,true,128);
  var sum=0.;
  for(var i=l;i<n;i+=128){
    let v=exp(scoresRow[i]-m); scoresRow[i]=v; sum+=v;
  }
  let denom=reduceN(sum,l,false,128);
  var v=0.;
  for(var i=0u;i<n;i++){v+=scoresRow[i]*x[p.c+i*1024+off+l];}
  x[p.d+group.x*128+l]=v/denom;
}
