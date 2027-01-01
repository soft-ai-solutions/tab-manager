# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [3.0.2] - 2027-01-01

### Fixed

- Right after installing or updating, Chrome, Edge and Brave can lose the texts of an extension until they are restarted. Tab Manager then showed internal names such as "saveTab" instead of sentences. It now reads its own language files in that case, in every language.

## [3.0.1] - 2026-12-28

### Changed

- Firefox: the extension does not run in private windows any more, so their tabs can never be saved. Nothing changes in Chrome, Edge and Brave.

## [3.0.0] - 2026-12-27

### Added

- **Free up memory:** puts tabs to sleep that were not used for 30 minutes. They stay in the tab bar and load again when you open them. The tab you are on, pinned tabs and tabs with sound stay awake, and nothing is closed.

### Changed

- The screenshot has its own extension now: [Pagepic](https://github.com/soft-ai-solutions/pagepic). People who used an earlier version see one short note about it.
- Long lists answer faster: in a browser with a thousand tabs only the rows near the window are laid out.
- In the stores the name now says what it does: "Tab Manager: Save, Group & Sleep Tabs". The popup keeps the short name.
- Two permissions fewer: `activeTab` and `scripting` are gone. Tab Manager can no longer run anything inside a page.

## [2.9.0] - 2026-12-27

### Fixed

- **Opening:** the popup is shown before the rest of the extension is loaded. Until now the browser waited for every file, the screenshot and PDF code included, before it showed anything, which took long on a busy computer. What you type or press in the meantime is kept.
- **Opening on a busy computer (Chromium):** every click used to start a new browser process first. A tiny background worker now wakes with your tab and window use, so that process is usually there before the click. It reads and stores nothing, has no timer, and sleeps when the browser is idle. No new permission.
- Long lists of saved items are drawn faster, and the screenshot code is only loaded when you use it.

### Added

- **The pressed button answers:** "Copy picture" turns green with a check mark and says "Copied"; the save and download buttons answer in the same way. If something goes wrong, the button turns red and says so. In all five languages.
- Status lines show success in green and problems in red, each with an icon.

### Changed

- New look for the popup: sections with icons, larger text (nothing under 13 px), larger buttons, a search field with an icon, and a drawn switch and number field instead of the browser's own.

## [2.8.0] - 2026-12-23

### Added

- **Screenshot:** a new section in the popup photographs the whole page from top to bottom, or only the visible area. The picture can be saved as PNG or copied. It works on long pages, on web apps that scroll inside a box, and on high-density screens; bars that stay on screen appear once instead of in every part, pictures that load while scrolling are included, and the page is put back exactly as it was, even if the popup closes halfway.
- **Long pages as PDF:** the picture can be saved as an A4 PDF. It is cut between lines instead of through them, every page keeps the sharpness of the screen, and nothing is uploaded. Pages up to 60,000 pixels long are captured. If the computer stalls during a long capture, it goes on where it was.
- Two permissions without an install warning: `activeTab` (photograph the tab you are on after you press the button) and `scripting` (scroll that tab for a full-page screenshot).

### Fixed

- Reopening a saved group could stop after the first tab, because the browser closes the popup as soon as another tab becomes active. All tabs are now opened and grouped in the background, and the first one is shown at the end.
- Pressing `Enter` right after typing in the search box did nothing until the result list appeared. It now opens the first match at once.

## [2.7.1] - 2026-12-03

### Fixed

- Group by site created a second group for a site that already had one. Tabs now join the site's existing group (even a single new tab), duplicate groups of the same site in a window are merged into the leftmost one, and groups you named yourself are never touched. Running it again never creates another group for the same site.
- Turning off "Also copy groups to the bookmarks bar" now gives the bookmarks permission back, so the extension cannot change bookmarks while the option is off. Copying also checks the saved setting, not only the checkbox.
- The Group by site section explains that a browser can pin new tab groups to the bookmarks bar by itself, and where to switch that off.

### Changed

- The group button now reads "Group N sites", since it can create groups and add tabs to existing ones.

## [2.7.0] - 2026-11-30

### Added

- Close a tab straight from the search results with the × button, or with Delete / Backspace on the selected result. Focus moves to the next result and the browser confirms the tab is gone before it is reported.
- "Save all tabs in this window" in the Saved section stores the whole window as one group.
- The header shows how many tabs and windows are open.
- The popup remembers which sections were open and the inactive-days value.

### Fixed

- The focus ring of the search box covered the "Search open tabs" label; text fields now have their own ring and space below every label.
- Long addresses wrapped over many lines in percent-encoded form; results now show one readable line (for example `example.com/wiki/İstanbul`) with the full address on hover, and long titles stop after two lines.
- Lists inside the popup scrolled on their own and cut buttons in half; only search results keep their own scroll area now.
- The note in the Saved section sat directly under the search field.

## [2.6.0] - 2026-11-30

### Added

- Interface in English, Turkish, German, Spanish and French, following the browser language, with correct plural forms per language.
- Dark theme that follows the system setting.
- Keyboard shortcut `Alt+Shift+K` to open the popup (changeable in the browser's shortcut settings). `Enter` opens the first search match; arrow keys move through results.
- Existing tab groups are listed with their real name and colour.
- Two-step delete for saved items.
- Builds for Chromium, the Chrome Web Store (without `key`) and Firefox (with add-on ID and the "no data collected" declaration) from one source.
- Unit tests with coverage thresholds, real-Chromium end-to-end tests, Firefox `web-ext lint`, CI and release workflows.

### Fixed

- Copying groups to bookmarks failed in Chrome, Edge and Brave: Chromium bookmark nodes have no `type` field, so the bookmarks bar was never found.
- Bookmark copying stayed off after granting permission in Firefox, which closes the popup while asking.
- One damaged saved record made the whole Saved list unreadable; it is now skipped and counted.
- Window labels showed internal window IDs; they now read "Window 1", "Window 2".

### Changed

- Inactive-tab cleanup never closes pinned or sound-playing tabs.
- The inactive-days field accepts 1 to 3650 and explains invalid input under the field.
- The bookmark folder is named in the interface language; folders made by earlier versions are found and reused.
- Source moved to `src/`. The unused `runner.html` page (which could close tabs on load) was removed.

## [2.5.2]

- Last version before the public repository: Turkish-only interface, search, saved tabs and groups, site grouping, optional bookmark copy, duplicate and inactive tab cleanup.
