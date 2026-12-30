#!/bin/sh
# Blood passes the wasm32 bitcode inputs in a response file. Resolve the
# package-qualified symbol at link time, including its compiler-generated hash.
set -eu
root=$(cd "$(dirname "$0")" && pwd)
symbol=
for arg do
    case "$arg" in
        @*) symbol=$(xargs llvm-nm < "${arg#@}" | awk '/ T .*ears\.linear\.web_quant\$/ {print $3}') ;;
    esac
done
if [ -z "$symbol" ] || [ "$(printf '%s\n' "$symbol" | wc -l)" -ne 1 ]; then
    echo 'Expected exactly one Blood web_quant function' >&2
    exit 1
fi
clang --target=wasm32 -O3 -ffp-contract=off -nostdlib -msimd128 -mrelaxed-simd \
    "-DSYMBOL=\"__wrap_$symbol\"" -c "$root/dot.c" -o dot.o
if [ "${TELL_WEBGPU:-0}" = 1 ]; then
    for arg do
        case "$arg" in
            @*) gpu=$(xargs llvm-nm < "${arg#@}" | awk '/ T .*ears\.model\.web_gpu\$/ {print $3}') ;;
        esac
    done
    test -n "$gpu"
    clang --target=wasm32 -O3 -nostdlib "-DSYMBOL=\"__wrap_$gpu\"" -c "$root/gpu.c" -o gpu.o
    set -- "$@" --wrap="$gpu" gpu.o
fi
exec "$TELL_LD" "$@" --wrap="$symbol" dot.o
