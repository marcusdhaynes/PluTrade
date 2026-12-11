#!/usr/bin/env bash
set -euo pipefail
npm install --global pnpm@11.25.0
pnpm install --frozen-lockfile --ignore-scripts
pnpm run build
test -s dist/index.html
mkdir -p .android-durable/public
cp -a dist/. .android-durable/public/
