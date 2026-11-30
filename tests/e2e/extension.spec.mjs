import { MESSAGES, expect, site, test } from "./fixtures.mjs";

const msg = (key, ...values) =>
  MESSAGES[key].message.replace(/\$arg(\d)\$/g, (_, n) => String(values[n - 1]));

test.describe("popup", () => {
  test("renders every string in English with no leftover keys", async ({ popup }) => {
    await expect(popup.locator("#search-status")).toHaveText(msg("searchHint"));
    await expect(popup.locator("#search-input")).toHaveAttribute("placeholder", msg("searchPlaceholder"));
    await expect(popup.locator("#search-input")).toBeFocused();
    await expect(popup.locator("html")).toHaveAttribute("lang", /^en/);
    for (const summary of ["savedPanel", "sitePanel", "dupPanel", "stalePanel"]) {
      await expect(popup.getByText(msg(summary), { exact: true })).toBeVisible();
    }
    await expect(popup.locator("#saved-sessions-status")).toHaveText(msg("savedEmpty"));

    // Open every panel and make sure no message key or __MSG_ placeholder leaked into the UI.
    for (const details of await popup.locator("details").all()) {
      await details.locator("summary").click();
    }
    const text = await popup.locator("body").innerText();
    expect(text).not.toContain("__MSG_");
    const leaked = Object.keys(MESSAGES).filter(
      (key) => /[A-Z_]/.test(key) && new RegExp(`\\b${key}\\b`).test(text),
    );
    expect(leaked).toEqual([]);
  });

  test("fits a 360px popup without horizontal scrolling, in light and dark mode", async ({ popup }) => {
    for (const details of await popup.locator("details").all()) {
      await details.locator("summary").click();
    }
    const overflow = await popup.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    const background = () => popup.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await popup.emulateMedia({ colorScheme: "light" });
    expect(await background()).toBe("rgb(243, 246, 243)");
    await popup.emulateMedia({ colorScheme: "dark" });
    expect(await background()).toBe("rgb(20, 26, 23)");

    const smallTargets = await popup.evaluate(() =>
      [...document.querySelectorAll("button:not([hidden]), input:not([type=checkbox])")]
        .filter((element) => element.offsetParent !== null)
        .filter((element) => element.getBoundingClientRect().height < 36)
        .map((element) => element.id || element.textContent),
    );
    expect(smallTargets).toEqual([]);
  });
});

test.describe("search", () => {
  test("finds tabs by title or address, ignoring accents, and Enter opens the first one", async ({ popup, browserApi }) => {
    const alpha = site("alpha", "/report", "Quarterly Café Report");
    await browserApi.openTabs([alpha, site("beta", "/notes", "Meeting notes")]);

    await popup.locator("#search-input").fill("cafe report");
    await expect(popup.locator("#search-status")).toHaveText(msg("searchMatches_one"));
    await expect(popup.locator("#search-results .tab-title")).toHaveText(["Quarterly Café Report"]);

    await popup.locator("#search-input").fill("beta.test");
    await expect(popup.locator("#search-results .tab-title")).toHaveText(["Meeting notes"]);

    await popup.locator("#search-input").fill("nothing-matches-this");
    await expect(popup.locator("#search-status")).toHaveText(msg("searchNoMatches"));
    await expect(popup.locator("#search-results")).toBeHidden();

    await popup.locator("#search-input").fill("quarterly");
    await expect(popup.locator("#search-results .tab-title")).toHaveCount(1);
    // Opening a tab closes the popup on purpose, possibly while the key press is still being reported.
    await popup.locator("#search-input").press("Enter").catch((error) => {
      if (!/closed/i.test(String(error))) {
        throw error;
      }
    });
    await expect
      .poll(async () => (await browserApi.tabs()).find((tab) => tab.url === alpha)?.active)
      .toBe(true);
  });

  test("arrow keys move from the search box into the results and back", async ({ popup, browserApi }) => {
    await browserApi.openTabs([site("gamma", "/1", "Gamma one"), site("gamma", "/2", "Gamma two")]);
    await popup.locator("#search-input").fill("gamma");
    await expect(popup.locator("#search-results .tab-result")).toHaveCount(2);
    await popup.locator("#search-input").press("ArrowDown");
    await expect(popup.locator("#search-results .tab-result").first()).toBeFocused();
    await popup.keyboard.press("ArrowDown");
    await expect(popup.locator("#search-results .tab-result").nth(1)).toBeFocused();
    await popup.keyboard.press("ArrowUp");
    await popup.keyboard.press("ArrowUp");
    await expect(popup.locator("#search-input")).toBeFocused();
    await popup.keyboard.press("Control+k");
    await expect(popup.locator("#search-input")).toBeFocused();
  });
});

