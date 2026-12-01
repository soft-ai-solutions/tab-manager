import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { closeTab, formatDisplayUrl, summarizeTabs } from "../../src/core.mjs";
import { createFakeTabs, makeTab } from "../helpers/fake-browser.mjs";

describe("formatDisplayUrl", () => {
  it("drops the scheme and www, and decodes readable characters", () => {
    assert.equal(formatDisplayUrl("https://www.example.com/"), "example.com");
    assert.equal(formatDisplayUrl("http://example.com:8080/a%20b?q=%C3%A7ay#top"), "example.com:8080/a b?q=çay#top");
    assert.equal(formatDisplayUrl("https://tr.wikipedia.org/wiki/%C4%B0stanbul"), "tr.wikipedia.org/wiki/İstanbul");
  });

  it("keeps invalid encodings and non-web addresses as they are", () => {
    assert.equal(formatDisplayUrl("https://example.com/%E0%A4%A"), "example.com/%E0%A4%A");
    assert.equal(formatDisplayUrl("chrome://settings/"), "chrome://settings/");
    assert.equal(formatDisplayUrl("not a url"), "not a url");
    assert.equal(formatDisplayUrl(""), "");
    assert.equal(formatDisplayUrl(undefined), "");
  });
});

describe("summarizeTabs", () => {
  it("counts valid tabs and distinct windows", () => {
    assert.deepEqual(
      summarizeTabs([
        makeTab({ id: 1, windowId: 1 }),
        makeTab({ id: 2, windowId: 1 }),
        makeTab({ id: 3, windowId: 7 }),
        makeTab({ id: -1, windowId: 9 }),
        makeTab({ id: 4, windowId: undefined }),
      ]),
      { tabs: 4, windows: 2 },
    );
    assert.deepEqual(summarizeTabs([]), { tabs: 0, windows: 0 });
  });
});

describe("closeTab", () => {
  it("closes the tab and confirms it is gone", async () => {
    const api = createFakeTabs([makeTab({ id: 1 }), makeTab({ id: 2 })]);
    assert.equal(await closeTab(api, 2), true);
    assert.deepEqual(api.all.map((tab) => tab.id), [1]);
  });

  it("reports false when the browser keeps the tab open", async () => {
    const throwing = createFakeTabs([makeTab({ id: 1 })], { failOn: { remove: true } });
    assert.equal(await closeTab(throwing, 1), false);
    const silent = createFakeTabs([makeTab({ id: 1 })], { failOn: { removeSilently: true } });
    assert.equal(await closeTab(silent, 1), false);
  });

  it("treats an already closed tab as closed and rejects bad ids", async () => {
    assert.equal(await closeTab(createFakeTabs([]), 5), true);
    await assert.rejects(closeTab(createFakeTabs([]), -1), TypeError);
    await assert.rejects(closeTab(createFakeTabs([]), "5"), TypeError);
  });
});
