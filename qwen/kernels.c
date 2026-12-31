// Single-worker SIMD kernels for Tell's Qwen3-ASR graph. The host reserves
// weight groups and a reusable activation arena after __heap_base.
#include <wasm_simd128.h>
#define EXPORT(name) __attribute__((export_name(#name)))
#define IMPORT(name) __attribute__((import_module("math"),import_name(#name)))
IMPORT(log10) float log10f(float);
IMPORT(sin) float sinf(float);
IMPORT(cos) float cosf(float);
IMPORT(exp) float expf(float);
IMPORT(tanh) float tanhf(float);
IMPORT(pow) float powf(float,float);
typedef float vec __attribute__((vector_size(16)));
static inline vec load(const float *p){return (vec)wasm_v128_load(p);}
static inline void store(float *p,vec v){wasm_v128_store(p,(v128_t)v);}
static inline float sum(vec v){return (v[0]+v[1])+(v[2]+v[3]);}
static inline float dot(const float *a,const float *b,int n){
    vec v={0};
    for(int j=0;j<n;j+=4) v+=load(a+j)*load(b+j);
    return sum(v);
}

static float re[201][400],im[201][400];
EXPORT(init) void init(const float *window){
    for(int i=0;i<=200;i++) for(int j=0;j<400;j++){
        float angle=(i*j%400)*(6.28318530718f/400);
        re[i][j]=cosf(angle)*window[j];
        im[i][j]=sinf(angle)*window[j];
    }
}

// Centered 25 ms frames with reflected boundaries. Normalize against
// the maximum log energy of the complete phrase, before chunk padding.
EXPORT(features) void features(float *pcm,int samples,const float *filters,float *out){
    float frame[400], power[201], peak=-10;
    int frames=samples/160;
    for(int i=0;i<frames;i++){
        for(int j=0;j<400;j++){
            int t=i*160+j-200;
            frame[j]=pcm[t<0?-t:t>=samples?2*samples-2-t:t];
        }
        for(int j=0;j<=200;j++){
            float a=dot(frame,re[j],400),b=dot(frame,im[j],400);
            power[j]=a*a+b*b;
        }
        for(int j=0;j<128;j++){
            float v=dot(filters+201*j,power,200)+filters[201*j+200]*power[200];
            v=log10f(v>1e-10f?v:1e-10f);
            if(v>peak) peak=v;
            out[i*128+j]=v;
        }
    }
    for(int i=0;i<frames*128;i++) out[i]=1+(out[i]<peak-8?peak-8:out[i])*0.25f;
}

typedef unsigned char byte;
static float halves[65536];
EXPORT(tables) void tables(void){
    for(int i=0;i<65536;i++){
        int exp=(i>>10)&31;
        union { unsigned bits; float f; } u={((unsigned)(i&32768)<<16) | ((exp+112)<<23) | ((i&1023)<<13)};
        halves[i]=exp?u.f:(i&1023)*(i&32768?-0x1p-24f:0x1p-24f);
    }
}
static inline float half(const byte *p){return halves[p[0]+256*p[1]];}
static inline float gelu(float a){return 0.5f*a*(1+tanhf(0.79788456f*a*(1+0.044715f*a*a)));}
static inline vec bytes4(v128_t a){
    return (vec)wasm_f32x4_convert_i32x4(wasm_i32x4_extend_low_i16x8(wasm_i16x8_extend_low_i8x16(a)));
}
static inline vec expand(const byte *p,int shift){
    v128_t q=wasm_v128_load32_zero(p);
    return bytes4(wasm_v128_and(wasm_u32x4_shr(q,shift),wasm_i8x16_splat(15)));
}
static inline void unpack(float *out,const byte *w,int k,int kind){
    if(kind==1){
        for(int i=0;i<k;i++) out[i]=half(w+i*2);
    }else if(kind==8){
        for(int i=0;i<k;i+=32,w+=34){
            float d=half(w);
            for(int j=0;j<32;j+=4) store(out+i+j,bytes4(wasm_v128_load32_zero(w+2+j))*d);
        }
    }else{
        for(int i=0;i<k;i+=256,w+=144){
            float d=half(w),m=half(w+2);
            for(int g=0;g<8;g++){
                int a=w[4+g%4],b=w[8+g%4],c=w[12+g%4];
                float scale=d*(g<4?a&63:(c&15)|((a>>2)&48));
                float offset=m*(g<4?b&63:(c>>4)|((b>>2)&48));
                for(int j=0;j<32;j+=4){
                    vec q=expand(w+16+g/2*32+j,(g%2)*4);
                    store(out+i+g*32+j,q*scale-offset);
                }
            }
        }
    }
}

