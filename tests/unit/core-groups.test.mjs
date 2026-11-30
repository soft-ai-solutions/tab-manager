import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BOOKMARK_FOLDER_TITLE,
  LEGACY_BOOKMARK_FOLDER_TITLES,
  findNativeTabGroups,
  findSiteGroups,
  groupTabsBySite,
  isBookmarkFolder,
  isBookmarkItem,
  saveSiteGroupsAsBookmarks,
  ungroupTabGroup,
} from "../../src/core.mjs";
import {
  createFakeBookmarks,
  createFakeTabGroups,
  createFakeTabs,
  makeTab,
} from "../helpers/fake-browser.mjs";

const siteTabs = () => [
  makeTab({ id: 1, index: 2, url: "https://www.github.com/a" }),
  makeTab({ id: 2, index: 0, url: "https://github.com/b" }),
  makeTab({ id: 3, index: 1, url: "https://GITHUB.com/c" }),
  makeTab({ id: 4, index: 3, url: "https://docs.github.com/" }),
  makeTab({ id: 5, index: 4, url: "https://news.example/", pinned: true }),
  makeTab({ id: 6, index: 5, url: "https://news.example/2" }),
  makeTab({ id: 7, index: 6, url: "https://news.example/3", groupId: 9 }),
  makeTab({ id: 8, index: 0, windowId: 2, url: "https://github.com/z" }),
  makeTab({ id: 9, index: 7, url: "file:///tmp/a" }),
  makeTab({ id: 10, index: 8, url: "file:///tmp/b" }),
];

describe("findSiteGroups", () => {
  it("groups ungrouped, unpinned http(s) tabs per window and site", () => {
    const groups = findSiteGroups(siteTabs());
    assert.deepEqual(
      groups.map((group) => [group.key, group.tabs.map((tab) => tab.id)]),
      [["1:github.com", [2, 3, 1]]],
    );
  });

  it("can include tabs that are already grouped", () => {
    const groups = findSiteGroups(siteTabs(), { includeGrouped: true });
    assert.deepEqual(
      groups.map((group) => [group.key, group.tabs.map((tab) => tab.id)]),
      [
        ["1:github.com", [2, 3, 1]],
        ["1:news.example", [6, 7]],
      ],
    );
  });

  it("ignores tabs without an id or window", () => {
    const groups = findSiteGroups([
      makeTab({ id: -1, url: "https://a.example/" }),
      makeTab({ id: 2, windowId: undefined, url: "https://a.example/" }),
      makeTab({ id: 3, url: "https://a.example/" }),
    ]);
    assert.deepEqual(groups, []);
  });
});

describe("findNativeTabGroups", () => {
  it("lists existing groups per window ordered by index", () => {
    const groups = findNativeTabGroups([
      makeTab({ id: 1, groupId: 7, index: 3 }),
      makeTab({ id: 2, groupId: 7, index: 1 }),
      makeTab({ id: 3, groupId: 4, windowId: 2 }),
      makeTab({ id: 4, groupId: -1 }),
      makeTab({ id: 5, groupId: undefined }),
    ]);
    assert.deepEqual(
      groups.map((group) => [group.key, group.tabs.map((tab) => tab.id)]),
      [
        ["1:7", [2, 1]],
        ["2:4", [3]],
      ],
    );
  });
});

describe("findNativeTabGroups order", () => {
  it("follows the tab strip, not the browser's internal group ids", () => {
    const groups = findNativeTabGroups([
      makeTab({ id: 1, groupId: 900, index: 0 }),
      makeTab({ id: 2, groupId: 100, index: 4 }),
      makeTab({ id: 3, groupId: 900, index: 1 }),
      makeTab({ id: 4, groupId: 500, index: 4, windowId: 0 }),
      makeTab({ id: 5, groupId: 300, index: 4 }),
      makeTab({ id: 6, groupId: 700, index: 9, windowId: 1, pinned: false }),
      makeTab({ id: 7, groupId: 800, index: 2 }),
    ]);
    assert.deepEqual(
      groups.map((group) => group.groupId),
      [500, 900, 800, 100, 300, 700],
    );
  });
});

