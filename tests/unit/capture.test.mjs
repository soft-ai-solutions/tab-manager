import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as pageCode from "../../src/capture-page.mjs";
import {
  CAPTURE_INTERVAL_MS,
  CaptureError,
  MAX_IMAGE_AREA,
  MAX_IMAGE_SIDE,
  MAX_PAGE_HEIGHT,
  TILE_OVERLAP,
  canvasToBlob,
  captureFileName,
  captureFullPage,
  captureVisibleArea,
  composeImage,
  dataUrlToBlob,
  describePicture,
  describeScreen,
  findCaptureTab,
  planImage,
  planPieces,
  pngSize,
  showsWholeScreen,
} from "../../src/capture.mjs";

const TAB = { id: 7, windowId: 3, url: "https://example.test/", active: true };

// A browser window with one scrolling page, and a clock that only sleep() moves.
function fakeBrowser({ contentHeight = 2500, viewHeight = 800, area, boxed = false, screenHeight = viewHeight, onShow } = {}) {
  const state = {
    top: 0,
    contentHeight,
    viewHeight,
    prepared: false,
    loadedAt: 1,
    restored: 0,
    front: TAB,
    clock: 1000,
    shots: [],
    shows: [],
    captureErrors: [],
  };
  const measure = () => ({ top: state.top, contentHeight: state.contentHeight, viewHeight });
  const inPage = new Map([
    [
      pageCode.pagePrepare,
      () => {
        state.prepared = true;
        return {
          ...measure(),
          area: area || { left: 0, top: 0, width: 1000, height: viewHeight },
          boxed,
          loadedAt: state.loadedAt,
          screenWidth: 1000,
          screenHeight,
          outputWidth: 1000,
          background: "#fff",
        };
      },
    ],
    [
      pageCode.pageShow,
      (top, isFirst, isLast) => {
        if (!state.prepared) {
          return null;
        }
        state.top = Math.max(0, Math.min(top, state.contentHeight - viewHeight));
        state.shows.push({ top: state.top, isFirst, isLast });
        onShow?.(state);
        return measure();
      },
    ],
    [
      pageCode.pageRestore,
      () => {
        const isSamePage = state.prepared;
        state.prepared = false;
        state.restored += 1;
        return isSamePage;
      },
    ],
  ]);
  return {
    state,
    sleep: async (ms) => {
      state.clock += ms;
    },
    now: () => state.clock,
    tab: TAB,
    tabs: {
      query: async () => [state.front],
      captureVisibleTab: async (windowId, options) => {
        assert.equal(windowId, TAB.windowId);
        assert.deepEqual(options, { format: "png" });
        const error = state.captureErrors.shift();
        if (error) {
          throw new Error(error);
        }
        state.shots.push({ at: state.clock, top: state.top });
        return `shot@${state.top}`;
      },
    },
    scripting: {
      executeScript: async ({ target, func, args = [] }) => {
        assert.deepEqual(target, { tabId: TAB.id });
        return [{ result: await inPage.get(func)(...args) }];
      },
    },
  };
}

const rejectsWith = (promise, code) =>
  assert.rejects(promise, (error) => error instanceof CaptureError && error.code === code);

