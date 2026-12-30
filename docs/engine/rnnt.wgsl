// Single-piece beam1_logits / beam1_step from tinyasr.blood, rewritten
// for 64-lane WGSL groups. Each frame has four candidate nodes. A node
// stores the token and its parent's one-based index. Zero is the root.
// State = [count, heads[4], scores[4], nodes...]. The frame is implicit.
@compute @workgroup_size(128)
fn predict(@builtin(global_invocation_id) gid:vec3u) {
  let h=gid.x/512; let j=gid.x%512;
  if(h>=u32(x[p.a])){return;}
  var node=u32(x[p.a+1+h]);
  var a=0.;
  for(var i=0u;i<p.e;i++){
    var id=0u;
    if(node!=0){
      id=u32(x[p.a+9+2*(node-1)]);
      node=u32(x[p.a+10+2*(node-1)]);
    }
    for(var q=0u;q<4;q++){
      a+=w[p.c+id*512+(j/4)*4+q]*w[p.d+(j*4+q)*p.e+p.e-1-i];
    }
  }
  x[p.b+gid.x]=max(a,0.);
}

// Project each prediction and add the current encoder projection.
@compute @workgroup_size(128)
fn joint(@builtin(global_invocation_id) gid:vec3u){
  let h=gid.x/512; let j=gid.x%512;
  if(h>=u32(x[p.a])){return;}
  var a=w[p.e+j];
  for(var i=0u;i<512;i++){a+=x[p.b+h*512+i]*w[p.d+j*512+i];}
  x[p.c+gid.x]=tanh(a+x[p.f+j]);
}

@compute @workgroup_size(128)
fn beam_logits(@builtin(global_invocation_id) gid:vec3u){
  let h=gid.x/p.g;
  if(h>=u32(x[p.a])){return;}
  let id=u32(x[p.f+gid.x%p.g]);
  var a=w[p.e+id];
  for(var i=0u;i<512;i++){a+=x[p.b+h*512+i]*w[p.d+id*512+i];}
  x[p.c+gid.x]=a;
}

var<workgroup> index:array<u32,64>;
var<workgroup> best:array<u32,4>;
var<workgroup> score:array<f32,4>;
fn before(a:f32,i:u32,b:f32,j:u32)->bool{return a>b || (a==b && i<j);}

fn same_tokens(base:u32,first:u32,second:u32)->bool{
  var a=first; var b=second;
  while(a!=b){
    if(a==0 || b==0){return false;}
    if(x[base+2*a]!=x[base+2*b]){return false;}
    a=u32(x[base+2*a+1]); b=u32(x[base+2*b+1]);
  }
  return true;
}

@compute @workgroup_size(64)
fn beam_step(@builtin(local_invocation_index) l:u32){
  let n=p.c; let state=p.a;
  let nh=u32(x[state]);
  var prior:array<f32,4>;
  // All lanes participate in all reductions, including inactive beams.
  for(var h=0u;h<4;h++){
    let base=p.b+h*n;
    var m=-1e30;
    for(var j=l;j<n;j+=64){m=max(m,x[base+j]);}
    let mx=reduce(m,l,true);
    var sum=0.;
    for(var j=l;j<n;j+=64){sum+=exp(x[base+j]-mx);}
    prior[h]=x[state+5+h]-mx-log(reduce(sum,l,false));
  }
  for(var rank=0u;rank<4;rank++){
    var v=-1e30; var id=0xffffffffu;
    for(var i=l;i<nh*n;i+=64){
      let s=x[p.b+i]+prior[i/n];
      if(rank>0 && !before(score[rank-1],best[rank-1],s,i)){continue;}
      if(before(s,i,v,id)){v=s;id=i;}
    }
    red[l]=v; index[l]=id;
    workgroupBarrier();
    for(var stride=32u;stride>0;stride>>=1){
      if(l<stride && before(red[l+stride],index[l+stride],red[l],index[l])){
        red[l]=red[l+stride];index[l]=index[l+stride];
      }
      workgroupBarrier();
    }
    if(l==0){score[rank]=red[0];best[rank]=index[0];}
    workgroupBarrier();
  }
  storageBarrier();
  if(l==0){
    var heads:array<u32,4>; var lp:array<f32,4>; var count=0u;
    for(var i=0u;i<4;i++){
      let c=best[i]; let id=u32(x[p.d+c%n]);
      var head=u32(x[state+1+c/n]);
      if(id!=0){
        let node=1+p.e*4+i;
        x[state+7+node*2]=f32(id);
        x[state+8+node*2]=f32(head);
        head=node;
      }
      var k=0u;
      while(k<count && !same_tokens(state+7,heads[k],head)){k++;}
      if(k==count){
        heads[k]=head;lp[k]=score[i];count++;
      }else{
        let hi=max(lp[k],score[i]);
        lp[k]=hi+log(1.+exp(min(lp[k],score[i])-hi));
      }
    }
    x[state]=f32(count);
    for(var i=0u;i<count;i++){x[state+1+i]=f32(heads[i]);x[state+5+i]=lp[i];}
  }
}
