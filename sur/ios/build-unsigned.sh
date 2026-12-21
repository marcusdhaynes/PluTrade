#!/usr/bin/env bash
set -uo pipefail
exec > >(tee /tmp/sur-ios.log) 2>&1
set -e
redact(){ sed -E 's/AIza[0-9A-Za-z_-]+/[REDACTED]/g; s/sk-[A-Za-z0-9_-]+/[REDACTED]/g; s/eyJ[A-Za-z0-9_.-]+/[REDACTED]/g; s/(ghp|github_pat)_[A-Za-z0-9_]+/[REDACTED]/g'; }
on_exit(){ c=$?; sleep 1; if [ $c -ne 0 ]; then echo "::error::ERRORS: $(grep -iE 'error|failed|exception|not found|VERIFY|SECRET|cannot|TS[0-9]{4}|panic' /tmp/sur-ios.log | tail -n 25 | redact | tr '\n' ' ' | tail -c 2200)"; echo "::error::TAIL: $(tail -c 1800 /tmp/sur-ios.log | redact | tr '\n' ' ')"; fi; }; trap on_exit EXIT
cd "$(dirname "$0")/../.."
# Stage the interface FIRST: project.yml references sur/ios/www as a folder
# reference and xcodegen fails if it is absent (deliberately not optional).
# Run #9 shipped a 9,709-byte IPA with no interface in it at all.
mkdir -p sur/dist/bundle && tar -xzf sur/dist/sur-bundle.tar.gz -C sur/dist/bundle
rm -rf sur/ios/www
bash sur/tools/stage-interface.sh . sur/ios/www
test -s sur/ios/www/index.html
test ! -e sur/ios/www/news/stories.json
test ! -e sur/ios/www/sw.js
find sur/ios/www -type f | sort
command -v xcodegen >/dev/null || brew install xcodegen
cd sur/ios && xcodegen generate
xcodebuild -project PluTrade.xcodeproj -scheme PluTrade -sdk iphoneos -destination 'generic/platform=iOS' -configuration Release -derivedDataPath Derived CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO build
APP=$(find Derived/Build/Products -maxdepth 2 -name '*.app' | head -1); echo "app=$APP"; test -n "$APP"
test -s "$APP/www/index.html" || { echo "www/ did not make it into $APP (XcodeGen folder reference)"; find "$APP" | sort; exit 1; }
rm -rf build/Payload build/PluTrade-ios-unsigned.ipa
mkdir -p build/Payload && cp -R "$APP" build/Payload/
(cd build && zip -qr PluTrade-ios-unsigned.ipa Payload && rm -rf Payload)
cd ../..
ls -l sur/ios/build/
python3 sur/tools/verify-artifact.py zip sur/ios/build/PluTrade-ios-unsigned.ipa \
  --require '^Payload/[^/]+\.app/PluTrade$' \
  --require '^Payload/[^/]+\.app/Info\.plist$' \
  --require '^Payload/[^/]+\.app/www/index\.html$' \
  --forbid 'stories\.json$' \
  --forbid '/www/sw\.js$' \