// Pack sixteen output columns at a time. Each weight tile is reused
// across the mel frames or prompt tokens before moving to the next.
static float tile[16][7680],packed[7680][16];
static void product(const float *a,float *b,int m,int k,int n){
    // The row stride is large. Transpose a 4x4 block in registers.
    for(int i=0;i<k;i+=4) for(int j=0;j<16;j+=4){
        v128_t a0=wasm_v128_load(tile[j]+i), a1=wasm_v128_load(tile[j+1]+i);
        v128_t a2=wasm_v128_load(tile[j+2]+i), a3=wasm_v128_load(tile[j+3]+i);
        v128_t l=wasm_i32x4_shuffle(a0,a1,0,4,1,5),h=wasm_i32x4_shuffle(a0,a1,2,6,3,7);
        v128_t u=wasm_i32x4_shuffle(a2,a3,0,4,1,5),v=wasm_i32x4_shuffle(a2,a3,2,6,3,7);
        wasm_v128_store(packed[i]+j,wasm_i64x2_shuffle(l,u,0,2));
        wasm_v128_store(packed[i+1]+j,wasm_i64x2_shuffle(l,u,1,3));
        wasm_v128_store(packed[i+2]+j,wasm_i64x2_shuffle(h,v,0,2));
        wasm_v128_store(packed[i+3]+j,wasm_i64x2_shuffle(h,v,1,3));
    }
    int row=0;
    for(;row+4<=m;row+=4){
        vec acc[4][4]={0};
        for(int i=0;i<k;i++){
            #pragma clang loop unroll(full)
            for(int r=0;r<4;r++){
                float v=a[(row+r)*k+i];
                #pragma clang loop unroll(full)
                for(int j=0;j<4;j++){
#ifdef __wasm_relaxed_simd__
                    acc[r][j]=(vec)wasm_f32x4_relaxed_madd(wasm_v128_load(packed[i]+4*j),
                                                           wasm_f32x4_splat(v),(v128_t)acc[r][j]);
#else
                    acc[r][j]+=load(packed[i]+4*j)*v;
#endif
                }
            }
        }
        for(int r=0;r<4;r++) for(int j=0;j<4;j++) store(b+(row+r)*n+j*4,acc[r][j]);
    }
    for(;row<m;row++) for(int j=0;j<16;j++) b[row*n+j]=dot(a+row*k,tile[j],k);
}
#ifdef __wasm_relaxed_simd__
// One symmetric int8 activation block per Q4_K superblock. The unsigned
// 4-bit operand fits relaxed dot's seven-bit range on both ARM and x86.
static void mv(const float *a,const byte *weights,float *out,int n,int k,int act,int add){
    signed char q[3072];
    int sums[96];
    float scale[12];
    for(int i=0;i<k;i+=256){
        float peak=0;
        for(int j=0;j<256;j++){
            float v=__builtin_fabsf(a[i+j]);
            if(v>peak) peak=v;
        }
        float inv=peak?127/peak:0;
        scale[i/256]=peak/127;
        for(int j=0;j<256;j+=32){
            int s=0;
            for(int u=0;u<32;u++){
                int idx=i+j+u;
                q[idx]=(int)__builtin_nearbyintf(a[idx]*inv);
                s+=q[idx];
            }
            sums[(i+j)/32]=s;
        }
    }
    const byte *w=weights;
    for(int r=0;r<n;r++){
        float z=0;
        for(int i=0;i<k;i+=256,w+=144){
            v128_t accum=wasm_i32x4_splat(0);
            int sub=0;
            #pragma clang loop unroll(full)
            for(int g=0;g<8;g++){
                int lo=w[4+g%4],mid=w[8+g%4],hi=w[12+g%4];
                int s=g<4?lo&63:(hi&15)|((lo>>2)&48);
                int m=g<4?mid&63:(hi>>4)|((mid>>2)&48);
                sub+=m*sums[i/32+g];
                v128_t d=wasm_i32x4_splat(0);
                for(int j=0;j<32;j+=16){
                    v128_t packed=wasm_v128_load(w+16+g/2*32+j);
                    v128_t nibble=g%2?wasm_u8x16_shr(packed,4):wasm_v128_and(packed,wasm_i8x16_splat(15));
                    d=wasm_i32x4_relaxed_dot_i8x16_i7x16_add(wasm_v128_load(q+i+g*32+j),nibble,d);
                }
                accum=wasm_i32x4_add(accum,wasm_i32x4_mul(d,wasm_i32x4_splat(s)));
            }
            int total=wasm_i32x4_extract_lane(accum,0)+wasm_i32x4_extract_lane(accum,1)
                     +wasm_i32x4_extract_lane(accum,2)+wasm_i32x4_extract_lane(accum,3);
            z+=scale[i/256]*(half(w)*total-half(w+2)*sub);
        }
        if(act==2) z=z/(1+expf(-z));
        out[r]=add==1?out[r]+z:add==3?out[r]*z:z;
    }
}
#endif

