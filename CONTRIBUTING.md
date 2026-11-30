# Contributing

Thanks for helping. Small, focused pull requests are easiest to review.

1. `npm ci`
2. Make the change in `src/`. Logic belongs in `src/core.mjs` as plain functions that take the browser APIs as arguments, so it can be unit tested.
3. Add or update tests: `tests/unit/` for logic, `tests/e2e/` for behaviour in the real browser.
4. Run `npm run check` (lint, unit tests with coverage, end-to-end tests). Install the test browser once with `npx playwright install chromium`.
5. Describe what changed and how you tested it in the pull request.

## Rules

- Every user-facing string goes through `src/_locales/*/messages.json`. Add the key to **every** language; tests fail otherwise. Use `<key>_one` / `<key>_other` for anything with a number.
- No em dash (U+2014) in user-facing text.
- No new permissions without a clear reason in the pull request. No network requests, analytics or remote code.
- Never render page titles or addresses as HTML.
- Destructive actions (closing tabs, deleting saved items) must re-check state right before acting and report only what the browser confirms.
