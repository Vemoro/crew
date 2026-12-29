#!/bin/sh
set -eu
set -o pipefail

bun_commit=a7733435cf40429e3b35c36072769df2052b80f1
webkit_commit=d6375c72affe0f70222cdcb45012b10f0bf3a9d5
webkit_tree=26b64acb953715409b4b484443baec30789eee75
toolchain=nightly-2026-09-15
stock_message='JSON.stringify cannot serialize BigInt.'
modified_message='JSON.stringify cannot serialize BigInt (Crew relink probe).'
stock_sha=cf5d285ddbe256785a5121a3c113191a6b577504976374c7cfd5aedca609b720

cd /work
export CARGO_HOME=/work/cargo RUSTUP_HOME=/work/rustup
mkdir -p bin
export PATH="/work/bin:/usr/lib/llvm23/bin:$CARGO_HOME/bin:$PATH"

# As in upstream's Alpine toolchain, LLVM comes from a tagged edge repository.
# The 3.24 branch supplies libgcc-static at the same GCC version as libstdc++.
printf '%s\n' '@edge https://dl-cdn.alpinelinux.org/alpine/edge/main' >> /etc/apk/repositories
apk add --no-cache ca-certificates curl git bash build-base cmake ninja clang23@edge \
  llvm23@edge lld23@edge libgcc-static scudo-malloc icu-dev linux-headers rustup go libtool \
  autoconf automake pkgconf perl ruby ruby-getoptlong python3 nasm openssl-dev \
  unzip xz file binutils
apk info -v | sort
clang --version
cmake --version
crtend=$(gcc -print-file-name=crtend.o)
test -f "$crtend"
printf '%s\n' 'int main(void) { return 0; }' | clang -x c -fno-pie -no-pie -fuse-ld=lld -o bin/compiler-probe -
bin/compiler-probe
rustup-init -y --no-modify-path --default-host x86_64-unknown-linux-musl --default-toolchain none
rustup toolchain install "$toolchain" --profile minimal --component rust-src --target x86_64-unknown-linux-musl
export RUSTUP_TOOLCHAIN="$toolchain"
rustc -vV

curl --fail --silent --show-error --location --retry 3 \
  https://github.com/oven-sh/bun/releases/download/bun-v1.4.5/bun-linux-x64-musl.zip \
  --output bun-stock.zip
printf '%s  %s\n' 9b6bdba1fa0914b6adfe48e4438212e2c106d9199b77ba642a9b8a3968a49a59 bun-stock.zip | sha256sum -c -
unzip -p bun-stock.zip bun-linux-x64-musl/bun > bin/bun
chmod +x bin/bun
printf '%s  %s\n' "$stock_sha" bin/bun | sha256sum -c -
rm -- bun-stock.zip
bun /probe/marker.ts "$stock_message"
if bun /probe/marker.ts "$modified_message"; then
  echo 'The unmodified upstream Bun unexpectedly passed the modified WebKit check.' >&2
  exit 1
fi

export GIT_SHA="$bun_commit"
unset BUILDKITE_COMMIT GITHUB_SHA
python3 /probe/prepare.py /probe/catalog.json /work/archives /work/build-inputs
python3 - <<'PY'
import json
import subprocess
import sys

with open("/probe/catalog.json", encoding="utf-8") as source:
    native_ids = [entry["id"] for entry in json.load(source)["files"] if entry["id"].startswith("native/")]
subprocess.run([sys.executable, "/probe/fetch.py", "/work/native-archives", *native_ids], check=True)
PY
python3 /probe/stage-native-prefetch.py /probe/catalog.json /work/native-archives /work/native-prefetch > /work/native-prefetch-map.json
export BUN_BUILD_PREFETCH_DIR=/work/native-prefetch BUN_WEBKIT_PATH=/work/build-inputs/webkit
grep -Fq "$webkit_commit" /work/archives/webkit.json
git -C "$BUN_WEBKIT_PATH" apply --check /probe/marker.patch
git -C "$BUN_WEBKIT_PATH" apply /probe/marker.patch
cd /work/build-inputs/bun

export CC=clang CXX=clang++ CMAKE_BUILD_PARALLEL_LEVEL=2
build_dir=build/crew-webkit-relink
bun scripts/build.ts --profile=release-local --os=linux --arch=x64 --abi=musl \
  --build-dir="$build_dir" --configure-only
bun scripts/build.ts --profile=release-local --os=linux --arch=x64 --abi=musl \
  --build-dir="$build_dir" -j2

binary="$build_dir/bun"
test -x "$binary"
file "$binary"
readelf -h "$binary" | grep 'Advanced Micro Devices X86-64'
readelf -l "$binary" | grep '/lib/ld-musl-x86_64.so.1'
"$binary" --version
revision_prefix=$(printf '%.9s' "$bun_commit")
"$binary" --revision | grep -F "$revision_prefix"
printf 'Modified WebKit result\n'
"$binary" /probe/marker.ts "$modified_message"
sha256sum "$binary"
test ! -e "$BUN_WEBKIT_PATH/LayoutTests"
