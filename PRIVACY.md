# Privacy Policy

_Last updated: 23 December 2026 · applies to Tab Manager 2.8.0 and later_

Tab Manager does not collect, send, sell or share any data. It has no server, no account, no analytics and makes no network requests.

## What the extension reads

- **Open tabs** (title, address, window, pinned/active/audible state, last-used time) to search, group, find duplicates and find inactive tabs. This is read on your device when you open the popup and is never stored, except as described below.
- **Tab groups** (name and colour) to list, save and restore them.
- **The page you are on**, only when you press a screenshot button. The extension scrolls that tab, photographs it, joins the pictures (or makes the PDF) on your device and puts the page back as it was. The picture stays in the popup until you close it, save it or copy it; the extension does not keep it.
- **Bookmarks**, only if you turn on "Also copy groups to the bookmarks bar". The extension then reads the bookmarks bar to find or create its own folder and writes bookmarks into it. It never deletes bookmarks. Turning the option off gives the bookmarks permission back to the browser.

## What the extension stores

- **Saved tabs and groups** that you save yourself: name, colour, creation time, and each tab's title and full address (including query parameters, which can contain tokens; only save addresses you want kept). Stored in the browser's extension storage (`storage.local`) in your profile. Addresses that are not `http`/`https` or that contain a user name or password are never saved.
- **Four settings** in the popup's local storage: whether bookmark copying is on, the ID of the bookmark folder it uses, which sections of the popup were open, and the inactive-days value.

Nothing is synced by the extension. Your browser may include extension data in its own profile backups.

## How to delete your data

- Delete a single saved item with **Delete** in the **Saved** section.
- Remove all data by removing the extension from your browser. Bookmarks the extension created stay in your bookmarks until you delete them.

## Permissions

`tabs`, `tabGroups`, `storage`, `activeTab`, `scripting`, and the optional `bookmarks`. See the README for what each is used for. The extension declares to Firefox that it collects no data (`data_collection_permissions: none`).

## Contact

Open an issue in this repository. For security reports see [SECURITY.md](SECURITY.md).
