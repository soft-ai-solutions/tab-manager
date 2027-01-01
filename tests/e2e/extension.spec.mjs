import { MESSAGES, expect, site, test } from "./fixtures.mjs";

// Panels are remembered between openings, so open one only when it is closed.
async function openPanel(popup, id) {
  const panel = popup.locator(`#${id}`);
  if ((await panel.getAttribute("open")) === null) {
    await panel.locator("summary").click();
  }
  await expect(panel).toHaveAttribute("open", "");
}

const msg = (key, ...values) =>
  MESSAGES[key].message.replace(/\$arg(\d)\$/g, (_, n) => String(values[n - 1]));

test.describe("popup", () => {
  test("renders every string in English with no leftover keys", async ({ popup }) => {
    await expect(popup.locator("#search-status")).toHaveText(msg("searchKeysHint"));
    await expect(popup.locator("#search-input")).toHaveAttribute("placeholder", msg("searchPlaceholder"));
    await expect(popup.locator("#search-input")).toBeFocused();
    await expect(popup.locator("html")).toHaveAttribute("lang", /^en/);
    for (const summary of ["savedPanel", "sitePanel", "dupPanel", "sleepPanel", "stalePanel"]) {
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

test.describe("opening", () => {
  test("a browser that has lost the words of the extension still shows sentences", async ({ popup, context }) => {
    // Chromium can keep an empty table of words after an installation (src/i18n.mjs).
    await context.addInitScript(() => {
      chrome.i18n.getMessage = () => "";
    });
    await popup.reload();
    await expect(popup.locator("#saved-sessions-status")).toHaveText(msg("savedEmpty"));
    const shown = await popup.evaluate(() =>
      [...document.querySelectorAll("[data-i18n]")].map((element) => [element.dataset.i18n, element.textContent]),
    );
    expect(shown.length).toBeGreaterThan(20);
    for (const [key, text] of shown) {
      expect(text, key).not.toBe("");
      expect(text, key).not.toBe(key);
    }
    expect(await popup.evaluate(() => document.body.innerText)).not.toMatch(/\$|\b[a-z]+[A-Z][a-zA-Z]+_(one|other)\b/);
  });

  test("the popup is shown before the rest of the extension is loaded", async ({ popup, context }) => {
    // The browser shows a popup at its load event: whatever is asked for earlier delays it.
    const session = await context.newCDPSession(popup);
    const order = [];
    session.on("Network.requestWillBeSent", ({ request }) => {
      if (!request.url.startsWith("data:")) {
        order.push(request.url.split("/").pop());
      }
    });
    session.on("Page.loadEventFired", () => order.push("(shown)"));
    await session.send("Network.enable");
    await session.send("Page.enable");
    await popup.reload();
    await expect(popup.locator("#saved-sessions-status")).toHaveText(msg("savedEmpty"));
    await expect.poll(() => order).toContain("core.mjs");

    const shown = order.indexOf("(shown)");
    expect([...new Set(order.slice(0, shown))].sort()).toEqual(
      ["boot.mjs", "i18n.mjs", "icon-48.png", "popup.css", "popup.html"],
    );
    expect(order.slice(shown + 1)).toEqual(expect.arrayContaining(["popup.mjs", "core.mjs"]));
    expect([...new Set(order.slice(shown + 1))].sort()).toEqual(["core.mjs", "popup.mjs"]);
  });

  test("opens in under a second with many tabs and saved items", async ({ popup, browserApi }) => {
    await popup.close();
    await browserApi.evaluate(async () => {
      const tabs = Array.from({ length: 20 }, (_, n) => ({ title: `Page ${n}`, url: `https://many.test/${n}` }));
      const records = Array.from({ length: 300 }, (_, n) => {
        const id = `many-${n}`;
        return [`savedSession:${id}`, { id, kind: "group", title: `Group ${n}`, color: "blue", createdAt: Date.now() - n * 60_000, tabs }];
      });
      await chrome.storage.local.set(Object.fromEntries(records));
      for (let n = 0; n < 60; n += 1) {
        await chrome.tabs.create({ url: "about:blank", active: false });
      }
    });
    const times = [];
    for (let round = 0; round < 3; round += 1) {
      times.push(
        await browserApi.evaluate(async () => {
          const clicked = Date.now();
          await chrome.action.openPopup();
          for (;;) {
            const [view] = chrome.extension.getViews({ type: "popup" });
            const [page] = view?.performance.getEntriesByType("navigation") ?? [];
            const isReady = view?.document.querySelectorAll("#saved-sessions-results > li").length === 300;
            if (page?.loadEventEnd && isReady) {
              const times = { shown: view.performance.timeOrigin + page.loadEventEnd - clicked, ready: Date.now() - clicked };
              view.close();
              return times;
            }
            await new Promise((resolve) => setTimeout(resolve, 5));
          }
        }),
      );
      await expect
        .poll(() => browserApi.evaluate(() => chrome.extension.getViews({ type: "popup" }).length))
        .toBe(0);
    }
    test.info().annotations.push({ type: "opening", description: JSON.stringify(times) });
    // The best of three: a busy test machine can delay one of them.
    expect(Math.min(...times.map((time) => time.shown))).toBeLessThan(1000);
    expect(Math.min(...times.map((time) => time.ready))).toBeLessThan(1000);
  });

  test("keeps what was typed and pressed before the popup was ready", async ({ popup, browserApi }) => {
    await browserApi.openTabs([site("early", "/", "Early bird")]);
    await popup.addInitScript(() => {
      // The first paint is done, the rest of the extension is not loaded yet.
      document.addEventListener("DOMContentLoaded", () => {
        document.querySelector("#search-input").value = "early bird";
        document.querySelector("#duplicate-scan-button").click();
      });
    });
    await popup.reload();
    await expect(popup.locator("#search-results .tab-title")).toHaveText(["Early bird"]);
    await expect(popup.locator("#duplicate-status")).toHaveText(msg("dupNone"));
  });
});

test.describe("sleeping tabs", () => {
  // The popup lives 31 minutes in the future, so tabs opened by the test count as unused.
  const later = () => {
    const now = Date.now;
    Date.now = () => now() + 31 * 60 * 1000;
  };

  test("puts unused websites to sleep, keeps pinned and used ones awake, and closes nothing", async ({ popup, browserApi }) => {
    const [first, second, pinned] = [site("sleepy", "/1", "First"), site("sleepy", "/2", "Second"), site("sleepy", "/3", "Pinned")];
    await browserApi.openTabs([first, second, pinned]);
    await browserApi.evaluate(async (url) => {
      const tab = (await chrome.tabs.query({})).find((entry) => entry.url === url);
      await chrome.tabs.update(tab.id, { pinned: true });
    }, pinned);

    await openPanel(popup, "sleep-panel");
    await expect(popup.locator("#sleep-status")).toHaveText(msg("sleepNone"));
    await expect(popup.locator("#sleep-button")).toHaveText(msg("sleepAgain"));
    // The section opens at the bottom of the popup: its end must be in the window, not below it.
    await expect(popup.locator("#sleep-status")).toBeInViewport({ ratio: 1 });

    await popup.addInitScript(later);
    await popup.reload();
    await expect(popup.locator("#sleep-button")).toHaveText(msg("sleepButton_other", 2));
    await popup.locator("#sleep-button").click();
    await expect(popup.locator("#sleep-status")).toHaveText(msg("sleepDone_other", 2));
    await expect(popup.locator("#sleep-status")).toHaveAttribute("data-tone", "success");
    await expect(popup.locator("#sleep-status")).toBeInViewport({ ratio: 1 });

    const asleep = Object.fromEntries((await browserApi.webTabs()).map((tab) => [tab.url, tab.discarded]));
    expect(asleep).toEqual({ [first]: true, [second]: true, [pinned]: false });

    await popup.reload();
    await expect(popup.locator("#sleep-status")).toHaveText(`${msg("sleepNone")} ${msg("sleepAsleep_other", 2)}`);
  });

  test("a sleeping tab is still found, and opening it loads it again", async ({ popup, browserApi }) => {
    const url = site("dozing", "/", "Dozing page");
    await browserApi.openTabs([url]);
    await popup.addInitScript(later);
    await popup.reload();
    await openPanel(popup, "sleep-panel");
    await popup.locator("#sleep-button").click();
    await expect(popup.locator("#sleep-status")).toHaveText(msg("sleepDone_one"));
    await popup.locator("#search-input").fill("dozing");
    await popup.locator("#search-input").press("Enter").catch((error) => {
      if (!/closed/i.test(String(error))) {
        throw error;
      }
    });
    await expect
      .poll(async () => {
        const tab = (await browserApi.tabs()).find((entry) => entry.url === url);
        return [tab?.active, tab?.discarded];
      })
      .toEqual([true, false]);
  });
});

test.describe("the note about screenshots", () => {
  const known = () => localStorage.setItem("openPanels", localStorage.getItem("openPanels") ?? '["capture-panel"]');

  test("people who are new here never see it", async ({ popup }) => {
    await expect(popup.locator("#moved-note")).toBeHidden();
    await popup.reload();
    await expect(popup.locator("#saved-sessions-status")).toHaveText(msg("savedEmpty"));
    await expect(popup.locator("#moved-note")).toBeHidden();
  });

  test("people who used an earlier version see it until they close it", async ({ popup }) => {
    await popup.evaluate(() => localStorage.clear());
    await popup.addInitScript(known);
    await popup.reload();
    const note = popup.locator("#moved-note");
    await expect(note).toBeVisible();
    await expect(note.locator("p")).toHaveText(msg("movedText"));
    await expect(popup.locator("#moved-link")).toHaveAttribute("href", "https://github.com/soft-ai-solutions/pagepic#install");
    const sizes = await note.locator("a, button").evaluateAll((items) => items.map((item) => item.getBoundingClientRect().height));
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(36);
    await popup.locator("#moved-close").click();
    await expect(note).toBeHidden();
    await popup.reload();
    await expect(popup.locator("#saved-sessions-status")).toHaveText(msg("savedEmpty"));
    await expect(note).toBeHidden();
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

  test("Enter works right after typing, before the result list is drawn", async ({ popup, browserApi }) => {
    const quick = site("quick", "/", "Quick switch target");
    await browserApi.openTabs([quick, site("other", "/", "Other page")]);
    // Both events in one step: no time for the delayed search to run in between.
    await popup
      .locator("#search-input")
      .evaluate((input) => {
        input.value = "quick switch";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      })
      .catch((error) => {
        if (!/closed/i.test(String(error))) {
          throw error;
        }
      });
    await expect
      .poll(async () => (await browserApi.tabs()).find((tab) => tab.url === quick)?.active)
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

test.describe("design", () => {
  test("the focus ring of a text field never covers its label", async ({ popup }) => {
    for (const scheme of ["light", "dark"]) {
      await popup.emulateMedia({ colorScheme: scheme });
      await popup.locator("#search-input").focus();
      const gap = await popup.evaluate(() => {
        const label = document.querySelector('label[for="search-input"]').getBoundingClientRect();
        const input = document.querySelector("#search-input");
        const box = input.getBoundingClientRect();
        const style = getComputedStyle(input);
        const ring = style.outlineStyle === "none" ? 0 : parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        const shadow = Math.max(0, ...[...style.boxShadow.matchAll(/(-?\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1])));
        return box.top - Math.max(ring, shadow) - label.bottom;
      });
      expect(gap, `${scheme}: space between label and focus ring`).toBeGreaterThanOrEqual(4);
    }
  });

  test("shows readable, single-line addresses and a tab and window count", async ({ popup, browserApi }) => {
    await browserApi.openTabs([site("wiki", "/wiki/%C4%B0stanbul", "Istanbul article")]);
    await popup.reload();
    await expect(popup.locator("#tab-summary")).toHaveText(/\d+ tabs · 1 window/);
    await popup.locator("#search-input").fill("istanbul");
    const url = popup.locator("#search-results .tab-url").first();
    await expect(url).toHaveText(/^wiki\.test\/wiki\/İstanbul\?title=Istanbul article$/);
    const lines = await url.evaluate((element) => element.scrollHeight / parseFloat(getComputedStyle(element).lineHeight));
    expect(Math.round(lines)).toBe(1);
  });
});

test.describe("closing a tab from search", () => {
  test("the close button and the Delete key close the tab and keep focus in the list", async ({ popup, browserApi }) => {
    await browserApi.openTabs([
      site("zeta", "/1", "Zeta one"),
      site("zeta", "/2", "Zeta two"),
      site("zeta", "/3", "Zeta three"),
    ]);
    await popup.locator("#search-input").fill("zeta");
    await expect(popup.locator("#search-results .tab-result")).toHaveCount(3);

    await popup.getByRole("button", { name: msg("closeTabLabel", "Zeta two") }).click();
    await expect(popup.locator("#search-results .tab-result")).toHaveCount(2);
    await expect(popup.locator("#search-status")).toHaveText(`${msg("tabClosed")} ${msg("searchMatches_other", 2)}`);
    expect((await browserApi.webTabs()).map((tab) => tab.title).sort()).toEqual(["Zeta one", "Zeta three"]);

    await popup.locator("#search-input").press("ArrowDown");
    await popup.keyboard.press("Delete");
    await expect(popup.locator("#search-results .tab-result")).toHaveCount(1);
    await expect(popup.locator("#search-results .tab-result").first()).toBeFocused();
    expect((await browserApi.webTabs())).toHaveLength(1);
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
    await openPanel(popup, "saved-sessions-panel");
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

  test("saves every web tab of the current window as one group", async ({ popup, browserApi }) => {
    await browserApi.openTabs([site("eta", "/1", "Eta one"), site("eta", "/2", "Eta two")]);
    await openPanel(popup, "saved-sessions-panel");
    await popup.getByRole("button", { name: msg("saveWindow") }).click();
    await expect(popup.locator("#saved-sessions-status")).toContainText(msg("savedGroupDone_other", 2));
    const saveButton = popup.locator("#save-window-button");
    await expect(saveButton).toHaveClass(/is-success/);
    await expect(saveButton).toHaveText(msg("feedbackSaved"));
    await expect(saveButton).toHaveText(msg("saveWindow"));
    const item = popup.locator("#saved-sessions-results > li");
    await expect(item.locator(".group-title")).toHaveText(/^Window, /);
    await expect(item.locator(".tab-detail")).toContainText(msg("tabCount_other", 2));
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
  test("reopens a whole group from the real popup, which closes when another tab is shown", async ({ popup, browserApi }) => {
    await popup.close();
    const urls = ["/1", "/2", "/3"].map((path) => site("again", path));
    // Fake sites are only served to pages the test opened, so the saved tabs fail to load; their order and group count.
    await browserApi.evaluate(async (list) => {
      await chrome.storage.local.set({
        "savedSession:real-popup": {
          id: "real-popup",
          kind: "group",
          title: "Again",
          color: "green",
          createdAt: Date.now(),
          tabs: list.map((url) => ({ title: url, url })),
        },
      });
      await chrome.action.openPopup();
    }, urls);
    const popupCount = () =>
      browserApi.evaluate(() => chrome.extension.getViews({ type: "popup" }).length);
    await expect
      .poll(() =>
        browserApi.evaluate(() => {
          const [view] = chrome.extension.getViews({ type: "popup" });
          const button = view?.document.querySelector("#saved-sessions-results .primary-button");
          button?.click();
          return Boolean(button);
        }),
      )
      .toBe(true);
    await expect.poll(popupCount).toBe(0);
    const reopened = await browserApi.evaluate(async () => {
      const [group] = await chrome.tabGroups.query({ title: "Again" });
      const tabs = group ? await chrome.tabs.query({ groupId: group.id }) : [];
      return { color: group?.color, active: tabs.map((tab) => tab.active) };
    });
    expect(reopened).toEqual({ color: "green", active: [true, false, false] });
  });

  test("creates named groups, lists them, saves one, ungroups it and restores it as a group", async ({ popup, browserApi }) => {
    await browserApi.openTabs([
      site("news", "/1", "News one"),
      site("news", "/2", "News two"),
      site("shop", "/a", "Shop A"),
      site("shop", "/b", "Shop B"),
      site("solo", "/", "Solo page"),
    ]);
    await openPanel(popup, "site-panel");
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

  test("adds new tabs to the site's existing group and leaves bookmarks alone while the option is off", async ({ popup, browserApi }) => {
    await browserApi.openTabs([site("news", "/1", "News one"), site("news", "/2", "News two")]);
    await openPanel(popup, "site-panel");
    await expect(popup.locator("#bookmark-sync-toggle")).not.toBeChecked();
    await popup.getByRole("button", { name: msg("siteScan") }).click();
    await popup.getByRole("button", { name: msg("siteCreateButton_one", 1) }).click();
    await expect(popup.locator("#site-status")).toHaveText(msg("siteCreated_one", 1));

    await browserApi.openTabs([site("news", "/3", "News three"), site("news", "/4", "News four")]);
    await popup.getByRole("button", { name: msg("siteScan") }).click();
    const candidate = popup.locator("#site-results > li");
    await expect(candidate.locator(".group-title")).toHaveText(["news.test"]);
    await expect(candidate).toContainText(msg("siteJoinsExisting"));
    await popup.getByRole("button", { name: msg("siteCreateButton_one", 1) }).click();
    await expect(popup.locator("#site-status")).toHaveText(msg("siteJoined_other", 2));

    const groups = await browserApi.evaluate(() => chrome.tabGroups.query({}));
    expect(groups.map((group) => group.title)).toEqual(["news.test"]);
    const webTabs = await browserApi.webTabs();
    expect(new Set(webTabs.map((tab) => tab.groupId))).toEqual(new Set([groups[0].id]));

    const barTitles = await browserApi.evaluate(async () => {
      const [root] = await chrome.bookmarks.getTree();
      const bar = root.children.find((node) => node.id === "1" || node.folderType === "bookmarks-bar");
      return (bar.children || []).map((node) => node.title);
    });
    expect(barTitles).not.toContain(msg("bookmarkFolderTitle"));
  });

  test("copies site groups into the bookmarks bar in Chromium, once", async ({ popup, browserApi }) => {
    await browserApi.openTabs([site("docs", "/a", "Docs A"), site("docs", "/b", "Docs B")]);
    await openPanel(popup, "site-panel");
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
    await openPanel(popup, "site-panel");
    await popup.locator("#bookmark-sync-toggle").uncheck();
    await expect(popup.locator("#bookmark-sync-status")).toHaveText(msg("bookmarkOffKept"));
  });
});

test.describe("remembered view", () => {
  test("open panels and the day threshold survive closing the popup", async ({ popup }) => {
    await openPanel(popup, "duplicate-panel");
    await openPanel(popup, "inactive-panel");
    await popup.locator("#days-input").fill("14");
    await popup.reload();
    await expect(popup.locator("#duplicate-panel")).toHaveAttribute("open", "");
    await expect(popup.locator("#inactive-panel")).toHaveAttribute("open", "");
    await expect(popup.locator("#site-panel")).not.toHaveAttribute("open", "");
    await expect(popup.locator("#days-input")).toHaveValue("14");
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

    await openPanel(popup, "duplicate-panel");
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
    await openPanel(popup, "inactive-panel");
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

  test("a list of a thousand tabs is complete, and only the rows near the window cost time", async ({ popup }) => {
    await popup.evaluate(() => {
      const lastAccessed = Date.now() - 90 * 24 * 60 * 60 * 1000;
      const tabs = Array.from({ length: 1000 }, (_, n) => ({
        id: 5000 + n, windowId: 1, index: n, title: `Old page ${n}`, url: `https://old.test/${n}`, active: false, pinned: false, audible: false, lastAccessed,
      }));
      chrome.tabs.query = async () => tabs;
    });
    await openPanel(popup, "inactive-panel");
    await popup.locator("#days-input").fill("30");
    await popup.getByRole("button", { name: msg("staleScan"), exact: true }).click();
    const rows = popup.locator("#inactive-results > li");
    await expect(rows).toHaveCount(1000);
    const lazy = () => rows.evaluateAll((list) => list.filter((row) => getComputedStyle(row).contentVisibility === "auto").length);
    expect(await lazy()).toBe(980);

    const last = rows.last().getByRole("button");
    await last.focus();
    await expect(last).toBeInViewport();
    expect(await lazy(), "the row with the focus shows its whole outline").toBe(979);
    await expect(rows.last().locator("strong")).toHaveText("Old page 999");
    await expect(rows.last()).toContainText("old.test/999");
    expect((await rows.last().boundingBox()).height).toBeGreaterThan(50);
  });
});
