#!/usr/bin/env bash
set -euo pipefail

webkit_commit=d6375c72affe0f70222cdcb45012b10f0bf3a9d5
webkit_tree=26b64acb953715409b4b484443baec30789eee75
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
output=${1:?Neues Ausgabeverzeichnis angeben}
mkdir -- "$output"
output=$(cd -- "$output" && pwd)
upstream="$output/webkit-git"
archive="webkit-$webkit_commit.tar.gz"

git init --quiet "$upstream"
git -C "$upstream" fetch --no-tags --depth=1 https://github.com/oven-sh/WebKit.git "refs/tags/autobuild-$webkit_commit"
git -C "$upstream" update-ref refs/heads/pinned FETCH_HEAD
test "$(git -C "$upstream" rev-parse refs/heads/pinned)" = "$webkit_commit"
test "$(git -C "$upstream" rev-parse 'refs/heads/pinned^{tree}')" = "$webkit_tree"
git -C "$upstream" fsck --connectivity-only --no-dangling refs/heads/pinned

# Preserve every tree entry and its original blob bytes over archive-specific attributes.
printf '%s\n' '* -export-ignore -export-subst -text !eol -ident !filter !working-tree-encoding' > "$upstream/.git/info/attributes"

git -C "$upstream" -c core.autocrlf=false -c core.eol=lf -c tar.umask=0022 archive --format=tar --prefix="webkit-$webkit_commit/" "$webkit_commit" |
  gzip -n -3 > "$output/$archive"
python3 "$script_dir/verify.py" "$upstream" "$webkit_commit" "$output/$archive" > "$output/evidence.json"
(cd "$output" && sha256sum "$archive" > SHA256SUMS && sha256sum --strict --check SHA256SUMS)
