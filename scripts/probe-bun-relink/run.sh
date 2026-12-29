#!/bin/sh
set -eu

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

checkout_sources() {
  directory=$1 repository=$2 ref=$3 commit=$4
  shift 4
  git init --quiet "$directory"
  git -C "$directory" remote add origin "$repository"

  # Abort before fetching if the endpoint cannot provide a blobless fetch.
  trace=$(mktemp)
  GIT_TRACE_PACKET="$trace" git -c protocol.version=2 ls-remote --refs "$repository" "$ref" >/dev/null
  grep -Eq 'fetch=([[:alnum:]-]+ )*filter([[:space:]]|$)' "$trace"
  rm -- "$trace"
  git -C "$directory" config remote.origin.promisor true
  git -C "$directory" config remote.origin.partialclonefilter blob:none
  git -c protocol.version=2 -C "$directory" fetch --filter=blob:none --no-tags --depth=1 origin "$ref"
  check_media_objects "$directory"

  {
    printf '%s\n' '/*' "$@"
    printf '%s\n' mp3 mp4 m4a m4v aac aif aiff flac caf ogg oga ogv opus wav wave \
      webm mov mpeg mpg 3gp ac3 eac3 mid midi mkv wma wmv au m3u m3u8 |
      awk '{
        printf "!*."
        for (i = 1; i <= length($0); i++) {
          character = substr($0, i, 1)
          if (character ~ /[a-z]/) printf "[%s%s]", character, toupper(character)
          else printf "%s", character
        }
        printf "\n"
      }'
  } | git -C "$directory" sparse-checkout set --no-cone --stdin
  python3 /probe/fetch-selected-blobs.py "$directory" "$commit" /probe/webkit-layout-media-blobs.txt
  check_media_objects "$directory"
  git -C "$directory" checkout --quiet --detach FETCH_HEAD
  check_media_objects "$directory"
  test "$(git -C "$directory" rev-parse HEAD)" = "$commit"
}

check_media_objects() {
  git -C "$1" cat-file --batch-all-objects --unordered --batch-check='%(objectname)' \
    > /work/local-objects.txt
  awk -v repository="$1" 'NR == FNR { media[$1] = 1; next } $1 in media { found++ }
    END { printf "%s: %d audited layout media blobs in local storage\n", repository, found; exit (found > 0) }' \
    /probe/webkit-layout-media-blobs.txt /work/local-objects.txt
}

# The 107 audited paths include an empty .wav and two entries with identical content.
test "$(wc -l < /probe/webkit-layout-media-blobs.txt)" -eq 105
export GIT_NO_LAZY_FETCH=1
checkout_sources bun-source https://github.com/oven-sh/bun.git "$bun_commit" "$bun_commit" '!/test/'
cd bun-source
webkit_tag="refs/tags/autobuild-$webkit_commit"
checkout_sources vendor/WebKit https://github.com/oven-sh/WebKit.git "$webkit_tag" "$webkit_commit" \
  '!/LayoutTests/' '!/ManualTests/' '!/PerformanceTests/' '!/WebDriverTests/'
git -C vendor/WebKit update-ref "$webkit_tag" "$webkit_commit"
git -C vendor/WebKit fsck --connectivity-only --no-dangling
test "$(git -C vendor/WebKit rev-parse 'HEAD^{tree}')" = "$webkit_tree"
printf 'WebKit Git tree: %s\n' "$webkit_tree"
bun run sync-webkit-source
test ! -e vendor/WebKit/LayoutTests
check_media_objects vendor/WebKit
git -C vendor/WebKit apply --check /probe/marker.patch
git -C vendor/WebKit apply /probe/marker.patch
git -C vendor/WebKit diff --check
git -C vendor/WebKit diff --stat
df -h /work

export CC=clang CXX=clang++ CMAKE_BUILD_PARALLEL_LEVEL=2
build_dir=build/crew-webkit-relink
bun scripts/build.ts --profile=release-local --os=linux --arch=x64 --abi=musl \
  --build-dir="$build_dir" --configure-only
bun scripts/build.ts --profile=release-local --os=linux --arch=x64 --abi=musl \
  --build-dir="$build_dir" -j2
test ! -e vendor/WebKit/LayoutTests
check_media_objects vendor/WebKit

binary="$build_dir/bun"
test -x "$binary"
file "$binary"
readelf -h "$binary" | grep 'Advanced Micro Devices X86-64'
readelf -l "$binary" | grep '/lib/ld-musl-x86_64.so.1'
"$binary" --version
"$binary" --revision | grep -F "$(git rev-parse --short=9 HEAD)"
printf 'Modified WebKit result\n'
"$binary" /probe/marker.ts "$modified_message"
sha256sum "$binary"
