// Exercise the same kernel independently of speech quality or model downloads.
import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {hasDot} from '../docs/engine/runtimes.js'

test('relaxed SIMD matches scalar Q4 and Q8 products and scale rounding',
  {skip:!hasDot || !process.env.TELL_TEST_DOT}, async () => {
    const bytes = execFileSync('clang', [
      '--target=wasm32','-O3','-ffp-contract=off','-nostdlib','-msimd128','-mrelaxed-simd',
      '-DSYMBOL="tell_quant"','-Wl,--no-entry','-Wl,--export=tell_quant',
      fileURLToPath(new URL('../blood/dot.c',import.meta.url)),'-o','-'
    ])
    const {instance} = await WebAssembly.instantiate(bytes)
    const {memory, tell_quant} = instance.exports
    const f = Math.fround
    const groups = 7, first = 2, rowGroups = (first+4)*groups
    // Reserve space above the linker stack for the largest panel and input.
    const base = memory.grow(10)*65536
    const weights = new Float32Array(memory.buffer,5120,16*groups)
    const scales = new Float32Array(memory.buffer,8192,rowGroups)
    const sums = new Int32Array(memory.buffer,9216,rowGroups)
    const out = new Float32Array(memory.buffer,10240,64)
    new BigUint64Array(memory.buffer,11264,2).set([BigInt(out.byteOffset),64n])
    for (let i=0; i<weights.length; i++) weights[i] = (i-35)/717
    for (let i=0; i<rowGroups; i++) scales[i] = (i+1)/317
    for (const width of [32,64,128,288,384,512,2432,4096]) {
      const panel = new Uint8Array(memory.buffer,base,width*16*groups)
      const q = new Int8Array(memory.buffer,base+panel.length,width*rowGroups)
      sums.fill(0)
      for (let i=0; i<panel.length; i++) panel[i] = (i*71 + (i>>6)*13) & 255
      for (let i=0; i<q.length; i++) {
        q[i] = i%5 === 0 ? -127 : i%5 === 1 ? 127 : (i*37)%255-127
        sums[Math.floor(i/width)] += q[i]
      }
      for (const small of [0,1]) for (let rows=1; rows<=4; rows++) {
        out.fill(NaN)
        const bytes = panel.length >> small
        const words = (first+rows)*groups*width/4
        const run = (length,count) => tell_quant(panel.byteOffset,BigInt(length),weights.byteOffset,BigInt(weights.length),
          q.byteOffset,BigInt(count),scales.byteOffset,BigInt(scales.length),
          sums.byteOffset,BigInt(sums.length),11264,groups,first,rows,small,width)
        assert.throws(()=>run(bytes-1,words),WebAssembly.RuntimeError)
        assert.throws(()=>run(bytes,words-1),WebAssembly.RuntimeError)
        run(bytes,words)
        for (let r=0; r<rows; r++) for (let j=0; j<16; j++) {
          let total = 0
          for (let c=0; c<groups; c++) {
            const g = (first+r)*groups+c
            let dot = 0
            for (let k=0; k<width; k++) {
              const word = k>>2
              const block = (c*width/4+word) >> small
              const w = panel[block*64+j*4+(k%4)]
              const value = small ? ((w >> ((word%2)*4)) & 15)-8 : w-128
              dot += value*q[g*width+k]
            }
            total = f(total + f(dot*f(weights[c*16+j]*scales[g])))
          }
          assert.equal(out[r*16+j],total)
        }
        assert.ok(out.subarray(rows*16).every(Number.isNaN))
      }
    }
  })