EXPORT(matrix) void matrix(float *a,const byte *w,float *b,int m,int n,int k,const float *bias,int act,int add,int kind){
#ifdef __wasm_relaxed_simd__
    if(m==1 && kind==12 && k<=3072 && !bias){
        mv(a,w,b,n,k,act,add);
        return;
    }
#endif
    int stride=kind==1?k*2:kind==8?k/32*34:k/256*144;
    for(int col=0;col<n;col+=16){
        if(m==1){
            for(int j=0;j<16;j++,w+=stride){
                unpack(tile[0],w,k,kind);
                float z=dot(a,tile[0],k)+(bias?bias[col+j]:0);
                if(act==1) z=gelu(z);
                if(act==2) z=z/(1+expf(-z));
                float *p=b+col+j;
                *p=add==1?*p+z:add==3?*p*z:z;
            }
        }else{
            for(int j=0;j<16;j++,w+=stride) unpack(tile[j],w,k,kind);
            // Save the residual before overwriting this output tile.
            float old[160][16];
            if(add) for(int r=0;r<m;r++) for(int j=0;j<16;j+=4)
                store(old[r]+j,load(b+col+r*n+j));
            product(a,b+col,m,k,n);
            if(bias || act || add) for(int r=0;r<m;r++) for(int j=0;j<16;j++){
                float *p=b+col+r*n+j;
                float z=*p+(bias?bias[col+j]:0);
                if(act==1) z=gelu(z);
                if(act==2) z=z/(1+expf(-z));
                *p=add==1?old[r][j]+z:add==3?old[r][j]*z:z;
            }
        }
    }
}