test.describe("saved tabs and groups", () => {
  test("saves a tab, survives a reload, reopens it and deletes it in two steps", async ({ popup, browserApi, extensionId }) => {
    const url = site("delta", "/doc?id=7", "Delta document");
    await browserApi.openTabs([url]);
    await popup.locator("#search-input").fill("delta");
    await popup.getByRole("button", { name: msg("saveTabLabel", "Delta document") }).click();
    await expect(popup.locator("#saved-sessions-panel")).toHaveAttribute("open", "");
    await expect(popup.locator("#saved-sessions-status")).toHaveText(msg("savedTabDone"));

    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await popup.locator("#saved-sessions-panel summary").click();
    await expect(popup.locator("#saved-sessions-status")).toHaveText(msg("savedCount_one"));
    const item = popup.locator("#saved-sessions-results > li");
    await expect(item.locator(".group-title")).toHaveText("Delta document");

    await item.getByRole("button", { name: msg("openTabs_one") }).click();
    await expect(popup.locator("#saved-sessions-status")).toHaveText(msg("restoredOpened_one"));
    await expect.poll(async () => (await browserApi.tabs()).filter((tab) => tab.url === url).length).toBe(2);

    await popup.locator("#saved-sessions-search").fill("zzz");
    await expect(popup.locator("#saved-sessions-status")).toHaveText(msg("savedNoMatches"));
    await popup.locator("#saved-sessions-search").fill("delta");
    await expect(item).toHaveCount(1);

    const deleteButton = item.getByRole("button", { name: msg("deleteSaved") });
    await deleteButton.click();
    await expect(item.getByRole("button", { name: msg("deleteConfirm") })).toBeVisible();
    await item.getByRole("button", { name: msg("deleteConfirm") }).click();
    await expect(popup.locator("#saved-sessions-status")).toHaveText(msg("deleted"));
    await expect(item).toHaveCount(0);
    expect(await browserApi.evaluate(() => chrome.storage.local.get(null))).toEqual({});
    // Deleting a record never closes tabs.
    expect((await browserApi.tabs()).filter((tab) => tab.url === url)).toHaveLength(2);
  });

  test("the delete confirmation expires on its own", async ({ popup, browserApi }) => {
    await browserApi.openTabs([site("epsilon", "/", "Epsilon")]);
    await popup.locator("#search-input").fill("epsilon");
    await popup.getByRole("button", { name: msg("saveTabLabel", "Epsilon") }).click();
    const item = popup.locator("#saved-sessions-results > li");
    await item.getByRole("button", { name: msg("deleteSaved") }).click();
    await expect(item.getByRole("button", { name: msg("deleteConfirm") })).toBeVisible();
    await expect(item.getByRole("button", { name: msg("deleteSaved") })).toBeVisible({ timeout: 6000 });
    await expect(item).toHaveCount(1);
  });
});