describe("captureFullPage", () => {
  it("photographs every part of the page once, slowly enough, and puts it back", async () => {
    const browser = fakeBrowser();
    const progress = [];
    const result = await captureFullPage({ ...browser, onProgress: (value) => progress.push(value) });

    assert.deepEqual(result.tops, [0, 798, 1596, 1700]);
    assert.deepEqual(result.shots, ["shot@0", "shot@798", "shot@1596", "shot@1700"]);
    assert.equal(result.truncated, false);
    assert.deepEqual(
      browser.state.shows.map(({ isFirst, isLast }) => [isFirst, isLast]),
      [[true, false], [false, false], [false, false], [false, true]],
    );
    const times = browser.state.shots.map(({ at }) => at);
    times.slice(1).forEach((at, index) => assert.ok(at - times[index] >= CAPTURE_INTERVAL_MS));
    assert.equal(browser.state.restored, 1);
    assert.equal(progress.at(-1), 1);
    assert.deepEqual([...progress].sort((a, b) => a - b), progress);
    for (let index = 1; index < result.tops.length; index += 1) {
      assert.ok(result.tops[index] - result.tops[index - 1] <= 800 - TILE_OVERLAP, "no gap between pictures");
    }
  });

  describe("when the window changes its size", () => {
    // A picture is its PNG header here: signature, IHDR, width, height.
    const png = (width, height) => {
      const bytes = Buffer.alloc(33);
      Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(bytes);
      bytes.writeUInt32BE(width, 16);
      bytes.writeUInt32BE(height, 20);
      return `data:image/png;base64,${bytes.toString("base64")}`;
    };
    const withSizes = (sizes) => {
      const browser = fakeBrowser({ contentHeight: 1500 });
      const { captureVisibleTab } = browser.tabs;
      browser.tabs.captureVisibleTab = async (...args) => {
        await captureVisibleTab(...args);
        const [width, height] = sizes.length > 1 ? sizes.shift() : sizes[0];
        return png(width, height);
      };
      return browser;
    };

    it("reads the size of a picture and compares it with the screen", () => {
      assert.deepEqual(pngSize(png(2000, 1600)), { width: 2000, height: 1600 });
      assert.equal(pngSize("shot"), null);
      assert.equal(pngSize(""), null);
      const screen = { screenWidth: 1163, screenHeight: 739 };
      assert.ok(showsWholeScreen({ width: 1280, height: 813 }, screen), "rounding at 110% zoom");
      assert.ok(!showsWholeScreen({ width: 1280, height: 780 }, screen));
      assert.ok(showsWholeScreen(null, screen));
    });

    it("waits for a bar that slides in and out", async () => {
      const browser = withSizes([[2000, 1600], [2000, 1500], [2000, 1600]]);
      const { shots } = await captureFullPage(browser);
      assert.ok(shots.every((shot) => pngSize(shot).height === 1600));
      assert.equal(browser.state.restored, 1);
    });

    it("measures the page again and starts over", async () => {
      const browser = withSizes([[2000, 1600], ...Array(8).fill([2000, 1500]), [2000, 1600]]);
      const { shots, tops } = await captureFullPage(browser);
      assert.equal(shots.length, tops.length);
      assert.ok(shots.every((shot) => pngSize(shot).height === 1600));
      assert.equal(browser.state.restored, 2);
    });

    it("says so instead of saving a picture with a blank strip", async () => {
      const browser = withSizes([[2000, 1500]]);
      await rejectsWith(captureFullPage(browser), "changed");
      assert.equal(browser.state.restored, 2);
    });
  });

  it("takes one picture of a page that does not scroll", async () => {
    const browser = fakeBrowser({ contentHeight: 800 });
    const result = await captureFullPage(browser);
    assert.deepEqual(result.tops, [0]);
    assert.deepEqual(browser.state.shows, [{ top: 0, isFirst: true, isLast: true }]);
  });

  it("follows a page that grows while its pictures load", async () => {
    const browser = fakeBrowser({
      contentHeight: 1600,
      onShow: (state) => {
        if (state.top >= 800) {
          state.contentHeight = 3000;
        }
      },
    });
    const result = await captureFullPage(browser);
    assert.equal(result.tops.at(-1), 2200);
    assert.equal(result.truncated, false);
    assert.equal(browser.state.shows.at(-1).isLast, true);
    assert.equal(new Set(result.tops).size, result.tops.length);
  });

  it("stops an endless page at the limit and says so", async () => {
    const browser = fakeBrowser({
      onShow: (state) => {
        state.contentHeight = state.top + 5000;
      },
    });
    const result = await captureFullPage(browser);
    assert.equal(result.tops.at(-1) + 800, MAX_PAGE_HEIGHT);
    assert.equal(result.truncated, true);
    assert.equal(browser.state.restored, 1);
  });

  it("ends when the page refuses to scroll further than it said", async () => {
    const browser = fakeBrowser({
      onShow: (state) => {
        state.top = Math.min(state.top, 500);
      },
    });
    const result = await captureFullPage(browser);
    assert.deepEqual(result.tops, [0, 500]);
    assert.equal(result.truncated, true);
  });

  it("stops at once when cancelled, and still puts the page back", async () => {
    const browser = fakeBrowser();
    const abort = new AbortController();
    await rejectsWith(
      captureFullPage({ ...browser, signal: abort.signal, onProgress: () => abort.abort() }),
      "cancelled",
    );
    assert.equal(browser.state.shots.length, 1);
    assert.equal(browser.state.restored, 1);

    const untouched = fakeBrowser();
    await rejectsWith(captureFullPage({ ...untouched, signal: AbortSignal.abort() }), "cancelled");
    assert.equal(untouched.state.prepared, false);
  });

  it("never keeps a picture of another tab", async () => {
    const browser = fakeBrowser();
    const capture = browser.tabs.captureVisibleTab;
    browser.tabs.captureVisibleTab = async (...args) => {
      const shot = await capture(...args);
      browser.state.front = { ...TAB, id: 99 };
      return shot;
    };
    await rejectsWith(captureFullPage(browser), "changed");
    assert.equal(browser.state.restored, 1);
  });

  it("goes on where it was when the computer stalled and the page put itself back", async () => {
    let stalls = 1;
    const browser = fakeBrowser({
      onShow: (state) => {
        if (state.top > 700 && stalls > 0) {
          stalls -= 1;
          state.prepared = false;
        }
      },
    });
    const { tops, shots } = await captureFullPage(browser);
    assert.deepEqual(tops, [0, 798, 1596, 1700]);
    assert.deepEqual(shots, ["shot@0", "shot@798", "shot@1596", "shot@1700"]);
    assert.equal(browser.state.shots.filter(({ top }) => top === 0).length, 1, "the first part is not taken again");
    assert.equal(browser.state.shots.filter(({ top }) => top === 798).length, 2, "a picture that may show the page put back is");
  });

  it("goes on after a stall during the very first and the very last picture", async () => {
    for (const at of [0, 1700]) {
      let stalls = 1;
      const browser = fakeBrowser();
      const { captureVisibleTab } = browser.tabs;
      browser.tabs.captureVisibleTab = async (...args) => {
        const shot = await captureVisibleTab(...args);
        if (browser.state.top === at && stalls > 0) {
          stalls -= 1;
          browser.state.prepared = false;
          return "put back";
        }
        return shot;
      };
      const { tops, shots } = await captureFullPage(browser);
      assert.deepEqual(tops, [0, 798, 1596, 1700]);
      assert.ok(!shots.includes("put back"), `stall at ${at}`);
    }
  });

  it("goes on when the page puts itself back while a sliding bar is awaited", async () => {
    const header = (height) => {
      const bytes = Buffer.alloc(33);
      Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(bytes);
      bytes.writeUInt32BE(1000, 16);
      bytes.writeUInt32BE(height, 20);
      return `data:image/png;base64,${bytes.toString("base64")}`;
    };
    const browser = fakeBrowser({ contentHeight: 800 });
    const answers = [() => { browser.state.prepared = false; return header(700); }, () => header(800)];
    browser.tabs.captureVisibleTab = async () => answers.length > 1 ? answers.shift()() : answers[0]();
    const { shots } = await captureFullPage(browser);
    assert.deepEqual(shots, [header(800)]);
  });

  it("keeps what it has when a page never stops growing", async () => {
    const browser = fakeBrowser({ contentHeight: 1000, viewHeight: 20, onShow: (state) => { state.contentHeight += 100; } });
    const { shots, truncated } = await captureFullPage(browser);
    assert.ok(shots.length > 100 && truncated);
    assert.equal(browser.state.prepared, false);
  });

  it("gives up when the page never stays ready", async () => {
    const browser = fakeBrowser({ onShow: (state) => { state.prepared = false; } });
    await rejectsWith(captureFullPage(browser), "changed");
    assert.ok(browser.state.shots.length < 20);
  });

  it("does not start over on a page that was loaded anew", async () => {
    const browser = fakeBrowser({
      onShow: (state) => {
        if (state.top > 700) {
          state.prepared = false;
          state.loadedAt = 2;
        }
      },
    });
    await rejectsWith(captureFullPage(browser), "changed");
    assert.equal(browser.state.prepared, false);
    assert.equal(browser.state.shots.filter(({ top }) => top === 0).length, 1);
  });

  it("notices a page that was reloaded, even after its last picture", async () => {
    const middle = fakeBrowser({
      onShow: (state) => {
        state.prepared = state.top < 700;
      },
    });
    await rejectsWith(captureFullPage(middle), "changed");

    const end = fakeBrowser({
      contentHeight: 800,
      onShow: (state) => {
        state.prepared = false;
      },
    });
    await rejectsWith(captureFullPage(end), "changed");
  });

  it("reports pages the browser protects, script errors and empty screens", async () => {
    const protectedPage = fakeBrowser();
    protectedPage.scripting.executeScript = async () => {
      throw new Error("Cannot access a chrome:// URL");
    };
    await rejectsWith(captureFullPage(protectedPage), "restricted");

    // Firefox reports an error inside the page as a value.
    const failing = fakeBrowser();
    failing.scripting.executeScript = async () => [{ error: new Error("page") }];
    await rejectsWith(captureFullPage(failing), "restricted");

    const empty = fakeBrowser({ area: { left: 0, top: 0, width: 0, height: 0 } });
    await rejectsWith(captureFullPage(empty), "failed");
    assert.equal(empty.state.restored, 1);

    const gone = fakeBrowser();
    const execute = gone.scripting.executeScript;
    gone.scripting.executeScript = async (injection) => {
      if (injection.func === pageCode.pagePrepare) {
        return execute(injection);
      }
      throw new Error("No tab with id: 7");
    };
    await rejectsWith(captureFullPage(gone), "changed");
  });
});

