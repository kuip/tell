#!/bin/sh
# Pass an unpacked checkout of forktheseguys/blood-stt at
# 31197d868e3adea8fa105a90e8cd4e63454e080d. Blood 0.0.23, LLVM and wasm-ld required.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
source_dir=${1:?Expected a blood-stt source directory}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp -R "$source_dir/ears" "$tmp/"
# Apply WASM-specific arithmetic and streaming changes only to the scratch copy.
patch -s -d "$tmp" -p1 < "$root/blood/wasm.patch"
mkdir "$tmp/web"
cp "$root/blood/recognizer.blood" "$tmp/web/"
sed 's/ffi: Ffi {/ffi: Ffi { common: Link { ld_flags: ["--allow-undefined"] }/
s/symbols: \[/symbols: ["now", "tell_*", /' "$source_dir/package.blood" > "$tmp/package.blood"
cd "$tmp"
blood build web.recognizer --target wasm32-unknown-unknown --release --opt 3 --emit cdylib -o stt.wasm
cp stt.wasm "$root/docs/vendor/blood-stt/stt.wasm"
# Optional CPU instructions live in a separate binary so the original WASM
# remains valid on engines without relaxed SIMD.
patch -s -p1 < "$root/blood/dot.patch"
TELL_LD="${BLOOD_WASM_LD:-wasm-ld}" BLOOD_WASM_LD="$root/blood/link-dot.sh" \
    blood build web.recognizer --target wasm32-unknown-unknown --release --opt 3 --emit cdylib -o stt-dot.wasm
cp stt-dot.wasm "$root/docs/vendor/blood-stt/stt-dot.wasm"
