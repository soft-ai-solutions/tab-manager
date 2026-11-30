import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DAY_MS,
  activateTab,
  closeDuplicateTabs,
  closeStaleTabs,
  findDuplicateGroups,
  findStaleTabs,
  findTabsBySearch,
} from "../../src/core.mjs";
import {
  DAY,
  NOW,
  createFakeTabs,
  createFakeWindows,
  makeTab,
} from "../helpers/fake-browser.mjs";

const EXT = "abcdefghijklmnopabcdefghijklmnop";

describe("findStaleTabs", () => {
  const options = { now: NOW, days: 7, extensionId: EXT };

  it("validates now and days", () => {
    assert.throws(() => findStaleTabs([], { ...options, now: NaN }), TypeError);
    assert.throws(() => findStaleTabs([], { ...options, days: 0 }), RangeError);
    assert.throws(() => findStaleTabs([], { ...options, days: 1.5 }), RangeError);
    assert.throws(() => findStaleTabs([], { ...options, days: "7" }), RangeError);
  });

  it("uses an inclusive cutoff of exactly N days", () => {
    const tabs = [
      makeTab({ id: 1, lastAccessed: NOW - 7 * DAY }),
      makeTab({ id: 2, lastAccessed: NOW - 7 * DAY + 1 }),
    ];
    assert.deepEqual(
      findStaleTabs(tabs, options).map((tab) => tab.id),
      [1],
    );
    assert.equal(DAY_MS, DAY);
  });

  it("never selects active, pinned, audible, extension or invalid tabs", () => {
    const old = NOW - 30 * DAY;
    const tabs = [
      makeTab({ id: 1, lastAccessed: old, active: true }),
      makeTab({ id: 2, lastAccessed: old, pinned: true }),
      makeTab({ id: 3, lastAccessed: old, audible: true }),
      makeTab({ id: 4, lastAccessed: old, url: `chrome-extension://${EXT}/popup.html` }),
      makeTab({ id: 5, lastAccessed: old, url: "moz-extension://uuid/popup.html" }),
      makeTab({ id: -1, lastAccessed: old }),
      makeTab({ id: 6, lastAccessed: undefined }),
      makeTab({ id: 7, lastAccessed: old, active: undefined }),
      makeTab({ id: 8, lastAccessed: old }),
      makeTab({ id: 9, lastAccessed: old, url: "chrome-extension://other-extension/page.html" }),
    ];
    assert.deepEqual(
      findStaleTabs(tabs, options).map((tab) => tab.id),
      [8, 9],
    );
  });

  it("sorts oldest first", () => {
    const tabs = [
      makeTab({ id: 1, lastAccessed: NOW - 10 * DAY }),
      makeTab({ id: 2, lastAccessed: NOW - 20 * DAY }),
    ];
    assert.deepEqual(
      findStaleTabs(tabs, options).map((tab) => tab.id),
      [2, 1],
    );
  });
});

describe("closeStaleTabs", () => {
  const run = (api, days = 7) =>
    closeStaleTabs(api, { days, extensionId: EXT, now: () => NOW });

  it("closes only stale tabs and verifies they are gone", async () => {
    const api = createFakeTabs([
      makeTab({ id: 1, lastAccessed: NOW - 10 * DAY }),
      makeTab({ id: 2, lastAccessed: NOW - DAY }),
      makeTab({ id: 3, lastAccessed: NOW - 10 * DAY, pinned: true }),
    ]);
    const result = await run(api);
    assert.equal(result.closed, 1);
    assert.equal(result.leftOpen, 0);
    assert.deepEqual(result.remaining, []);
    assert.deepEqual(
      api.all.map((tab) => tab.id),
      [2, 3],
    );
  });

  it("re-checks each tab right before closing it", async () => {
    const api = createFakeTabs([
      makeTab({ id: 1, lastAccessed: NOW - 10 * DAY }),
      makeTab({ id: 2, lastAccessed: NOW - 10 * DAY }),
    ]);
    const originalGet = api.get.bind(api);
    api.get = async (tabId) => {
      if (tabId === 2) {
        // The user switched to tab 2 after the scan.
        api.all.find((tab) => tab.id === 2).active = true;
      }
      return originalGet(tabId);
    };
    const result = await run(api);
    assert.equal(result.closed, 1);
    assert.deepEqual(
      api.all.map((tab) => tab.id),
      [2],
    );
  });

  it("skips tabs that disappeared and reports tabs that refused to close", async () => {
    const api = createFakeTabs(
      [
        makeTab({ id: 1, lastAccessed: NOW - 10 * DAY }),
        makeTab({ id: 2, lastAccessed: NOW - 10 * DAY }),
        makeTab({ id: 3, lastAccessed: NOW - 10 * DAY }),
      ],
      {
        failOn: {
          get: (id) => id === 1,
          remove: (id) => id === 2,
          removeSilently: (id) => id === 3,
        },
      },
    );
    const result = await run(api);
    assert.equal(result.closed, 0);
    assert.equal(result.leftOpen, 2);
    assert.deepEqual(
      result.remaining.map((tab) => tab.id),
      [1, 2, 3],
    );
  });

  it("rejects an invalid threshold before touching tabs", async () => {
    const api = createFakeTabs([makeTab({ lastAccessed: NOW - 10 * DAY })]);
    await assert.rejects(run(api, 0), RangeError);
    assert.equal(api.calls.length, 0);
  });
});

