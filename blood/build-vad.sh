#!/bin/sh
# Same blood-stt source and toolchain as build.sh.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp -R "$1/ears" "$tmp/"
patch -s -d "$tmp" -p1 < "$root/blood/wasm.patch"
mkdir "$tmp/web"
cp "$root/blood/vad.blood" "$tmp/web/"
cp "$1/package.blood" "$tmp/"
cd "$tmp"
blood build web.vad --target wasm32-unknown-unknown --release --opt 3 --emit cdylib -o vad.wasm
cp vad.wasm "$root/docs/vendor/blood-stt/"
