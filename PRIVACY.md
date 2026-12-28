# Privacy Policy

_Last updated: 28 December 2026 · applies to Tab Manager 3.0.1 and later_

Tab Manager does not collect, send, sell or share any data. It has no server, no account, no analytics and makes no network requests.

## What the extension reads

- **Open tabs** (title, address, window, pinned/active/audible state, last-used time) to search, group, find duplicates, find inactive tabs and put unused ones to sleep. This is read on your device when you open the popup and is never stored, except as described below.
- **Tab groups** (name and colour) to list, save and restore them.
- **Bookmarks**, only if you turn on "Also copy groups to the bookmarks bar". The extension then reads the bookmarks bar to find or create its own folder and writes bookmarks into it. It never deletes bookmarks. Turning the option off gives the bookmarks permission back to the browser.

It cannot read or change what is inside a page.

## What the extension stores

- **Saved tabs and groups** that you save yourself: name, colour, creation time, and each tab's title and full address (including query parameters, which can contain tokens; only save addresses you want kept). Stored in the browser's extension storage (`storage.local`) in your profile. Addresses that are not `http`/`https` or that contain a user name or password are never saved.
- **Five settings** in the popup's local storage: whether bookmark copying is on, the ID of the bookmark folder it uses, which sections of the popup were open, the inactive-days value, and whether the note about the screenshot was closed.

In Firefox the extension does not run in private windows and does not see their tabs.

Nothing is synced by the extension. Your browser may include extension data in its own profile backups.

## How to delete your data

- Delete a single saved item with **Delete** in the **Saved** section.
- Remove all data by removing the extension from your browser. Bookmarks the extension created stay in your bookmarks until you delete them.

## Permissions

`tabs`, `tabGroups`, `storage`, and the optional `bookmarks`. See the README for what each is used for. The extension declares to Firefox that it collects no data (`data_collection_permissions: none`).

## Contact

Open an issue in this repository. For security reports see [SECURITY.md](SECURITY.md).
