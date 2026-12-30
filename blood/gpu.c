// Blood 0.0.23 wasm32 slice ABI, as in dot.c. Suspends once per full pass.
#include <stdint.h>
typedef uint32_t u32;
typedef uint64_t u64;
typedef struct { void *data; u64 len; } Slice;
extern void gpu_pass(const float *, u32, const u32 *, u32, float *, u32, u32 *, u32, u32);
uint8_t pass(const float *, u64, const u32 *, u64, Slice *, Slice *, u32) __asm__(SYMBOL);
uint8_t pass(const float *features, u64 count, const u32 *ids, u64 n,
             Slice *rows, Slice *tokens, u32 lang) {
  gpu_pass(features, count, ids, n, rows->data, rows->len, tokens->data, tokens->len, lang);
  return 0;
}
