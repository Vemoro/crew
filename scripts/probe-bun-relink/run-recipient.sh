#!/bin/bash
set -eu
set -o pipefail

bun_commit=a7733435cf40429e3b35c36072769df2052b80f1
webkit_commit=d6375c72affe0f70222cdcb45012b10f0bf3a9d5
webkit_tree=26b64acb953715409b4b484443baec30789eee75
toolchain=nightly-2026-09-15
stock_message='JSON.stringify cannot serialize BigInt.'
modified_message='JSON.stringify cannot serialize BigInt (Crew relink probe).'
stock_sha=f05d28a3862f4b84395c7fa32480b835dd47482e80b7e7a49a115227f0c06083

cd /work
export CARGO_HOME=/work/cargo RUSTUP_HOME=/work/rustup
mkdir -p bin
export PATH="/work/bin:/usr/lib/llvm-23/bin:$CARGO_HOME/bin:$PATH"

export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y --no-install-recommends ca-certificates curl gnupg
curl -fsSL --retry 3 https://apt.llvm.org/llvm-snapshot.gpg.key --output /tmp/llvm.asc
gpg --batch --show-keys --with-colons /tmp/llvm.asc | grep -q '^fpr:::::::::6084F3CF814B57C1CF12EFD515CF4D18AF4F7421:$'
install -m 644 /tmp/llvm.asc /usr/share/keyrings/crew-llvm.asc
printf '%s\n' 'deb [signed-by=/usr/share/keyrings/crew-llvm.asc] https://apt.llvm.org/noble/ llvm-toolchain-noble-23 main' \
  > /etc/apt/sources.list.d/crew-llvm.list
apt-get update -qq
apt-get install -y --no-install-recommends git build-essential cmake ninja-build clang-23 llvm-23 lld-23 \
  libclang-rt-23-dev libicu-dev golang-go libtool autoconf automake pkg-config perl ruby python3 nasm libssl-dev \
  unzip xz-utils file binutils
dpkg-query -W
clang --version
cmake --version
crtend=$(gcc -print-file-name=crtend.o)
test -f "$crtend"
printf '%s\n' 'int main(void) { return 0; }' | clang -x c -fno-pie -no-pie -fuse-ld=lld -o bin/compiler-probe -
bin/compiler-probe
rustup_url=https://static.rust-lang.org/rustup/dist/x86_64-unknown-linux-gnu/rustup-init
curl -fsSL --retry 3 "$rustup_url" --output rustup-init
curl -fsSL --retry 3 "$rustup_url.sha256" --output rustup-init.sha256
rustup_sha=$(cut -d ' ' -f1 rustup-init.sha256)
printf '%s  %s\n' "$rustup_sha" rustup-init | sha256sum -c -
chmod 755 rustup-init
./rustup-init -y --no-modify-path --default-host x86_64-unknown-linux-gnu --default-toolchain none
rustup toolchain install "$toolchain" --profile minimal --component rust-src --target x86_64-unknown-linux-gnu
export RUSTUP_TOOLCHAIN="$toolchain"
rustc -vV

curl --fail --silent --show-error --location --retry 3 \
  https://github.com/oven-sh/bun/releases/download/bun-v1.4.5/bun-linux-x64-baseline.zip \
  --output bun-stock.zip
printf '%s  %s\n' dcb23a18a1c2fff12d57bcef696dbbb42eb67fde29f43816ecb595459a24c463 bun-stock.zip | sha256sum -c -
unzip -p bun-stock.zip bun-linux-x64-baseline/bun > bin/bun
chmod +x bin/bun
printf '%s  %s\n' "$stock_sha" bin/bun | sha256sum -c -
printf 'Candidate Bun SHA256: %s\n' "$stock_sha"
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
bun scripts/build.ts --profile=release-local --os=linux --arch=x64 --abi=gnu --baseline=true \
  --build-dir="$build_dir" --configure-only
bun scripts/build.ts --profile=release-local --os=linux --arch=x64 --abi=gnu --baseline=true \
  --build-dir="$build_dir" -j2

binary="$build_dir/bun"
test -x "$binary"
file "$binary"
readelf -h "$binary" | grep 'Advanced Micro Devices X86-64'
readelf -l "$binary" | grep '/lib64/ld-linux-x86-64.so.2'
"$binary" --version
revision_prefix=$(printf '%.9s' "$bun_commit")
"$binary" --revision | grep -F "$revision_prefix"
printf 'Modified WebKit result\n'
"$binary" /probe/marker.ts "$modified_message"
sha256sum "$binary"
test ! -e "$BUN_WEBKIT_PATH/LayoutTests"
