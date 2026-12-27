// Real screenshots in real Chromium: what the user would see is read back pixel by pixel.
import fs from "node:fs";
import { MESSAGES, expect, test } from "./fixtures.mjs";

const msg = (key, ...values) =>
  MESSAGES[key].message.replace(/\$arg(\d)\$/g, (_, n) => String(values[n - 1]));

const page = (style, body, script = "") =>
  `<!doctype html><meta charset="utf-8"><title>Capture me</title>
  <style>*{box-sizing:border-box}html,body{margin:0}${style}</style>${body}<script>${script}</script>`;

// 100px bands: band n is rgb(n, 100, 200), so every row of the picture tells where it came from.
const BANDS = `for (let n = 0; n < Number(document.body.dataset.bands); n += 1) {
  const band = document.createElement("div");
  band.style.cssText = "height:100px;background:rgb(" + n + ",100,200)";
  (document.querySelector("#bands") || document.body).append(band);
}`;

async function openSite(context, html) {
  await context.route("https://capture.test/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html }),
  );
  const sitePage = await context.newPage();
  await sitePage.setViewportSize({ width: 800, height: 600 });
  // The real window must fit the emulated size, or a photograph can show the smaller real one.
  const session = await context.newCDPSession(sitePage);
  const { windowId, bounds } = await session.send("Browser.getWindowForTarget");
  await session.send("Browser.setWindowBounds", { windowId, bounds: { width: 800, height: 600 + 87 } });
  await session.detach();
  await expect.poll(() => sitePage.evaluate(() => [innerWidth, innerHeight].join())).toBe("800,600");
  test.info().annotations.push({ type: "window", description: JSON.stringify(bounds) });
  await sitePage.goto("https://capture.test/long");
  return sitePage;
}

// The popup is a normal page in these tests: press its buttons while the site stays in front.
async function press(popup, sitePage, id) {
  await sitePage.bringToFront();
  // A tab that was just brought forward is resized first; a user's tab has been in front for long.
  await expect
    .poll(async () => {
      const shot = await popup.evaluate(() => chrome.tabs.captureVisibleTab({ format: "png" }).catch(() => "")).catch(() => "");
      const header = Buffer.from(shot.split(",")[1] || "", "base64");
      return header.length > 24 && !sitePage.url().startsWith("chrome:") ? header.readUInt32BE(20) : 600;
    }, { intervals: [600] })
    .toBe(600);
  await popup.waitForTimeout(600);
  await popup.evaluate((name) => document.getElementById(name).click(), id);
}

const status = (popup) => popup.locator("#capture-status");

async function readPicture(popup, points) {
  return popup.evaluate(async (list) => {
    const image = document.querySelector("#capture-preview");
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    return {
      width: canvas.width,
      height: canvas.height,
      colors: list.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data].slice(0, 3).join(",")),
    };
  }, points);
}

// Bands whose colour spells their number in steps that survive JPEG: 216 different ones.
const NUMBERED = `for (let n = 0; n < Number(document.body.dataset.bands); n += 1) {
  const band = document.createElement("div");
  const digit = (value) => (Math.floor(value) % 6) * 50;
  band.style.cssText = "height:" + document.body.dataset.size + "px;background:rgb(" + [digit(n), digit(n / 6), digit(n / 36)] + ")";
  document.body.append(band);
}`;

async function savePdf(popup) {
  await popup.evaluate(() => {
    document.querySelector("#capture-panel").open = true;
  });
  const downloading = popup.waitForEvent("download");
  await popup.locator("#capture-pdf-button").click();
  const download = await downloading;
  return { name: download.suggestedFilename(), bytes: fs.readFileSync(await download.path()) };
}

// The page pictures inside the PDF, found through its cross-reference table.
function pdfPages(bytes) {
  const text = bytes.toString("latin1");
  const table = text.slice(Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)[1]));
  const offsets = [...table.matchAll(/^(\d{10}) 00000 n $/gm)].map(([, offset]) => Number(offset));
  const objects = offsets.map((offset) => text.slice(offset, text.indexOf("\nendobj\n", offset)));
  return objects
    .filter((object) => object.includes("/Subtype /Image"))
    .map((object) => {
      const [, width, height] = /\/Width (\d+) \/Height (\d+)/.exec(object);
      const length = Number(/\/Length (\d+)/.exec(object)[1]);
      const start = object.indexOf("stream\n") + 7;
      const jpeg = Buffer.from(object.slice(start, start + length), "latin1").toString("base64");
      return { width: Number(width), height: Number(height), jpeg };
    });
}

