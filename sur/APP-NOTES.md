# PluTrade SUR — staging notes (2026-12-21, live-read)
Identity `com.somniel.plutrade.android` (confirmed record; code search incomplete, not re-found live — verify in .android-durable at push). Desktop new `com.somniel.plutrade`.
Build: Vite, base '/' live (vite.config.ts @2953fa4) => CI override `vite build --base=./`, web untouched. No env defines in vite.config (grep: no GEMINI/API_KEY/process.env except GITHUB_PAGES/DISABLE_HMR).
FINANCIAL BOUNDARY: secret scan fails on credential-shaped keys, Kraken private API (api.kraken.com/0/private, futures sendorder/accounts), API-Sign/Key headers. Paper trading only; public market data only. No broker creds in bundle/manifest/logs, ever.
CRITICAL functional gap: /api/kraken/* (catalog/ohlc/futures-chart) is a Vite configureServer DEV middleware — does not exist in a static container. Charts depending on it will fail unless production DreamHost API base is wired (verify live) or calls go direct to Kraken public API (CORS?). Capacitor plugins/insets/native update lost; websocket visibility/battery unmeasured.
Health DOM+first-render. Manifest proposed.
