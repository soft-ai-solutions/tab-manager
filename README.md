# Tab Manager

Search, save, group and clean up your open browser tabs, and put unused ones to sleep. Everything stays on your device: no account, no server, no tracking.

Works in **Chrome, Edge, Brave and other Chromium browsers (121+)** and **Firefox (140+)** on Windows, macOS and Linux. The interface follows the browser language: English, Turkish, German, Spanish and French.

[Türkçe README](README.tr.md)

![Tab Manager: type a word and find the open tab you are looking for](docs/media/tab-manager-en.webp)

## Features

| | What it does | Safety rules |
| --- | --- | --- |
| **Search** | Finds open tabs in every window by title or address. Ignores case and accents (`cafe` finds `Café`, `istanbul` finds `İstanbul`). `Enter` opens the first match, arrow keys move through results, × or `Delete` closes a tab. The header shows how many tabs and windows are open. | Closing reports success only after the browser confirms it. |
| **Saved** | Saves a single tab, a whole group or every tab of the current window, and reopens it later as a tab group with the same name and colour. | Only `http`/`https` addresses without a password are saved. Delete asks for a second press. A damaged record never hides the others. |
| **Group by site** | Puts ungrouped tabs of the same site and window into a named tab group. If that site already has a group, the tabs join it, and duplicate groups of one site are merged. Lists existing groups with their real names and colours; each can be ungrouped. | Pinned tabs are never grouped. Groups you named yourself are left alone. |
| **Bookmarks (optional)** | Copies site groups into a folder on the bookmarks bar. | Off by default; asks for the bookmarks permission only when you turn it on and gives it back when you turn it off. Never deletes bookmarks; running it twice adds nothing twice. Group chips the browser itself pins to the bookmarks bar are a browser setting, not this extension. |
| **Duplicates** | Finds tabs with the same address (ignoring `#fragment`) and closes the extra copies. | Active and pinned tabs are always kept. Each tab is re-checked right before it is closed. |
| **Free up memory** | Puts websites to sleep that you have not used for 30 minutes. They stay in the tab bar and load again when you open them. | The tab you are on, pinned tabs and tabs with sound stay awake. Nothing is closed, and only tabs the browser confirms are counted. Text in a form you have not sent yet can be lost. |
| **Inactive tabs** | Finds tabs you have not used for N days (1 to 3650) and closes them after you confirm. | Active, pinned and sound-playing tabs are never closed. Success is reported only after the browser confirms the tab is gone. |

Keyboard: `Alt+Shift+K` (macOS: `Option+Shift+K`) opens the popup. Change it at `chrome://extensions/shortcuts` or, in Firefox, `about:addons` → gear → *Manage Extension Shortcuts*. Inside the popup, `Ctrl+K` / `⌘K` focuses search.

## Install

- **Chrome, Brave and other Chromium browsers:** [Chrome Web Store](https://chromewebstore.google.com/detail/gjdhflocoajpipmnonbmeipmnoaefpdc)
- **Edge:** [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/geenimnpbipnpjloalmllabegmfieohb)
- **Firefox:** [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/tab-manager-save-group-sleep/)

### From a release

1. Download the ZIP for your browser from the [Releases](../../releases) page.
2. **Chrome / Edge / Brave:** unzip `tab-manager-chromium-<version>.zip`, open `chrome://extensions` (`edge://extensions`, `brave://extensions`), turn on **Developer mode**, click **Load unpacked** and pick the unzipped folder.
3. **Firefox:** open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and pick `manifest.json` inside the unzipped `tab-manager-firefox-<version>.zip`. Temporary add-ons are removed when Firefox restarts; a permanent install needs the signed version from addons.mozilla.org.

A step-by-step guide for teams (Turkish) ships inside every ZIP as `TEAM-INSTALL.html` and lives at [docs/TEAM-INSTALL.html](docs/TEAM-INSTALL.html).

### From source

```bash
git clone https://github.com/soft-ai-solutions/tab-manager.git
cd tab-manager
npm ci
npm run build          # dist/chromium, dist/firefox and the ZIPs
```

Load `dist/chromium` (or `src/` directly) as an unpacked extension, or `dist/firefox/manifest.json` as a temporary Firefox add-on.

## Permissions

| Permission | Why |
| --- | --- |
| `tabs` | Read tab titles and addresses for search, duplicates, inactive tabs and grouping; activate, open and close tabs you choose, and put unused ones to sleep. |
| `tabGroups` | Create, name, colour and ungroup tab groups. |
| `storage` | Keep your saved tabs and groups in the browser profile. |
| `bookmarks` (optional) | Only when you turn on "Also copy groups to the bookmarks bar". |

No host permissions, no content scripts that run on their own, no remote code, no network requests. In Chromium a tiny background worker (`src/background.js`) reads and stores nothing; it only lets the browser keep the popup's process ready while you use your tabs. Details: [PRIVACY.md](PRIVACY.md).

## Development

Requirements: Node.js 22.12 or newer.

```bash
npm ci
npm run lint            # ESLint + Mozilla's web-ext lint on the Firefox build
npm test                # unit tests (node:test)
npm run test:coverage   # unit tests with coverage thresholds
npx playwright install chromium
npm run test:e2e        # real Chromium with the extension loaded
npm run check           # everything above
```

Project layout:

```
src/                 the extension (load this folder unpacked)
  core.mjs           all tab, group, storage and bookmark logic (pure, tested)
  background.js      Chromium only: keeps the popup's process ready, does no work
  boot.mjs           first paint: texts and open sections, then loads the rest
  popup.html/.mjs    the popup UI
  i18n.mjs           translations and plural rules
  _locales/          messages.json per language
scripts/build.mjs    builds Chromium, Chrome Web Store and Firefox packages (no dependencies)
tests/unit/          fast tests against an in-memory browser model
tests/e2e/           Playwright tests in real Chromium
docs/                team install guide, store listing texts
```

Pictures of web pages were part of versions 2.8 and 2.9. They now have their own extension, [Pagepic](https://github.com/soft-ai-solutions/pagepic), and Tab Manager needs two permissions fewer.

### Translations

Add `src/_locales/<code>/messages.json` with the same keys as `en`. Plural messages use `<key>_one`, `<key>_other` (and `_few`, `_many` when your language has them). `npm test` checks keys, placeholders and plural forms for every language.

### Releasing

1. Bump `version` in `src/manifest.json` and `package.json`, add a `CHANGELOG.md` entry and update the version in `docs/TEAM-INSTALL.html` (a test enforces this).
2. `npm run check`
3. Push a tag `v<version>`. The release workflow builds the three ZIPs and attaches them to a GitHub release.
4. Store uploads: `tab-manager-chrome-web-store-<version>.zip` for the Chrome Web Store and Edge Add-ons, `tab-manager-firefox-<version>.zip` for addons.mozilla.org. Listing texts are in [docs/STORE-LISTING.md](docs/STORE-LISTING.md).

## License

[MIT](LICENSE)
