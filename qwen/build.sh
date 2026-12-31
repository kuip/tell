#!/bin/sh
set -eu
cd "$(dirname "$0")"
set -- --target=wasm32 -O3 -msimd128 -nostdlib -fno-builtin -ffp-contract=off -Wl,--no-entry \
  -Wl,--export=__heap_base -Wl,--export-memory -Wl,--strip-all kernels.c
clang "$@" -o ../docs/engine/qwen.wasm
clang "$@" -mrelaxed-simd -o ../docs/engine/qwen-dot.wasm