describe("groupTabsBySite", () => {
  it("reports when the browser has no tab group support", async () => {
    const api = createFakeTabs(siteTabs());
    delete api.group;
    assert.equal((await groupTabsBySite(api, {})).supported, false);
    assert.equal((await groupTabsBySite(createFakeTabs([]), undefined)).supported, false);
  });

  it("creates a named group for each candidate", async () => {
    const api = createFakeTabs(siteTabs());
    const tabGroups = createFakeTabGroups(api);
    const result = await groupTabsBySite(api, tabGroups);
    assert.equal(result.created, 1);
    assert.equal(result.failed, 0);
    assert.deepEqual(result.remaining, []);
    const [groupId] = [...api.groups.keys()];
    assert.equal(api.groups.get(groupId).title, "github.com");
    assert.deepEqual(
      api.all.filter((tab) => tab.groupId === groupId).map((tab) => tab.id).sort(),
      [1, 2, 3],
    );
    assert.deepEqual(api.calls.find((call) => call[0] === "group")[2], { windowId: 1 });
  });

  it("counts group and rename failures separately", async () => {
    const tabs = [
      makeTab({ id: 1, url: "https://a.example/1" }),
      makeTab({ id: 2, url: "https://a.example/2" }),
      makeTab({ id: 3, url: "https://b.example/1" }),
      makeTab({ id: 4, url: "https://b.example/2" }),
    ];
    const api = createFakeTabs(tabs, {
      failOn: { group: (ids) => ids.includes(1) },
    });
    const result = await groupTabsBySite(
      api,
      createFakeTabGroups(api, { failOn: { update: true } }),
    );
    assert.equal(result.created, 1);
    assert.equal(result.failed, 1);
    assert.equal(result.renameFailed, 1);
    assert.deepEqual(
      result.remaining.map((group) => group.site),
      ["a.example"],
    );
  });

  it("skips a candidate that changed after the first scan", async () => {
    const api = createFakeTabs([
      makeTab({ id: 1, url: "https://a.example/1" }),
      makeTab({ id: 2, url: "https://a.example/2" }),
    ]);
    const originalQuery = api.query.bind(api);
    let calls = 0;
    api.query = async () => {
      calls += 1;
      if (calls === 2) {
        api.all[1].url = "https://other.example/";
      }
      return originalQuery();
    };
    const result = await groupTabsBySite(api, createFakeTabGroups(api));
    assert.equal(result.created, 0);
  });
});

describe("ungroupTabGroup", () => {
  it("ungroups every tab of the group and verifies it", async () => {
    const api = createFakeTabs([
      makeTab({ id: 1, groupId: 5 }),
      makeTab({ id: 2, groupId: 5 }),
      makeTab({ id: 3, groupId: 6 }),
    ]);
    const result = await ungroupTabGroup(api, 5);
    assert.deepEqual(result, { supported: true, ungrouped: 2, remaining: [] });
    assert.equal(api.all[2].groupId, 6);
  });

  it("handles unsupported browsers, empty groups and partial failures", async () => {
    assert.equal((await ungroupTabGroup({}, 1)).supported, false);
    const empty = createFakeTabs([makeTab({ id: 1 })]);
    assert.deepEqual(await ungroupTabGroup(empty, 5), {
      supported: true,
      ungrouped: 0,
      remaining: [],
    });
    const stubborn = createFakeTabs(
      [makeTab({ id: 1, groupId: 5 }), makeTab({ id: 2, groupId: 5 })],
      { failOn: { ungroupKeep: (id) => id === 2 } },
    );
    const partial = await ungroupTabGroup(stubborn, 5);
    assert.equal(partial.ungrouped, 1);
    assert.deepEqual(partial.remaining.map((tab) => tab.id), [2]);
    const throwing = createFakeTabs([makeTab({ id: 1, groupId: 5 })], {
      failOn: { ungroup: true },
    });
    const failed = await ungroupTabGroup(throwing, 5);
    assert.equal(failed.ungrouped, 0);
    assert.equal(failed.remaining.length, 1);
  });
});

describe("bookmark node helpers", () => {
  it("recognise Chrome nodes (no type) and Firefox nodes (with type)", () => {
    assert.equal(isBookmarkFolder({ id: "1", title: "Bar" }), true);
    assert.equal(isBookmarkFolder({ id: "2", url: "https://a.example/" }), false);
    assert.equal(isBookmarkFolder({ type: "folder" }), true);
    assert.equal(isBookmarkFolder({ type: "separator" }), false);
    assert.equal(isBookmarkFolder(null), false);
    assert.equal(isBookmarkItem({ url: "https://a.example/" }), true);
    assert.equal(isBookmarkItem({ type: "bookmark", url: "https://a.example/" }), true);
    assert.equal(isBookmarkItem({ type: "separator", url: "data:" }), false);
    assert.equal(isBookmarkItem({ title: "folder" }), false);
    assert.equal(isBookmarkItem(undefined), false);
  });
});