describe("findTabsBySearch", () => {
  const tabs = [
    makeTab({ id: 1, title: "İstanbul hava durumu", url: "https://hava.example/ist" }),
    makeTab({ id: 2, title: "Café crème recipe", url: "https://food.example/cafe" }),
    makeTab({ id: 3, title: "GitHub pull request", url: "https://github.com/org/repo/pull/1", pinned: true }),
    makeTab({ id: 4, title: "GitHub issues", url: "https://github.com/org/repo/issues", active: true }),
    makeTab({ id: 5, title: undefined, url: undefined }),
    makeTab({ id: -1, title: "GitHub ghost" }),
  ];

  it("returns nothing for empty or whitespace queries", () => {
    assert.deepEqual(findTabsBySearch(tabs, ""), []);
    assert.deepEqual(findTabsBySearch(tabs, "   "), []);
    assert.deepEqual(findTabsBySearch(tabs, null), []);
  });

  it("ignores case, accents and Turkish dotted/dotless i", () => {
    assert.deepEqual(findTabsBySearch(tabs, "istanbul").map((tab) => tab.id), [1]);
    assert.deepEqual(findTabsBySearch(tabs, "ISTANBUL").map((tab) => tab.id), [1]);
    assert.deepEqual(findTabsBySearch(tabs, "cafe creme").map((tab) => tab.id), [2]);
    assert.deepEqual(findTabsBySearch(tabs, "hava DURUMU").map((tab) => tab.id), [1]);
  });

  it("requires every term and matches the address too", () => {
    assert.deepEqual(findTabsBySearch(tabs, "github pull").map((tab) => tab.id), [3]);
    assert.deepEqual(findTabsBySearch(tabs, "food.example").map((tab) => tab.id), [2]);
    assert.deepEqual(findTabsBySearch(tabs, "github nothing"), []);
  });

  it("ranks the active tab, then pinned, then most recent, and skips invalid ids", () => {
    assert.deepEqual(findTabsBySearch(tabs, "github").map((tab) => tab.id), [4, 3]);
    const recent = [
      makeTab({ id: 10, title: "doc", lastAccessed: 1 }),
      makeTab({ id: 11, title: "doc", lastAccessed: 5 }),
      makeTab({ id: 12, title: "doc", lastAccessed: 5 }),
    ];
    assert.deepEqual(findTabsBySearch(recent, "doc").map((tab) => tab.id), [11, 12, 10]);
  });
});

