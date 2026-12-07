#!/usr/bin/env bash
set -euo pipefail
source_dir=${1%/}
destination=${2%/}
shift 2
test -n "$source_dir" && test -n "$destination"
test -s "$source_dir/index.html" && test -s "$source_dir/version.json" && test -d "$source_dir/assets"
# Upload immutable Vite bundles first and never delete old ones during release.
# Already-open tabs may request an old lazy chunk after the new shell deploys.
rsync -az --checksum --delay-updates "$@" "$source_dir/assets/" "$destination/assets/"
# Only now publish the entry point. Protect the full assets directory from deletes.
rsync -az --checksum --delay-updates --delete-delay --exclude='/assets/' --exclude='/.dh-diag' \
  "$@" "$source_dir/" "$destination/"
