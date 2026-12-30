#!/bin/sh
# Companion to build.sh. Both GPU modules use JS promise integration.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp -R "$1/ears" "$tmp/"
patch -s -d "$tmp" -p1 < "$root/blood/wasm.patch"
patch -s -d "$tmp" -p1 < "$root/blood/dot.patch"
patch -s -d "$tmp" -p1 < "$root/blood/webgpu.patch"
mkdir "$tmp/web"
cp "$root/blood/recognizer.blood" "$tmp/web/"
sed 's/ffi: Ffi {/ffi: Ffi { common: Link { ld_flags: ["--allow-undefined"] }/
s/symbols: \[/symbols: ["now", "tell_*", /' "$1/package.blood" > "$tmp/package.blood"
cd "$tmp"
TELL_WEBGPU=1 TELL_LD="${BLOOD_WASM_LD:-wasm-ld}" BLOOD_WASM_LD="$root/blood/link-dot.sh" \
    blood build web.recognizer --target wasm32-unknown-unknown --release --opt 3 --emit cdylib -o stt-gpu.wasm
cp stt-gpu.wasm "$root/docs/vendor/blood-stt/"

# The full GGUF path uses the same bridge but returns token IDs. Keep the
# encoder-only GGUF path for comparisons and the original TinyASR runtime.
patch -s -p1 < "$root/blood/decoder.patch"
TELL_WEBGPU=1 TELL_LD="${BLOOD_WASM_LD:-wasm-ld}" BLOOD_WASM_LD="$root/blood/link-dot.sh" \
    blood build web.recognizer --target wasm32-unknown-unknown --release --opt 3 --emit cdylib -o stt-decode.wasm
cp stt-decode.wasm "$root/docs/vendor/blood-stt/"
