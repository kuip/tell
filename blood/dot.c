#include <stdint.h>
#include <wasm_simd128.h>
typedef unsigned u32;
typedef uint64_t u64;
typedef unsigned char u8;
typedef v128_t v;
// The first operand holds signed activations. The second must be in [0,127]
// so the result of relaxed dot is identical on ARM and x86. Even the two
// largest products fit in a signed 16-bit intermediate sum.
#define DOT(x, w, a) wasm_i32x4_relaxed_dot_i8x16_i7x16_add((x), (w), (a))

// One 16-column panel. Reuse each weight vector for up to four rows.
// Keep the same FP32 scale order as ears.linear.step8, without contraction.
static inline __attribute__((always_inline)) void tile(const u8 *panel, const float *sw,
                                                       const int *q, const float *sa,
                                                       const int *sum, float *out, u32 ng, u32 rows,
                                                       u32 small, u32 words) {
  for (u32 h = 0; h < 16; h += 8) {
    v acc[4][2] = {0};
    for (u32 c = 0; c < ng; ++c) {
      v d[4][2] = {0};
      if (small) {
#pragma clang loop unroll_count(4)
        for (u32 b = 0; b < words / 2; ++b) {
          const u8 *ptr = panel + c * words * 32 + b * 64 + h * 4;
          v m = wasm_i8x16_splat(15);
          v x = wasm_v128_load(ptr), y = wasm_v128_load(ptr + 16);
          v x0 = wasm_v128_and(x, m), y0 = wasm_v128_and(y, m);
          v x1 = wasm_u8x16_shr(x, 4), y1 = wasm_u8x16_shr(y, 4);
#pragma clang loop unroll(full)
          for (u32 r = 0; r < rows; ++r) {
            const int *a = q + (r * ng + c) * words + b * 2;
            v lo = wasm_v128_load32_splat(a), hi = wasm_v128_load32_splat(a + 1);
            d[r][0] = DOT(hi, x1, DOT(lo, x0, d[r][0]));
            d[r][1] = DOT(hi, y1, DOT(lo, y0, d[r][1]));
          }
        }
      } else {
        // Split offset-binary Q8 into low seven bits and a one-bit correction.
        v high[4][2] = {0};
#pragma clang loop unroll_count(8)
        for (u32 b = 0; b < words; ++b) {
          const u8 *ptr = panel + c * words * 64 + b * 64 + h * 4;
          v m = wasm_i8x16_splat(127);
          v x = wasm_v128_load(ptr), y = wasm_v128_load(ptr + 16);
          v x0 = wasm_v128_and(x, m), y0 = wasm_v128_and(y, m);
          v x1 = wasm_u8x16_shr(x, 7), y1 = wasm_u8x16_shr(y, 7);
          for (u32 r = 0; r < rows; ++r) {
            v a = wasm_v128_load32_splat(q + (r * ng + c) * words + b);
            d[r][0] = DOT(a, x0, d[r][0]);
            d[r][1] = DOT(a, y0, d[r][1]);
            high[r][0] = DOT(a, x1, high[r][0]);
            high[r][1] = DOT(a, y1, high[r][1]);
          }
        }
        for (u32 r = 0; r < rows; ++r)
          for (u32 j = 0; j < 2; ++j)
            d[r][j] = wasm_i32x4_add(d[r][j], wasm_i32x4_shl(high[r][j], 7));
      }
      v w0 = wasm_v128_load(sw + c * 16 + h), w1 = wasm_v128_load(sw + c * 16 + h + 4);
#pragma clang loop unroll(full)
      for (u32 r = 0; r < rows; ++r) {
        v off = wasm_i32x4_splat((small ? 8 : 128) * sum[r * ng + c]);
        v scale = wasm_v128_load32_splat(sa + r * ng + c);
        acc[r][0] = wasm_f32x4_add(
            acc[r][0], wasm_f32x4_mul(wasm_f32x4_convert_i32x4(wasm_i32x4_sub(d[r][0], off)),
                                      wasm_f32x4_mul(scale, w0)));
        acc[r][1] = wasm_f32x4_add(
            acc[r][1], wasm_f32x4_mul(wasm_f32x4_convert_i32x4(wasm_i32x4_sub(d[r][1], off)),
                                      wasm_f32x4_mul(scale, w1)));
      }
    }
    for (u32 r = 0; r < rows; ++r) {
      wasm_v128_store(out + r * 16 + h, acc[r][0]);
      wasm_v128_store(out + r * 16 + h + 4, acc[r][1]);
    }
  }
}

// Blood 0.0.23 wasm32 slice ABI. Read-only arguments are pointer/length
// pairs. The mutable output is a pointer to a slice descriptor.
typedef struct {
  float *data;
  u64 len;
} Output;
u8 tell_quant(const u8 *, u64, const float *, u64, const int *, u64, const float *, u64,
              const int *, u64, Output *, u32, u32, u32, u32, u32) __asm__(SYMBOL);
u8 tell_quant(const u8 *panel, u64 np, const float *sw, u64 nw, const int *q, u64 nq,
              const float *sa, u64 na, const int *sum, u64 ns, Output *t, u32 ng, u32 first,
              u32 rows, u32 small, u32 width) {
  // Keep the entire group in integer lanes until its shared scale is applied.
  if (!width || width > 4096 || width % 32 || !ng || first > UINT32_MAX - rows)
    __builtin_trap();
  const u32 words = width / 4;
  const u64 end = (u64)(first + rows) * ng;
  if (!rows || rows > 4 || small > 1 || ng > np / (width * (small ? 8 : 16)) || ng > nw / 16 ||
      end > nq / words || end > na || end > ns || t->len < rows * 16)
    __builtin_trap();
  u32 at = first * ng;
#define RUN(R, S) tile(panel, sw, q + at * words, sa + at, sum + at, t->data, ng, R, S, words)
  if (small) {
    if (rows == 1)
      RUN(1, 1);
    else if (rows == 2)
      RUN(2, 1);
    else if (rows == 3)
      RUN(3, 1);
    else
      RUN(4, 1);
  } else {
    if (rows == 1)
      RUN(1, 0);
    else if (rows == 2)
      RUN(2, 0);
    else if (rows == 3)
      RUN(3, 0);
    else
      RUN(4, 0);
  }
  return 0;
}