test.describe("group by site", () => {
  test("creates named groups, lists them, saves one, ungroups it and restores it as a group", async ({ popup, browserApi }) => {
    await browserApi.openTabs([
      site("news", "/1", "News one"),
      site("news", "/2", "News two"),
      site("shop", "/a", "Shop A"),
      site("shop", "/b", "Shop B"),
      site("solo", "/", "Solo page"),
    ]);
    await popup.locator("#site-panel summary").click();
    await popup.getByRole("button", { name: msg("siteScan") }).click();
    await expect(popup.locator("#site-status")).toHaveText(msg("siteCandidates_other", 2));
    await expect(popup.locator("#site-results .group-title")).toHaveText(["news.test", "shop.test"]);

    await popup.getByRole("button", { name: msg("siteCreateButton_other", 2) }).click();
    await expect(popup.locator("#site-status")).toHaveText(msg("siteCreated_other", 2));
    await expect(popup.locator("#site-group-button")).toBeHidden();

    const groups = await browserApi.evaluate(() => chrome.tabGroups.query({}));
    expect(groups.map((group) => [group.title, group.color]).sort()).toEqual([
      ["news.test", "blue"],
      ["shop.test", "blue"],
    ]);
    const webTabs = await browserApi.webTabs();
    expect(webTabs.find((tab) => tab.title === "Solo page").groupId).toBe(-1);

    const existing = popup.locator("#site-existing-groups > li");
    await expect(existing.locator(".group-title")).toHaveText(["news.test", "shop.test"]);

    await existing.first().getByRole("button", { name: msg("saveGroupLabel", "news.test") }).click();
    await expect(popup.locator("#saved-sessions-status")).toHaveText(msg("savedGroupDone_other", 2));

    await existing.first().getByRole("button", { name: msg("ungroupButton") }).click();
    await expect(popup.locator("#site-status")).toHaveText(msg("ungrouped_other", 2));
    await expect(existing).toHaveCount(1);
    await expect(popup.locator("#site-results .group-title")).toHaveText(["news.test"]);

    const saved = popup.locator("#saved-sessions-results > li");
    await saved.getByRole("button", { name: msg("openTabs_other", 2) }).click();
    await expect(popup.locator("#saved-sessions-status")).toHaveText(
      `${msg("restoredOpened_other", 2)} ${msg("restoredGrouped")}`,
    );
    const restored = await browserApi.evaluate(() => chrome.tabGroups.query({ title: "news.test" }));
    expect(restored).toHaveLength(1);
    expect(restored[0].color).toBe("blue");
  });

  test("copies site groups into the bookmarks bar in Chromium, once", async ({ popup, browserApi }) => {
    await browserApi.openTabs([site("docs", "/a", "Docs A"), site("docs", "/b", "Docs B")]);
    await popup.locator("#site-panel summary").click();
    await popup.locator("#bookmark-sync-toggle").check();
    await expect(popup.locator("#bookmark-sync-status")).toHaveText(msg("bookmarkOnScanFirst"));
    await popup.getByRole("button", { name: msg("siteScan") }).click();
    await popup.getByRole("button", { name: msg("bookmarkCopyButton") }).click();
    await expect(popup.locator("#bookmark-sync-status")).toHaveText(
      msg("bookmarksDoneIn", msg("bookmarksCreated_other", 2), msg("bookmarkFolderTitle")),
    );

    const tree = await browserApi.evaluate(async () => {
      const [root] = await chrome.bookmarks.getTree();
      const bar = root.children.find((node) => node.id === "1" || node.folderType === "bookmarks-bar");
      const folder = bar.children.find((node) => node.title === "Tab Manager (Extension)");
      return folder.children.map((child) => ({
        title: child.title,
        bookmarks: child.children.map((bookmark) => bookmark.title).sort(),
      }));
    });
    expect(tree).toEqual([{ title: "docs.test", bookmarks: ["Docs A", "Docs B"] }]);

    await popup.getByRole("button", { name: msg("bookmarkCopyButton") }).click();
    await expect(popup.locator("#bookmark-sync-status")).toHaveText(msg("bookmarksUpToDate"));

    // The choice is remembered across popup openings.
    await popup.goto(popup.url());
    await expect(popup.locator("#bookmark-sync-toggle")).toBeChecked();
    await popup.locator("#site-panel summary").click();
    await popup.locator("#bookmark-sync-toggle").uncheck();
    await expect(popup.locator("#bookmark-sync-status")).toHaveText(msg("bookmarkOffKept"));
  });
});

test.describe("cleanup", () => {
  test("closes duplicate tabs but keeps the pinned copy and one of each page", async ({ popup, browserApi }) => {
    const page = site("dup", "/same", "Same page");
    await browserApi.openTabs([page, `${page}#section`, page, site("dup", "/other", "Other page")]);
    await browserApi.evaluate(async (url) => {
      const [first] = await chrome.tabs.query({ url });
      await chrome.tabs.update(first.id, { pinned: true });
    }, page);

    await popup.locator("#duplicate-panel summary").click();
    await popup.getByRole("button", { name: msg("dupScan") }).click();
    await expect(popup.locator("#duplicate-status")).toHaveText(msg("dupFound_other", 2));
    await popup.getByRole("button", { name: msg("dupCloseButton_other", 2) }).click();
    await expect(popup.locator("#duplicate-status")).toHaveText(msg("closedVerified_other", 2));

    const left = (await browserApi.webTabs()).map((tab) => [tab.url.replace(/\?.*/, ""), tab.pinned]);
    expect(left.sort()).toEqual([
      ["https://dup.test/other", false],
      ["https://dup.test/same", true],
    ]);
    await popup.getByRole("button", { name: msg("dupScan") }).click();
    await expect(popup.locator("#duplicate-status")).toHaveText(msg("dupNone"));
  });

  test("inactive tabs: explains bad input under the field and never touches recent tabs", async ({ popup, browserApi }) => {
    await browserApi.openTabs([site("recent", "/", "Recent page")]);
    await popup.locator("#inactive-panel summary").click();
    const days = popup.locator("#days-input");

    for (const bad of ["0", "3651", "1.5"]) {
      await days.fill(bad);
      await popup.getByRole("button", { name: msg("staleScan"), exact: true }).click();
      await expect(popup.locator("#days-error")).toHaveText(msg("daysInvalid", 3650));
      await expect(days).toHaveAttribute("aria-invalid", "true");
    }

    await days.fill("1");
    await expect(popup.locator("#days-error")).toBeHidden();
    await days.press("Enter");
    await expect(popup.locator("#inactive-status")).toHaveText(msg("staleNone_one"));
    await expect(popup.locator("#inactive-close-button")).toBeHidden();
    expect((await browserApi.webTabs()).map((tab) => tab.title)).toEqual(["Recent page"]);
  });
});