// Runs in the popup: the colour in the middle of every row, and how much its first and last rows vary.
const readPage = (popup, { jpeg }) =>
  popup.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/jpeg;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const middle = context.getImageData(canvas.width >> 1, 0, 1, canvas.height).data;
    const spread = (y) => {
      const row = context.getImageData(0, y, canvas.width, 1).data.filter((_, i) => i % 4 !== 3);
      return Math.max(...row) - Math.min(...row);
    };
    return {
      width: canvas.width,
      height: canvas.height,
      rows: Array.from({ length: canvas.height }, (_, y) => [...middle.slice(y * 4, y * 4 + 3)]),
      firstSpread: spread(0),
      lastSpread: spread(canvas.height - 1),
    };
  }, jpeg);

test.describe("screenshot", () => {
  test("captures a long page once, without repeated bars, and puts it back", async ({ popup, context }) => {
    const sitePage = await openSite(
      context,
      page(
        `header{position:fixed;top:0;left:0;right:0;height:50px;background:rgb(255,0,0)}
         footer{position:fixed;bottom:0;left:0;right:0;height:40px;background:rgb(0,255,0)}
         nav{position:sticky;top:0;height:30px;background:rgb(255,255,0)}
         html{scroll-behavior:smooth}`,
        `<body data-bands="25"><header style="opacity: 1;"></header><nav></nav><footer></footer>`,
        BANDS,
      ),
    );
    await sitePage.evaluate(() => scrollTo({ top: 700, behavior: "instant" }));
    const before = await sitePage.evaluate(() => document.documentElement.outerHTML);

    await press(popup, sitePage, "capture-full-button");
    await expect(status(popup)).toHaveText(msg("captureDone"), { timeout: 30_000 });

    const width = await sitePage.evaluate(() => document.documentElement.clientWidth);
    const rows = [];
    for (let y = 60; y < 2530 - 45; y += 10) {
      rows.push(y);
    }
    const picture = await readPicture(popup, [[5, 5], [5, 40], [5, 2525], ...rows.map((y) => [400, y])]);
    expect([picture.width, picture.height]).toEqual([width, 2530]);
    const [nav, header, bottom, ...body] = picture.colors;
    // The page itself paints the 30px sticky bar over the 50px fixed header.
    expect(nav, "sticky bar at the top").toBe("255,255,0");
    expect(header, "fixed header below it").toBe("255,0,0");
    expect(bottom, "fixed footer at the end").toBe("0,255,0");
    expect(body).toEqual(rows.map((y) => `${Math.floor((y - 30) / 100)},100,200`));

    expect(await sitePage.evaluate(() => scrollY)).toBe(700);
    expect(await sitePage.evaluate(() => document.documentElement.outerHTML)).toBe(before);
    await expect(popup.locator("#capture-details")).toHaveText(msg("captureDetails", width, 2530));
    await expect(popup.locator("#capture-progress")).toBeHidden();
    await expect(popup.locator("#capture-full-button")).toBeEnabled();
  });

  test("captures an app that scrolls inside a box, with its frame around it", async ({ popup, context }) => {
    const sitePage = await openSite(
      context,
      page(
        `body{height:100vh;overflow:hidden;background:rgb(250,250,250)}
         #top{height:60px;background:rgb(255,0,0)}
         #side{position:absolute;left:0;top:60px;bottom:50px;width:200px;background:rgb(0,0,255)}
         #bands{position:absolute;left:200px;right:0;top:60px;bottom:50px;overflow-y:auto;scroll-snap-type:y mandatory}
         #bands div{scroll-snap-align:start}
         #end{position:absolute;left:0;right:0;bottom:0;height:50px;background:rgb(0,255,0)}`,
        `<body data-bands="20"><div id="top"></div><div id="side"></div><div id="bands"></div><div id="end"></div>`,
        BANDS,
      ),
    );
    await press(popup, sitePage, "capture-full-button");
    await expect(status(popup)).toHaveText(msg("captureDone"), { timeout: 30_000 });
    // 60 above + 2000 of content + 50 below.
    const rows = Array.from({ length: 199 }, (_, index) => 65 + index * 10);
    const picture = await readPicture(popup, [[5, 5], [100, 300], [5, 2100], ...rows.map((y) => [400, y])]);
    expect([picture.width, picture.height]).toEqual([800, 2110]);
    const [top, side, end, ...content] = picture.colors;
    expect([top, side, end]).toEqual(["255,0,0", "0,0,255", "0,255,0"]);
    expect(content).toEqual(rows.map((y) => `${Math.floor((y - 60) / 100)},100,200`));
  });

  test("includes content that is only added while scrolling", async ({ popup, context }) => {
    const sitePage = await openSite(
      context,
      page(
        "",
        `<body data-bands="10">`,
        `${BANDS}
        let grown = false;
        addEventListener("scroll", () => {
          if (!grown && scrollY > 300) {
            grown = true;
            const last = document.createElement("div");
            last.style.cssText = "height:900px;background:rgb(1,2,3)";
            document.body.append(last);
          }
        });`,
      ),
    );
    await press(popup, sitePage, "capture-full-button");
    await expect(status(popup)).toHaveText(msg("captureDone"), { timeout: 30_000 });
    const picture = await readPicture(popup, [[10, 995], [10, 1005], [10, 1895]]);
    expect(picture.height).toBe(1900);
    expect(picture.colors).toEqual(["9,100,200", "1,2,3", "1,2,3"]);
  });

  test("captures the visible area, saves it as PNG and copies it", async ({ popup, context }) => {
    const sitePage = await openSite(context, page("", `<body data-bands="20">`, BANDS));
    await sitePage.evaluate(() => scrollTo(0, 500));
    await press(popup, sitePage, "capture-visible-button");
    await expect(status(popup)).toHaveText(msg("captureDone"));
    const picture = await readPicture(popup, [[10, 10], [10, 590]]);
    expect([picture.width, picture.height]).toEqual([800, 600]);
    expect(picture.colors).toEqual(["5,100,200", "10,100,200"]);

    await popup.bringToFront();
    if ((await popup.locator("#capture-panel").getAttribute("open")) === null) {
      await popup.locator("#capture-panel summary").click();
    }
    await expect(popup.locator("#capture-result")).toBeVisible();
    const downloading = popup.waitForEvent("download");
    await popup.locator("#capture-save-button").click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/^screenshot-capture\.test-\d{4}-\d{2}-\d{2}-\d{6}\.png$/);
    const file = fs.readFileSync(await download.path());
    expect(file.toString("latin1", 1, 4)).toBe("PNG");
    expect([file.readUInt32BE(16), file.readUInt32BE(20)]).toEqual([800, 600]);
    await expect(status(popup)).toHaveText(msg("captureSaved", download.suggestedFilename()));

    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const copyButton = popup.locator("#capture-copy-button");
    const green = await popup.evaluate(() => {
      const probe = document.createElement("i");
      probe.style.color = "var(--success)";
      document.body.append(probe);
      const { color } = getComputedStyle(probe);
      probe.remove();
      return color;
    });
    await copyButton.click();
    await expect(status(popup)).toHaveText(msg("captureCopied"));
    await expect(copyButton).toHaveText(msg("feedbackCopied"));
    await expect(copyButton.locator(".icon-check")).toBeVisible();
    await expect(copyButton).toHaveCSS("background-color", green);
    const types = await popup.evaluate(async () => (await navigator.clipboard.read())[0].types);
    expect(types).toContain("image/png");
    await expect(copyButton).toHaveText(msg("captureCopy"));
    await expect(copyButton).not.toHaveClass(/is-success/);

    await popup.evaluate(() => {
      navigator.clipboard.write = () => Promise.reject(new Error("blocked"));
    });
    await copyButton.click();
    await expect(copyButton).toHaveText(msg("feedbackCopyFailed"));
    await expect(copyButton).toHaveClass(/is-error/);
    await expect(status(popup)).toHaveText(msg("captureCopyFailed"));
  });

  test("saves a very long page as a sharp PDF without losing or repeating a row", async ({ popup, context }) => {
    test.setTimeout(240_000);
    const sitePage = await openSite(context, page("", `<body data-bands="215" data-size="200">`, NUMBERED));
    await press(popup, sitePage, "capture-full-button");
    const isReady = new RegExp(`^(${[msg("captureReduced"), msg("captureDone")].join("|")})$`);
    await expect(status(popup)).toHaveText(isReady, { timeout: 150_000 });

    await popup.bringToFront();
    const started = Date.now();
    const { name, bytes } = await savePdf(popup);
    const seconds = (Date.now() - started) / 1000;
    expect(name).toMatch(/^screenshot-capture\.test-\d{4}-\d{2}-\d{2}-\d{6}\.pdf$/);
    await expect(status(popup)).toHaveText(msg("captureSaved", name));
    test.info().annotations.push({ type: "pdf", description: `${seconds.toFixed(1)} s, ${bytes.length} bytes` });

    const pages = pdfPages(bytes);
    const seen = [];
    let height = 0;
    for (const sheet of pages) {
      const read = await readPage(popup, sheet);
      expect([read.width, read.height]).toEqual([sheet.width, sheet.height]);
      height += read.height;
      for (const [r, g, b] of read.rows) {
        const [low, middle, high] = [r, g, b].map((value) => Math.round(value / 50));
        const band = low + 6 * middle + 36 * high;
        if (band === seen.at(-1)?.band) {
          seen.at(-1).rows += 1;
        } else {
          seen.push({ band, rows: 1 });
        }
      }
    }
    expect(pages.length).toBeGreaterThan(20);
    expect(height).toBe(215 * 200);
    expect(seen.filter(({ rows }) => rows > 4).map(({ band }) => band)).toEqual([...Array(215).keys()]);
    expect(seen.filter(({ rows }) => rows > 4 && Math.abs(rows - 200) > 4)).toEqual([]);

    // The second time it is ready at once and is the same file.
    const again = await savePdf(popup);
    expect(again.name).toBe(name);
    expect(again.bytes.equals(bytes)).toBe(true);
  });

  test("cuts PDF pages between lines of text", async ({ popup, context }) => {
    const text = Array.from({ length: 90 }, (_, n) => `<p>${n}. ${"Pijamalı hasta yağız şoföre çabucak güvendi. ".repeat(5)}</p>`).join("");
    const sitePage = await openSite(context, page("body{font:17px/1.4 Georgia,serif;color:#111;padding:20px}", `<body>${text}`));
    await press(popup, sitePage, "capture-full-button");
    await expect(status(popup)).toHaveText(msg("captureDone"), { timeout: 45_000 });
    await popup.bringToFront();
    const pages = pdfPages((await savePdf(popup)).bytes);
    expect(pages.length).toBeGreaterThan(3);
    for (const [index, sheet] of pages.entries()) {
      const { firstSpread, lastSpread } = await readPage(popup, sheet);
      expect(firstSpread, `top of page ${index + 1}`).toBeLessThan(24);
      expect(lastSpread, `bottom of page ${index + 1}`).toBeLessThan(24);
    }
  });

  test("saves the visible area as a one-page PDF", async ({ popup, context }) => {
    const sitePage = await openSite(context, page("", `<body data-bands="20" data-size="100">`, NUMBERED));
    await press(popup, sitePage, "capture-visible-button");
    await expect(status(popup)).toHaveText(msg("captureDone"));
    await popup.bringToFront();
    const pages = pdfPages((await savePdf(popup)).bytes);
    expect(pages.length).toBe(1);
    const preview = await popup.locator("#capture-preview").evaluate((image) => [image.naturalWidth, image.naturalHeight]);
    expect([pages[0].width, pages[0].height]).toEqual(preview);
  });

  test("cancel stops the capture and puts the page back", async ({ popup, context }) => {
    const sitePage = await openSite(context, page("", `<body data-bands="200">`, BANDS));
    await press(popup, sitePage, "capture-full-button");
    await expect.poll(() => sitePage.evaluate(() => scrollY), { timeout: 20_000 }).toBeGreaterThan(500);
    await popup.evaluate(() => document.getElementById("capture-cancel-button").click());
    await expect(status(popup)).toHaveText(msg("captureCancelled"));
    await expect(popup.locator("#capture-result")).toBeHidden();
    expect(await sitePage.evaluate(() => scrollY)).toBe(0);
  });

  test("the page puts itself back when the popup is closed halfway", async ({ popup, context }) => {
    const sitePage = await openSite(
      context,
      page(
        "header{position:fixed;top:0;height:50px;width:100%;background:red}",
        `<body data-bands="200"><header></header>`,
        BANDS,
      ),
    );
    await press(popup, sitePage, "capture-full-button");
    await expect.poll(() => sitePage.evaluate(() => scrollY), { timeout: 20_000 }).toBeGreaterThan(500);
    await popup.goto("about:blank");
    await expect.poll(() => sitePage.evaluate(() => scrollY), { timeout: 15_000 }).toBe(0);
    expect(await sitePage.evaluate(() => document.querySelector("header").getAttribute("style"))).toBe(null);
  });

  test("switching to another tab stops the capture instead of photographing that tab", async ({ popup, context }) => {
    const sitePage = await openSite(context, page("", `<body data-bands="200">`, BANDS));
    await press(popup, sitePage, "capture-full-button");
    await expect.poll(() => sitePage.evaluate(() => scrollY), { timeout: 20_000 }).toBeGreaterThan(500);
    await popup.bringToFront();
    await expect(status(popup)).toHaveText(msg("captureChanged"), { timeout: 15_000 });
    await expect(popup.locator("#capture-result")).toBeHidden();
  });

  test("explains a page the browser protects", async ({ popup, context }) => {
    const protectedPage = await context.newPage();
    await protectedPage.goto("chrome://version/");
    await press(popup, protectedPage, "capture-full-button");
    await expect(status(popup)).toHaveText(msg("captureRestricted"));
    await expect(popup.locator("#capture-full-button")).toBeEnabled();
  });
});
