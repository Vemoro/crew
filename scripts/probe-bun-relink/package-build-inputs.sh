#!/bin/sh
set -eu
set -o pipefail

cd /work
apk add --no-cache git python3 gzip ca-certificates
. /probe/checkout-build-inputs.sh

# The Bun tree audit also identified a documentation video outside its test tree.
cat /probe/webkit-layout-media-blobs.txt > /work/excluded-blobs.txt
printf '%s\n' 496d1b22b2ca6b2a87ca7a7a8b5469a7b48ad04d >> /work/excluded-blobs.txt
mkdir /work/evidence

package() {
  component=$1 repo=$2 upstream=$3 expected_blobs=$4
  snapshot="/work/$component-snapshot.json"
  receipt="/work/evidence/$component.json"
  python3 /probe/describe-sparse-source.py --component "$component" "$repo" "$upstream" \
    /work/excluded-blobs.txt > "$snapshot"
  archive_commit=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["archive_commit"])' "$snapshot")
  prefix="$component-$archive_commit"
  archive="/work/$prefix.tar.gz"
  printf '%s\n' '* -export-ignore -export-subst -text !eol -ident !filter !working-tree-encoding' \
    > "$repo/.git/info/attributes"
  git -C "$repo" -c core.autocrlf=false -c core.eol=lf -c tar.umask=0022 \
    archive --format=tar --prefix="$prefix/" "$archive_commit" | gzip -n -3 > "$archive"
  python3 /probe/verify-sparse-source.py "$repo" "$archive" "$snapshot" > "$receipt"
  python3 -c 'import json,sys; assert json.load(open(sys.argv[1]))["unique_blobs"] == int(sys.argv[2])' \
    "$receipt" "$expected_blobs"
  sha256sum "$prefix.tar.gz" >> /work/evidence/SHA256SUMS
  cat "$receipt"
}

# These are the distinct selected blob counts from the successful relink run 52593175900.
package bun /work/bun-source "$bun_commit" 7795
package webkit /work/bun-source/vendor/WebKit "$webkit_commit" 149692
sha256sum -c /work/evidence/SHA256SUMS