describe("the camera", () => {
  it("waits and retries when the browser says it is too fast", async () => {
    const browser = fakeBrowser();
    browser.state.captureErrors = ["This request exceeds the MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND quota."];
    assert.equal(await captureVisibleArea(browser), "shot@0");
    assert.ok(browser.state.clock >= 1000 + CAPTURE_INTERVAL_MS);
  });

  it("gives up after a few tries, on a refusal and on an empty picture", async () => {
    const busy = fakeBrowser();
    busy.state.captureErrors = Array(10).fill("MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND");
    await rejectsWith(captureVisibleArea(busy), "failed");
    assert.equal(busy.state.captureErrors.length, 6);

    const refused = fakeBrowser();
    refused.state.captureErrors = ["Either the '<all_urls>' or 'activeTab' permission is required."];
    await rejectsWith(captureVisibleArea(refused), "restricted");

    const blank = fakeBrowser();
    blank.tabs.captureVisibleTab = async () => undefined;
    await rejectsWith(captureVisibleArea(blank), "failed");
  });

  it("finds the tab in front, or says there is none", async () => {
    const queries = [];
    const tabs = {
      query: async (query) => {
        queries.push(query);
        return [TAB];
      },
    };
    assert.equal(await findCaptureTab(tabs), TAB);
    assert.deepEqual(queries, [{ active: true, currentWindow: true }]);
    await rejectsWith(findCaptureTab({ query: async () => [] }), "failed");
  });
});