EXPORT(conv_first) void conv_first(float *a,float *b,int t,const byte *w,const float *bias){
    for(int c=0;c<480;c++) unpack(tile[0]+9*c,w+18*c,9,1);
    for(int i=0;i<t;i+=2) for(int j=0;j<128;j+=2){
        float src[9];
        for(int k=0;k<9;k++){
            int y=i+k%3-1,x=j+k/3-1;
            src[k]=(y>=0 && y<t && x>=0 && x<128)?a[y*128+x]:0;
        }
        for(int c=0;c<480;c++){
            float s=bias[c];
            for(int k=0;k<9;k++) s+=src[k]*tile[0][9*c+k];
            *b++=gelu(s);
        }
    }
}
EXPORT(patches) void patches(float *a,float *b,int t,int bins){
    for(int i=0;i<t;i+=2) for(int j=0;j<bins;j+=2){
        for(int k=0;k<9;k++){
            int y=i+k%3-1,x=j+k/3-1;
            if(y>=0 && y<t && x>=0 && x<bins){
                float *p=a+(y*bins+x)*480;
                for(int c=0;c<480;c++) b[9*c+k]=p[c];
            }else for(int c=0;c<480;c++) b[9*c+k]=0;
        }
        b+=4320;
    }
}
EXPORT(channels) void channels(float *a,float *b,int n){
    for(int i=0;i<n;i++) b[i]=a[i/7680*7680+i%16*480+i/16%480];
}
EXPORT(position) void position(float *a,int n){
    for(int i=0;i<n;i+=896) for(int j=0;j<448;j++){
        float angle=(i/896%13)*powf(10000,-j/447.f);
        a[i+j]+=sinf(angle);
        a[i+j+448]+=cosf(angle);
    }
}
EXPORT(norm) void norm(float *a,float *b,int k,const float *w,const float *bias,int m){
    for(int i=0;i<m;i++,a+=k,b+=k){
        float mean=0;
        if(bias){
            for(int j=0;j<k;j++) mean+=a[j];
            mean/=k;
        }
        vec s={0};
        for(int j=0;j<k;j+=4){vec v=load(a+j)-mean;s+=v*v;}
        float scale=1/__builtin_sqrtf(sum(s)/k+(bias?1e-5f:1e-6f));
        for(int j=0;j<k;j++) b[j]=(a[j]-mean)*scale*w[j]+(bias?bias[j]:0);
    }
}

static void attend(float *q,float *k,float *v,float *out,int n,int stride,int width){
    float scores[512], mx=-1e30f,total=0;
    for(int i=0;i<n;i++){
        float a=dot(q,k+i*stride,width)/__builtin_sqrtf(width);
        if(a>mx) mx=a;
        scores[i]=a;
    }
    for(int i=0;i<n;i++) total+=scores[i]=expf(scores[i]-mx);
    for(int j=0;j<width;j+=4){
        vec s={0};
        for(int i=0;i<n;i++) s+=load(v+i*stride+j)*scores[i];
        store(out+j,s/total);
    }
}
EXPORT(encode_attention) void encode_attention(float *q,float *k,float *v,float *out,int m){
    for(int i=0;i<m;i++) for(int h=0;h<896;h+=64)
        attend(q+i*896+h,k+h,v+h,out+i*896+h,m,896,64);
}
EXPORT(embed) void embed(float *out,const byte *w,int token){unpack(out,w+token*576,1024,12);}

EXPORT(cache) void cache(float *q,float *k,float *v,float *kc,float *vc,int m,int pos){
    for(int i=0;i<m;i++){
        int t=m==1?pos:i;
        for(int j=0;j<64;j++){
            float angle=t*powf(1000000,-j/64.f);
            float s=sinf(angle),c=cosf(angle);
            for(int h=0;h<2048;h+=128){
                float *a=q+i*2048+h+j;
                float u=a[0],b=a[64];
                a[0]=u*c-b*s; a[64]=b*c+u*s;
                if(h<1024){
                    float *z=k+i*1024+h+j,*dst=kc+t*1024+h+j;
                    dst[0]=z[0]*c-z[64]*s; dst[64]=z[64]*c+z[0]*s;
                }
            }
        }
        for(int j=0;j<1024;j+=4) store(vc+t*1024+j,load(v+i*1024+j));
    }
}
EXPORT(decode_attention) void decode_attention(float *q,float *k,float *v,float *out,int m,int pos){
    for(int i=0;i<m;i++) for(int h=0;h<16;h++){
        int off=i*2048+h*128;
        attend(q+off,k+h/2*128,v+h/2*128,out+off,(m==1?pos:i)+1,1024,128);
    }
}
EXPORT(best) int best(float *p,int n){
    int id=0;
    for(int i=1;i<n;i++) if(p[i]>p[id]) id=i;
    return id;
}
