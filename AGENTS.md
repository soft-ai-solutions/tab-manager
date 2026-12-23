# AGENTS.md: tab-manager

Browser extension (Manifest V3, Chromium 121+ and Firefox 140+). No server, no network, no port.

- Extension source: `src/` (load unpacked from here). Logic in `src/core.mjs`, UI in `src/popup.*`, strings in `src/_locales/<lang>/messages.json` (en, tr, de, es, fr; every key in every language).
- Packages: `node scripts/build.mjs` writes `dist/chromium`, `dist/firefox` and three ZIPs (team unpacked, Chrome Web Store without `key`, Firefox with gecko ID).
- Gates, narrowest first: `npm test` · `npm run test:coverage` · `npm run lint` (ESLint + web-ext lint) · `npm run test:e2e` (real Chromium; run through `~/Projects/.cursor/e2e-run/e2e-run` on this Mac).
- Version lives in `src/manifest.json`, `package.json`, `CHANGELOG.md` and `docs/TEAM-INSTALL.html`; a unit test fails if they differ.
- Screenshots: `src/capture.mjs` (flow, stitching), `src/pdf.mjs` (A4 pages painted straight from the photographs, written without a library) and `src/capture-page.mjs` (runs inside the page through `scripting.executeScript`; each function must stand on its own). Page code is covered by the e2e tests, not by unit coverage.
- Do not add permissions, network calls or remote code (`activeTab` and `scripting` came with the screenshot feature the owner ordered in 2.8.0). Do not remove the `key` from `src/manifest.json` (it keeps the extension ID, and with it saved data, stable for team installs).
- `.archive/` holds the old unused `runner.html/.mjs` (git-ignored, not shipped).