describe("findDuplicateGroups / closeDuplicateTabs", () => {
  it("groups by address without the #fragment and keeps the best tab", () => {
    const groups = findDuplicateGroups([
      makeTab({ id: 1, url: "https://a.example/page#one", lastAccessed: 10 }),
      makeTab({ id: 2, url: "https://a.example/page#two", lastAccessed: 20 }),
      makeTab({ id: 3, url: "https://a.example/page", pinned: true }),
      makeTab({ id: 4, url: "https://a.example/other" }),
      makeTab({ id: 5, url: "chrome://settings" }),
      makeTab({ id: 6, url: "chrome://settings" }),
      makeTab({ id: 7, url: "not a url" }),
      makeTab({ id: 8, url: "https://b.example/?q=1", active: true }),
      makeTab({ id: 9, url: "https://b.example/?q=1" }),
    ]);
    assert.deepEqual(
      groups.map((group) => ({
        key: group.key,
        keeper: group.keeper.id,
        duplicates: group.duplicates.map((tab) => tab.id),
      })),
      [
        { key: "https://a.example/page", keeper: 3, duplicates: [2, 1] },
        { key: "https://b.example/?q=1", keeper: 8, duplicates: [9] },
      ],
    );
  });

  it("treats different query strings as different pages", () => {
    const groups = findDuplicateGroups([
      makeTab({ id: 1, url: "https://a.example/?id=1" }),
      makeTab({ id: 2, url: "https://a.example/?id=2" }),
    ]);
    assert.deepEqual(groups, []);
  });

  it("never closes an active or pinned copy", async () => {
    const api = createFakeTabs([
      makeTab({ id: 1, url: "https://a.example/", active: true }),
      makeTab({ id: 2, url: "https://a.example/", pinned: true }),
      makeTab({ id: 3, url: "https://a.example/" }),
    ]);
    const result = await closeDuplicateTabs(api);
    assert.equal(result.closed, 1);
    assert.deepEqual(
      api.all.map((tab) => tab.id),
      [1, 2],
    );
    assert.deepEqual(result.remaining, []);
  });

  it("does not close a tab that stopped being a duplicate mid-run", async () => {
    const api = createFakeTabs([
      makeTab({ id: 1, url: "https://a.example/", lastAccessed: 30 }),
      makeTab({ id: 2, url: "https://a.example/", lastAccessed: 20 }),
      makeTab({ id: 3, url: "https://a.example/", lastAccessed: 10 }),
    ]);
    const originalRemove = api.remove.bind(api);
    api.remove = async (tabId) => {
      await originalRemove(tabId);
      // The user navigates tab 1 elsewhere: tab 3 is now the only copy left with 2 gone.
      const keeper = api.all.find((tab) => tab.id === 1);
      if (keeper) {
        keeper.url = "https://elsewhere.example/";
      }
    };
    const result = await closeDuplicateTabs(api);
    assert.equal(result.closed, 1);
    assert.deepEqual(
      api.all.map((tab) => tab.id),
      [1, 3],
    );
  });

  it("reports copies that could not be closed", async () => {
    const api = createFakeTabs(
      [
        makeTab({ id: 1, url: "https://a.example/", lastAccessed: 30 }),
        makeTab({ id: 2, url: "https://a.example/", lastAccessed: 20 }),
      ],
      { failOn: { remove: true } },
    );
    const result = await closeDuplicateTabs(api);
    assert.equal(result.closed, 0);
    assert.equal(result.leftOpen, 1);
    assert.equal(result.remaining.length, 1);
  });
});

describe("activateTab", () => {
  it("activates the tab and focuses its window", async () => {
    const api = createFakeTabs([
      makeTab({ id: 1, windowId: 3, active: true }),
      makeTab({ id: 2, windowId: 3 }),
    ]);
    const windows = createFakeWindows();
    assert.deepEqual(await activateTab(api, windows, 2), {
      activated: true,
      windowFocused: true,
    });
    assert.deepEqual(windows.calls, [[3, { focused: true }]]);
    assert.equal(api.all.find((tab) => tab.id === 2).active, true);
  });

  it("reports when the window cannot be focused", async () => {
    const api = createFakeTabs([makeTab({ id: 2 })]);
    const result = await activateTab(api, createFakeWindows({ failFocus: true }), 2);
    assert.deepEqual(result, { activated: true, windowFocused: false });
  });

  it("fails loudly when the tab is gone or did not activate", async () => {
    const api = createFakeTabs([makeTab({ id: 2 })], {
      failOn: { ignoreActivate: true },
    });
    await assert.rejects(activateTab(api, createFakeWindows(), 99));
    await assert.rejects(activateTab(api, createFakeWindows(), 2), /did not activate/);
  });
});
