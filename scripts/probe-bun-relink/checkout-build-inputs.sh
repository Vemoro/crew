bun_commit=a7733435cf40429e3b35c36072769df2052b80f1
webkit_commit=d6375c72affe0f70222cdcb45012b10f0bf3a9d5
webkit_tree=26b64acb953715409b4b484443baec30789eee75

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
test ! -e vendor/WebKit/LayoutTests
cd /work
