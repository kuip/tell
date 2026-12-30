// Single-utterance WebGPU port of tinyasr.blood kernels.metal, Apache-2.0.
// p contains element offsets and dimensions, one dynamic uniform per dispatch.
struct Params {
  a:u32, b:u32, c:u32, d:u32, e:u32, f:u32, g:u32, h:u32,
  i:u32, j:u32, k:u32, l:u32, m:u32, n:u32, o:u32, q:u32,
}
@group(0) @binding(0) var<storage,read> w:array<f32>;
@group(0) @binding(1) var<storage,read_write> x:array<f32>;
@group(0) @binding(2) var<uniform> p:Params;

fn swoosh(v:f32, left:bool) -> f32 {
  let z = v-select(1.,4.,left);
  return max(z,0.)+log(1.+exp(-abs(z)))-0.08*v-select(0.3132617,0.035,left);
}

// 32 x 32 tile, 4 rows and 4 outputs per invocation. Transpose the
// weight tile in shared memory. All lanes participate at ragged edges.
@group(0) @binding(0) var<storage,read> w4:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> x4:array<vec4f>;
var<workgroup> tileX:array<vec4f,128>;
var<workgroup> tileW:array<vec4f,128>;
@compute @workgroup_size(8,8)
fn mm(@builtin(workgroup_id) b:vec3u, @builtin(local_invocation_id) t:vec3u,
      @builtin(local_invocation_index) lane:u32) {
  let m=p.d; let n=p.e; let k=p.f;
  let r=b.y*32; let c=b.x*32;
  var sums:array<vec4f,4>;
  for(var base=0u;base<k;base+=16) {
    for(var a=lane;a<128;a+=64) {
      let row=a/4; let q=base+a%4*4;
      var av=vec4f(0.); var bv=vec4f(0.);
      if(q<k && row+r<m) {
        let i=p.a+(row+r)*k+q;
        if(p.j==0) { av=x4[i/4]; }
        else { av=w4[i/4]; }
      }
      if(q<k && row+c<n) {
        let i=p.b+(row+c)*k+q;
        bv=w4[i/4];
      }
      let slot=(row/4+row%4*8)*4+a%4;
      tileX[slot]=av; tileW[slot]=bv;
    }
    workgroupBarrier();
    for(var z=0u;z<4;z++) {
      let i=t.x*4+z;
      let weights=transpose(mat4x4f(tileW[i],tileW[i+32],tileW[i+64],tileW[i+96]));
      for(var u=0u;u<4;u++) {
        sums[u]+=weights*tileX[t.y*4+u*32+z];
      }
    }
    workgroupBarrier();
  }
  for(var u=0u;u<4;u++) {
    let row=r+t.y*4+u;
    if(row>=m){break;}
    let col=c+t.x*4;
    if(col>=n){break;}
    let i=(p.c+row*n+col)/4;
    var a=sums[u];
    if(p.g!=0xffffffffu){a+=w4[(p.g+col)/4];}
    if(p.h!=0){
      let z=a-select(1.,4.,p.h==1);
      a=max(z,vec4f(0.))+log(1.+exp(-abs(z)))-0.08*a-select(0.3132617,0.035,p.h==1);
    }
    if(p.i!=0){a+=x4[i];}
    x4[i]=a;
  }
}

@compute @workgroup_size(128)
fn conv3(@builtin(global_invocation_id) gid:vec3u) {
  let g=gid.x;
  if(g>=p.e*640){return;}
  let c=g%8; let f=g/8%80; let t=g/640;
  var a=w[p.c+c];
  for(var j=0u;j<9;j++){
    let col=f+j%3-1;
    if(col<80){a+=w[p.b+c*9+j]*x[p.a+(t+j/3)*80+col];}
  }
  x[p.d+g]=swoosh(a,false);
}

@compute @workgroup_size(256)
fn im2col3(@builtin(global_invocation_id) gid:vec3u) {
  let g=gid.x; let nc=p.d;
  if(g>=p.c){return;}
  let k=g/nc%9; let row=g/(9*nc);
  let i=row/p.e*p.g+k/3; let j=row%p.e*2+k%3;
  x[p.b+g]=x[p.a+(i*p.f+j)*nc+g%nc];
}

@compute @workgroup_size(128)
fn dw7(@builtin(global_invocation_id) gid:vec3u) {
  let g=gid.x;
  if(g>=p.e*2432){return;}
  let c=g%128; let f=g/128%19; let t=g/2432;
  var a=w[p.c+c];
  for(var j=0u;j<49;j++){
    let col=f+j%7-3; let row=t+j/7-3;
    if(col<19 && row<p.e){a+=w[p.b+c*49+j]*x[p.a+(row*19+col)*128+c];}
  }
  x[p.d+g]=a;
}

