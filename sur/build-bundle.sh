#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
node --version
node --test sur/tests/sur.test.mjs
# SECRET-FREE build: no keys in env, ever. Web config untouched.
unset GEMINI_API_KEY VITE_GEMINI_API_KEY NEXT_PUBLIC_GEMINI_API_KEY GOOGLE_API_KEY OPENAI_API_KEY SUPABASE_SERVICE_ROLE_KEY KRAKEN_API_KEY KRAKEN_API_SECRET GITHUB_PAGES SOMNIEL_WEB || true
export CI=true
if [ -f pnpm-lock.yaml ]; then corepack enable; pnpm install --frozen-lockfile --ignore-scripts; pnpm exec vite build --base=./; else npm install --no-audit --no-fund; npx vite build --base=./; fi

test -f dist/index.html
python3 sur/tools/scan-secrets.py dist plutrade
rm -rf sur/dist/bundle && mkdir -p sur/dist/bundle
node sur/tools/build-bundle.mjs --src dist --out sur/dist/bundle --version 1.0.0 --build "${GITHUB_RUN_NUMBER:-1}" --created "$(date -u +%FT%TZ)" --blob-base https://marcusdhaynes.github.io/PluTrade/sur/objects/
cp -R dist sur/dist/bundle/interface
rm -f sur/dist/bundle/interface/sw.js
tar -czf sur/dist/sur-bundle.tar.gz -C sur/dist/bundle .
ls -l sur/dist/sur-bundle.tar.gz && cat sur/dist/bundle/bundled-release.json
du -sh dist; find dist -type f | wc -l