describe("the finished picture", () => {
  it("keeps full sharpness when it can and shrinks to what a canvas can hold", () => {
    assert.deepEqual(planImage({ width: 1000, height: 2000, pixelRatio: 2 }), { scale: 2, width: 2000, height: 4000 });
    for (const [width, height] of [[1440, MAX_PAGE_HEIGHT], [3840, MAX_PAGE_HEIGHT], [300, MAX_PAGE_HEIGHT]]) {
      const plan = planImage({ width, height, pixelRatio: 2 });
      assert.ok(plan.scale < 2);
      assert.ok(plan.width <= MAX_IMAGE_SIDE && plan.height <= MAX_IMAGE_SIDE);
      assert.ok(plan.width * plan.height <= MAX_IMAGE_AREA);
    }
    // An ordinary laptop window keeps one picture pixel per page pixel up to 30,000 pixels; the PDF has no such limit.
    assert.ok(planImage({ width: 1440, height: 30_000, pixelRatio: 2 }).scale >= 1);
  });

  it("places the pictures of a plain page under each other", () => {
    const page = { area: { left: 0, top: 0, width: 985, height: 800 }, boxed: false, outputWidth: 985, screenHeight: 800 };
    assert.deepEqual(planPieces(page, [0, 798, 1000]).map(({ tile, toY }) => [tile, toY]), [[0, 0], [1, 798], [2, 1000]]);
  });

  it("shows what surrounds a scrolling box once: the top first, the bottom at the end", () => {
    const page = { area: { left: 200, top: 60, width: 800, height: 700 }, boxed: true, outputWidth: 1000, screenHeight: 800 };
    assert.deepEqual(planPieces(page, [0, 698]), [
      { tile: 0, from: { x: 0, y: 0, width: 1000, height: 760 }, toY: 0 },
      { tile: 1, from: { x: 200, y: 60, width: 800, height: 700 }, toY: 758 },
      { tile: 1, from: { x: 0, y: 760, width: 1000, height: 40 }, toY: 1458 },
    ]);
  });

  function fakeCanvas() {
    const calls = [];
    return {
      calls,
      make: (width, height) => ({
        width,
        height,
        getContext: () => ({
          fillRect: (...args) => calls.push(["fill", ...args]),
          drawImage: (...args) => calls.push(["draw", ...args]),
        }),
      }),
    };
  }

  it("joins high-density pictures without a gap", async () => {
    const page = {
      area: { left: 0, top: 0, width: 1000, height: 800 },
      boxed: false,
      outputWidth: 1000,
      screenWidth: 1000,
      screenHeight: 800,
      background: "#fff",
    };
    const loads = [];
    const { calls, make } = fakeCanvas();
    const { canvas, reduced } = await composeImage(
      describePicture({ page, tops: [0, 798, 1000.4], shots: ["a", "b", "c"] }),
      {
        load: async (shot) => {
          loads.push(shot);
          return { width: 1500, height: 1200, shot };
        },
        canvas: make,
      },
    );
    assert.deepEqual([canvas.width, canvas.height], [1500, 2700]);
    assert.equal(reduced, false);
    assert.deepEqual(loads, ["a", "b", "c"]);
    const draws = calls.filter(([kind]) => kind === "draw");
    let bottom = 0;
    for (const [, , , , , , left, top, width, height] of draws) {
      assert.deepEqual([left, width], [0, 1500]);
      assert.ok(top <= bottom, "gap");
      bottom = top + height;
    }
    assert.ok(bottom >= canvas.height);
  });

  it("counts from where the page really started", async () => {
    const page = {
      area: { left: 0, top: 50, width: 1000, height: 700 },
      boxed: true,
      outputWidth: 1000,
      screenWidth: 1000,
      screenHeight: 800,
      background: "#fff",
    };
    const { make } = fakeCanvas();
    const { canvas } = await composeImage(
      describePicture({ page, tops: [10, 310], shots: ["a", "b"] }),
      { load: async () => ({ width: 1000, height: 800 }), canvas: make },
    );
    assert.equal(canvas.height, 1100);
  });

  it("says when the picture is much smaller than the screen", async () => {
    const page = { area: { left: 0, top: 0, width: 1000, height: 800 }, outputWidth: 1000, screenWidth: 1000, screenHeight: 800, background: "#fff" };
    const { make } = fakeCanvas();
    const picture = describePicture({ page, tops: [0, 50_000], shots: ["a", "b"] });
    const { reduced } = await composeImage(picture, { load: async () => ({ width: 2000, height: 1600 }), canvas: make });
    assert.equal(reduced, true);
  });

  it("describes one picture of the visible area", async () => {
    const picture = describeScreen({ shot: "a", width: 700, height: 500 });
    const { calls, make } = fakeCanvas();
    const { canvas } = await composeImage(picture, { load: async () => ({ width: 1400, height: 1000 }), canvas: make });
    assert.deepEqual([canvas.width, canvas.height], [1400, 1000]);
    assert.equal(calls.filter(([kind]) => kind === "draw").length, 1);
  });

  it("fails clearly without a drawing surface or an encoder", async () => {
    const page = { area: { left: 0, top: 0, width: 1, height: 1 }, outputWidth: 1, screenWidth: 1, screenHeight: 1 };
    await rejectsWith(
      composeImage(describePicture({ page, tops: [0], shots: ["a"] }), { load: async () => ({ width: 1 }), canvas: () => ({ getContext: () => null }) }),
      "failed",
    );
    await rejectsWith(canvasToBlob({ toBlob: (done) => done(null) }), "failed");
    const blob = new Blob(["x"]);
    assert.equal(await canvasToBlob({ toBlob: (done) => done(blob) }), blob);
  });
});