// Full-context relative attention, query/key width 32, position width 4.
@compute @workgroup_size(256)
fn scores(@builtin(global_invocation_id) gid:vec3u) {
  let g=gid.x; let t=p.d; let heads=p.e; let width=heads*68;
  if(g>=t*t*heads){return;}
  let j=g%t; let i=g/t%t; let h=g/(t*t);
  let q=p.a+i*width+h*32; let k=p.a+j*width+(heads+h)*32;
  let pq=p.a+i*width+heads*64+h*4; let pr=p.b+((t-1-i+j)*heads+h)*4;
  var a=0.;
  for(var u=0u;u<32;u++){a+=x[q+u]*x[k+u];}
  for(var u=0u;u<4;u++){a+=x[pq+u]*x[pr+u];}
  x[p.c+g]=a;
}

var<workgroup> red:array<f32,64>;
fn reduce(v:f32,l:u32,largest:bool)->f32{
  red[l]=v;
  workgroupBarrier();
  for(var s=32u;s>0;s>>=1){
    if(l<s){red[l]=select(red[l]+red[l+s],max(red[l],red[l+s]),largest);}
    workgroupBarrier();
  }
  let result=red[0];
  workgroupBarrier();
  return result;
}

@compute @workgroup_size(64)
fn softmax_rows(@builtin(workgroup_id) row:vec3u,@builtin(local_invocation_index) l:u32){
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
fn attn_apply(@builtin(global_invocation_id) gid:vec3u){
  let g=gid.x; let t=p.d; let width=p.e;
  if(g>=t*width){return;}
  let h=g%width/p.f; let row=p.a+(h*t+g/width)*t;
  var v=0.;
  for(var j=0u;j<t;j++){v+=x[row+j]*x[p.b+j*width+g%width];}
  if(p.g!=0){v*=x[p.g+g/width*3*width+2*width+g%width];}
  x[p.c+g]=v;
}

@compute @workgroup_size(128)
fn gate(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x; let d=p.d;
  if(i>=p.c){return;}
  let z=p.a+i/d*d*p.e+i%d;
  if(p.e==3){x[p.b+i]=x[z+d]*tanh(x[z]);}
  else{x[p.b+i]=x[z]/(1.+exp(-x[z+d]));}
}

@compute @workgroup_size(128)
fn conv_dw(@builtin(global_invocation_id) gid:vec3u){
  let g=gid.x; let t=p.c; let d=p.d; let k=p.e;
  if(g>=t*d){return;}
  let c=g%d; let i=g/d; let lp=k/2;
  var a=w[p.g+c]; var b=w[p.i+c]; var scale=1.;
  for(var j=0u;j<k;j++){
    let row=i+j-lp;
    if(row<t){
      let y=x[p.a+row*d+c];
      if(j<=lp){a+=w[p.f+c*(lp+1)+j]*y;}
      b+=w[p.h+c*k+j]*y;
    }
  }
  if(i<k){scale+=w[p.j+c*k+i];}
  if(i+k>=t){scale+=w[p.j+d*k+c*k+i+k-t];}
  x[p.b+g]=swoosh(a+b*scale,false);
}

@compute @workgroup_size(64)
fn biasnorm(@builtin(workgroup_id) row:vec3u,@builtin(local_invocation_index) l:u32){
  let d=p.b; let off=row.x*d;
  var a=0.;
  for(var j=l;j<d;j+=64){let v=x[p.a+off+j]-w[p.c+j];a+=v*v;}
  let scale=exp(w[p.d])*inverseSqrt(reduce(a,l,false)/f32(d));
  for(var j=l;j<d;j+=64){
    var v=x[p.a+off+j]*scale;
    if(p.e!=0){let o=x[p.e+off+j];v=o+(v-o)*w[p.f+j];}
    else{v+=w[p.f+j];}
    x[p.a+off+j]=v;
  }
}

@compute @workgroup_size(128)
fn bypass(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;
  if(i>=p.c){return;}
  let c=i%p.d; let o=x[p.a+i];
  x[p.b+i]=o+(x[p.e+(i/p.d/p.f)*p.d+c]-o)*w[p.g+c];
}

@compute @workgroup_size(128)
fn copy_cols(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;
  if(i>=p.c){return;}
  let row=i/p.g; let col=p.f+i%p.g;
  x[p.b+row*p.e+col]=select(0.,x[p.a+row*p.d+col],col<p.d);
}

@compute @workgroup_size(128)
fn downsample(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x; let d=p.d;
  if(i>=p.c){return;}
  var a=0.;
  for(var j=0u;j<p.e;j++){
    a+=w[p.g+j]*x[p.a+min(i/d*p.e+j,p.f-1)*d+i%d];
  }
  x[p.b+i]=a;
}
