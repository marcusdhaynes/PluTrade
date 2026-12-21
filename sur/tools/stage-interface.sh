#!/usr/bin/env bash
# usage: stage-interface.sh <repo-root> <dest> — interface from bundle artifact
set -euo pipefail; DST="$2"; mkdir -p "$DST"
cp -R sur/dist/bundle/interface/. "$DST/"
test -f "$DST/index.html"; test ! -e "$DST/sw.js"