describe("files", () => {
  const date = new Date(2026, 11, 3, 4, 5, 6);
  it("names the file after the site and the time, safely on every system", () => {
    assert.equal(captureFileName("https://www.example.com/a?b=c", date), "screenshot-example.com-2026-12-03-040506.png");
    assert.equal(captureFileName("https://example.com/", date, "pdf"), "screenshot-example.com-2026-12-03-040506.pdf");
    assert.equal(captureFileName("http://localhost:8080/", date), "screenshot-localhost-2026-12-03-040506.png");
    assert.equal(captureFileName("http://[::1]/", date), "screenshot-1-2026-12-03-040506.png");
    assert.equal(captureFileName("file:///Users/me/a.html", date), "screenshot-2026-12-03-040506.png");
    assert.equal(captureFileName(undefined, date), "screenshot-2026-12-03-040506.png");
    assert.ok(captureFileName(`https://${"a".repeat(60)}.${"b".repeat(60)}.test`, date).length < 130);
  });

  it("decodes the browser's picture without a request", async () => {
    const blob = dataUrlToBlob("data:image/png;base64,iVBORw==");
    assert.equal(blob.type, "image/png");
    assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [0x89, 0x50, 0x4e, 0x47]);
    for (const bad of [undefined, "", "data:image/png,plain", "https://example.test/a.png"]) {
      assert.throws(() => dataUrlToBlob(bad), CaptureError);
    }
  });
});

describe("code sent into the page", () => {
  it("stands on its own: no imports, exports or outer names", () => {
    for (const func of Object.values(pageCode)) {
      const source = func.toString();
      assert.match(source, /^(async )?function /);
      assert.doesNotMatch(source, /\bimport\b|CaptureError|extensionApi/);
      assert.equal(typeof new Function(`return (${source})`)(), "function");
    }
  });
});
