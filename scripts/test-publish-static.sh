#!/usr/bin/env bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/build/assets" "$tmp/live/assets"
printf old-js > "$tmp/live/assets/chunk-deadbeef.js"
printf old-html > "$tmp/live/index.html"
printf old-unversioned > "$tmp/live/obsolete.txt"
printf keep-diagnostic > "$tmp/live/.dh-diag"
printf new-js > "$tmp/build/assets/chunk-cafebabe.js"
printf new-html > "$tmp/build/index.html"
printf new-build > "$tmp/build/version.json"
bash scripts/publish-static.sh "$tmp/build" "$tmp/live"
test "$(cat "$tmp/live/assets/chunk-deadbeef.js")" = old-js
test "$(cat "$tmp/live/assets/chunk-cafebabe.js")" = new-js
test "$(cat "$tmp/live/index.html")" = new-html
test "$(cat "$tmp/live/version.json")" = new-build
test "$(cat "$tmp/live/.dh-diag")" = keep-diagnostic
test ! -e "$tmp/live/obsolete.txt"
printf 'PASS: old lazy chunks retained while the new web shell was installed.\n'