for (const flavor of ["chrome", "firefox"]) {
  describe(`saveSiteGroupsAsBookmarks (${flavor} bookmark tree)`, () => {
    const groups = [
      {
        site: "github.com",
        tabs: [
          makeTab({ id: 1, title: "Repo", url: "https://github.com/org/repo" }),
          makeTab({ id: 2, title: "", url: "https://github.com/org/other" }),
          makeTab({ id: 3, title: "Secret", url: "https://user:pass@github.com/" }),
          makeTab({ id: 4, title: "Local", url: "file:///etc/hosts" }),
        ],
      },
    ];

    it("creates the folder tree once and is idempotent", async () => {
      const bookmarks = createFakeBookmarks({ flavor });
      const first = await saveSiteGroupsAsBookmarks(bookmarks, groups);
      assert.equal(first.foldersCreated, 2);
      assert.equal(first.bookmarksCreated, 2);
      assert.equal(first.skipped, 2);
      const [root] = bookmarks.childrenOf(bookmarks.barId);
      assert.equal(root.title, BOOKMARK_FOLDER_TITLE);
      assert.equal(first.folderId, root.id);
      const [site] = bookmarks.childrenOf(root.id);
      assert.equal(site.title, "github.com");
      assert.deepEqual(
        bookmarks.childrenOf(site.id).map((node) => [node.title, node.url]),
        [
          ["Repo", "https://github.com/org/repo"],
          ["https://github.com/org/other", "https://github.com/org/other"],
        ],
      );

      const second = await saveSiteGroupsAsBookmarks(bookmarks, groups, first.folderId);
      assert.deepEqual(
        { ...second, folderId: undefined },
        {
          folderId: undefined,
          foldersCreated: 0,
          bookmarksCreated: 0,
          bookmarksUpdated: 0,
          skipped: 2,
        },
      );
      assert.equal(bookmarks.childrenOf(bookmarks.barId).length, 1);
    });

    it("updates titles of existing bookmarks instead of duplicating them", async () => {
      const bookmarks = createFakeBookmarks({ flavor });
      const { folderId } = await saveSiteGroupsAsBookmarks(bookmarks, groups);
      const renamed = [
        { site: "github.com", tabs: [{ ...groups[0].tabs[0], title: "Repo v2" }] },
      ];
      const result = await saveSiteGroupsAsBookmarks(bookmarks, renamed, folderId);
      assert.equal(result.bookmarksUpdated, 1);
      assert.equal(result.bookmarksCreated, 0);
    });

    it("reuses a folder from an earlier release or another language", async () => {
      const bookmarks = createFakeBookmarks({ flavor });
      const legacy = await bookmarks.create({
        parentId: bookmarks.barId,
        title: LEGACY_BOOKMARK_FOLDER_TITLES[0],
      });
      const result = await saveSiteGroupsAsBookmarks(bookmarks, groups, null, {
        folderTitle: "Tab-Manager (Erweiterung)",
      });
      assert.equal(result.folderId, legacy.id);
      assert.equal(bookmarks.childrenOf(bookmarks.barId).length, 1);
    });

    it("ignores a stale stored folder id and a user folder with another name", async () => {
      const bookmarks = createFakeBookmarks({ flavor });
      await bookmarks.create({ parentId: bookmarks.barId, title: "My stuff" });
      const elsewhere = await bookmarks.create({ parentId: "other", title: BOOKMARK_FOLDER_TITLE });
      const result = await saveSiteGroupsAsBookmarks(bookmarks, groups, elsewhere.id);
      assert.notEqual(result.folderId, elsewhere.id);
      const missing = await saveSiteGroupsAsBookmarks(bookmarks, groups, "does-not-exist");
      assert.equal(missing.folderId, result.folderId);
    });
  });
}

describe("saveSiteGroupsAsBookmarks errors", () => {
  it("does nothing for an empty list", async () => {
    assert.deepEqual(await saveSiteGroupsAsBookmarks(undefined, [], "7"), {
      folderId: "7",
      foldersCreated: 0,
      bookmarksCreated: 0,
      bookmarksUpdated: 0,
      skipped: 0,
    });
  });

  it("fails clearly without the API or without a bookmarks bar", async () => {
    const groups = [{ site: "a", tabs: [makeTab()] }];
    await assert.rejects(saveSiteGroupsAsBookmarks(undefined, groups), TypeError);
    const bookmarks = createFakeBookmarks();
    bookmarks.getTree = async () => [{ id: "root", title: "", children: [] }];
    await assert.rejects(saveSiteGroupsAsBookmarks(bookmarks, groups), /not found/);
  });
});
