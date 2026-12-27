# Security Policy

## Supported versions

Only the latest release receives fixes.

## Reporting a vulnerability

Please report privately through GitHub: **Security → Report a vulnerability** on this repository. Do not open a public issue for security problems.

Include the browser and version, the extension version, steps to reproduce and the impact. You will get a first answer within 7 days.

## Design notes

- Manifest V3 with the browser's default content security policy: no remote code, no `eval`, no inline scripts.
- No host permissions or network requests. The background worker (Chromium only) has empty listeners: it reads, stores and sends nothing. Code runs in a page only for a full-page screenshot, only in the tab the user is on, and only after a button press (`activeTab`).
- All page-derived text (titles, addresses) is rendered with `textContent`, never as HTML. ESLint and a unit test forbid `innerHTML`, `eval` and network APIs in `src/`.
- Saved addresses are limited to `http`/`https` without embedded credentials, and are validated again when read back.
