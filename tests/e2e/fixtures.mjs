import { test as base, expect, chromium } from "@playwright/test";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const EXTENSION_DIR = path.join(ROOT, "dist/e2e-chromium");
export const MESSAGES = JSON.parse(
  fs.readFileSync(path.join(ROOT, "src/_locales/en/messages.json"), "utf8"),
);

// Chromium derives the extension ID from the manifest "key": sha256 -> first 32 hex digits -> a..p.
export function extensionIdFromKey(key) {
  const hash = crypto
    .createHash("sha256")
    .update(Buffer.from(key, "base64"))
    .digest("hex")
    .slice(0, 32);
  return [...hash].map((digit) => String.fromCharCode(97 + parseInt(digit, 16))).join("");
}

// Fake websites: https://<name>.test/<path>?title=<title> is served locally, never from the network.
export function site(host, pathname = "/", title = `${host} ${pathname}`) {
  return `https://${host}.test${pathname}${pathname.includes("?") ? "&" : "?"}title=${encodeURIComponent(title)}`;
}

export const test = base.extend({
  context: async ({}, use) => {
    if (!fs.existsSync(path.join(EXTENSION_DIR, "manifest.json"))) {
      throw new Error("Run `node scripts/build.mjs --e2e` first (npm run test:e2e does it).");
    }
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      headless: true,
      locale: "en-US",
      args: [
        `--disable-extensions-except=${EXTENSION_DIR}`,
        `--load-extension=${EXTENSION_DIR}`,
        "--lang=en-US",
        // Fake *.test sites must never reach a real DNS server or network.
        "--host-resolver-rules=MAP *.test ~NOTFOUND",
      ],
    });
    await context.route(/^https:\/\/[a-z0-9-]+\.test\//, (route) => {
      const url = new URL(route.request().url());
      const title = url.searchParams.get("title") || url.hostname;
      route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><meta charset="utf-8"><title>${title.replace(/[<&]/g, "")}</title><p>${url.href}</p>`,
      });
    });
    await use(context);
    await context.close();
  },

  extensionId: async ({}, use) => {
    const manifest = JSON.parse(fs.readFileSync(path.join(EXTENSION_DIR, "manifest.json"), "utf8"));
    await use(extensionIdFromKey(manifest.key));
  },

  // An extension page used only to drive and inspect the browser through the real APIs.
  browserApi: async ({ context, extensionId }, use) => {
    const sitePages = [];
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    const api = {
      page,
      evaluate: (fn, arg) => page.evaluate(fn, arg),
      // Opened as Playwright pages so the fake-site route serves them before the first request.
      async openTabs(urls) {
        for (const url of urls) {
          const sitePage = await context.newPage();
          sitePages.push(sitePage);
          await sitePage.goto(url);
        }
        await page.bringToFront();
        await expect
          .poll(
            () =>
              page.evaluate(async (list) => {
                const tabs = await chrome.tabs.query({});
                return list.every((url) =>
                  tabs.some((tab) => tab.url === url && tab.status === "complete" && tab.title && tab.title !== url),
                );
              }, urls),
            { message: "tabs finished loading" },
          )
          .toBe(true);
      },
      tabs: () => page.evaluate(() => chrome.tabs.query({})),
      webTabs: () =>
        page.evaluate(async () =>
          (await chrome.tabs.query({})).filter((tab) => tab.url.startsWith("https://")),
        ),
    };
    await use(api);
  },

  popup: async ({ context, extensionId, browserApi }, use) => {
    void browserApi;
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") {
        errors.push(message.text());
      }
    });
    await page.setViewportSize({ width: 360, height: 600 });
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(page.locator("h1")).toHaveText(MESSAGES.extName.message);
    page.reload = async () => {
      await page.goto(`chrome-extension://${extensionId}/popup.html`);
    };
    await use(page);
    expect(errors, "popup console errors").toEqual([]);
  },
});

export { expect };
