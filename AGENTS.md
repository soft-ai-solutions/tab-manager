# AGENTS.md: tab-manager

Read first: [`../AGENTS.md`](../AGENTS.md), the rules of every project. This file holds only what is different here.

Browser extension (Manifest V3, Chromium 121+ and Firefox 140+). No server, no network, no port.

- Extension source: `src/` (load unpacked from here). Logic in `src/core.mjs`, UI in `src/popup.*`, first paint in `src/boot.mjs`, strings in `src/_locales/<lang>/messages.json` (en, tr, de, es, fr; every key in every language).
- Packages: `node scripts/build.mjs` writes `dist/chromium`, `dist/firefox` and three ZIPs (team unpacked, Chrome Web Store without `key`, Firefox with gecko ID).
- Gates, narrowest first: `npm test` · `npm run test:coverage` · `npm run lint` (ESLint + web-ext lint) · `npm run test:e2e` (real Chromium; run through `~/Projects/.cursor/e2e-run/e2e-run` on this Mac).
- Opening speed: the browser shows the popup only after the load event, so that event may wait for `boot.mjs`, `i18n.mjs`, `popup.css` and the icon only. `boot.mjs` loads `popup.mjs` after it; Never import more in `boot.mjs` (unit and e2e tests guard this). `background.js` (Chromium only, removed from the Firefox build) wakes on tab and window events so that the extension's process exists before the click; no timers or keep-alive calls in it (Chrome forbids them).
- Outcome of a press: `flashButton()` on the button, `say(element, text, tone)` for the status line.
- Version lives in `src/manifest.json`, `package.json`, `CHANGELOG.md` and `docs/TEAM-INSTALL.html`; a unit test fails if they differ.
- Screenshots left in 3.0.0: they are the project `~/Projects/pagepic` now. `#moved-note` tells people of earlier versions once.
- Sleeping tabs: `findSleepableTabs()` and `sleepTabs()` in `src/core.mjs` (`tabs.discard`, no extra permission). Chromium may give a sleeping tab a new number, Firefox answers nothing: count only what the browser confirms.
- Do not add permissions, network calls or remote code (`activeTab` and `scripting` left with the screenshot in 3.0.0). Do not remove the `key` from `src/manifest.json` (it keeps the extension ID, and with it saved data, stable for team installs).
- `.archive/` holds the old unused `runner.html/.mjs` (git-ignored, not shipped).
