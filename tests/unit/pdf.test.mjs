import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CaptureError, describePicture } from "../../src/capture.mjs";
import { LANDSCAPE_FROM, PAPER, buildPdf, findCut, planPaper, writePdf } from "../../src/pdf.mjs";

const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
const latin1 = (bytes) => Buffer.from(bytes).toString("latin1");

// Reads a PDF the way a viewer does: from the end, through the cross-reference table.
async function readPdf(blob) {
  const text = latin1(await bytesOf(blob));
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)[1]);
  const [, first, count] = /^xref\n(\d+) (\d+)\n/.exec(text.slice(start));
  assert.equal(first, "0");
  const rows = text.slice(start).split("\n").slice(2, 2 + Number(count));
  assert.ok(rows.every((row) => row.length === 19), "20-byte rows with the line end");
  const objects = rows.slice(1).map((row, index) => {
    const body = text.slice(Number(row.slice(0, 10)));
    assert.ok(body.startsWith(`${index + 1} 0 obj\n`), `object ${index + 1}`);
    return body.slice(0, body.indexOf("\nendobj\n"));
  });
  for (const object of objects.filter((item) => item.includes("stream\n"))) {
    const length = Number(/\/Length (\d+) >>\nstream\n/.exec(object)[1]);
    const body = object.slice(object.indexOf("stream\n") + 7);
    assert.equal(body.slice(length), "\nendstream");
  }
  return { text, objects };
}

function rows(width, colors) {
  const data = new Uint8ClampedArray(width * colors.length * 4);
  colors.forEach((paint, y) => {
    for (let x = 0; x < width; x += 1) {
      const value = typeof paint === "function" ? paint(x) : paint;
      data.set([value, value, value, 255], (y * width + x) * 4);
    }
  });
  return { data, width, height: colors.length };
}

describe("where a page is cut", () => {
  // Every row of "text" differs from the next one, like letters do.
  const text = (seed) => (x) => ((x * 7 + seed * 13) % 5 < 2 ? 0 : 255);
  const lines = (count, seed) => Array.from({ length: count }, (_, i) => text(seed + i));

  it("cuts in the gap between two lines, and in the lowest one", () => {
    const image = rows(40, [...lines(10, 0), ...Array(6).fill(255), ...lines(10, 3), ...Array(6).fill(255), ...lines(8, 1)]);
    const cut = findCut(image);
    assert.ok(cut > 26 && cut < 32, `cut at ${cut}`);
  });

  it("prefers an empty gap to letters whose strokes run straight down", () => {
    const strokes = Array(8).fill((x) => (x % 4 < 2 ? 0 : 255));
    const image = rows(40, [...lines(5, 0), ...Array(6).fill(255), ...lines(5, 2), ...strokes, ...lines(3, 1)]);
    const cut = findCut(image);
    assert.ok(cut > 5 && cut < 11, `cut at ${cut}`);
  });

  it("accepts a gap with side borders", () => {
    const border = (x) => (x === 2 || x === 37 ? 0 : 255);
    const cut = findCut(rows(40, [...lines(10, 0), ...Array(6).fill(border), ...lines(10, 1)]));
    assert.ok(cut > 10 && cut < 16, `cut at ${cut}`);
  });

  it("uses the whole page when there is no better place", () => {
    assert.equal(findCut(rows(40, lines(30, 0))), 30);
    assert.equal(findCut(rows(40, [...lines(10, 0), 255, 255, ...lines(10, 1)])), 22);
  });

  it("cuts a plain area at the middle of it, never at the very top", () => {
    const cut = findCut(rows(10, Array(20).fill(255)));
    assert.ok(cut > 0 && cut <= 20);
  });
});

describe("paper", () => {
  it("is A4, upright for ordinary windows and turned for very wide ones", () => {
    const upright = planPaper(LANDSCAPE_FROM);
    const turned = planPaper(LANDSCAPE_FROM + 1);
    assert.ok(Math.abs(upright.paperWidth - 595.28) < 0.01 && Math.abs(upright.paperHeight - 841.89) < 0.01);
    assert.deepEqual([turned.paperWidth, turned.paperHeight], [upright.paperHeight, upright.paperWidth]);
    assert.ok(Math.abs(upright.boxWidth + 2 * PAPER.margin - upright.paperWidth) < 1e-9);
  });
});

describe("the PDF file", () => {
  const page = { jpeg: new Uint8Array([255, 216, 0, 10, 13, 255, 217]), width: 3, height: 2, paperWidth: 595.2756, paperHeight: 841.8898, x: 22.6772, y: 500, drawWidth: 549.9213, drawHeight: 366.6142 };

  it("has a cross-reference table that points at every object", async () => {
    const blob = writePdf([page, page], { title: "Çınar (a) \\ 😀", date: new Date(Date.UTC(2026, 11, 3, 4, 5, 6)) });
    assert.equal(blob.type, "application/pdf");
    const { text, objects } = await readPdf(blob);
    assert.ok(text.startsWith("%PDF-1.4\n"));
    assert.equal(objects.length, 9);
    assert.match(objects[1], /\/Count 2 \/Kids \[4 0 R 7 0 R\]/);
    assert.match(objects[2], /\/CreationDate \(D:20261203040506Z\)/);
    const title = Buffer.from(/\/Title <FEFF([0-9A-F]+)>/.exec(objects[2])[1], "hex").swap16().toString("utf16le");
    assert.equal(title, "Çınar (a) \\ 😀");
    assert.match(objects[3], /\/MediaBox \[0 0 595\.276 841\.89\].*\/P 6 0 R.*\/Contents 5 0 R/);
    assert.match(objects[4], /q 549\.921 0 0 366\.614 22\.677 500 cm \/P Do Q/);
    assert.ok(objects[5].includes("/Width 3 /Height 2") && objects[5].includes(latin1(page.jpeg)));
  });
});

describe("a page as a PDF", () => {
  const capturePage = (over = {}) => ({
    area: { left: 0, top: 0, width: 1000, height: 800 },
    boxed: false,
    outputWidth: 1000,
    screenWidth: 1000,
    screenHeight: 800,
    background: "#fff",
    ...over,
  });
  const pictureOf = (height, over) => {
    const tops = [];
    for (let top = 0; top < height - 800; top += 798) {
      tops.push(top);
    }
    tops.push(height - 800);
    return describePicture({ page: capturePage(over), tops, shots: tops.map((_, i) => `shot-${i}`) });
  };

  // Canvases that remember which rows of the picture they hold; every row is calm only every 50 pixels.
  function fakes({ calmEvery = 50, pixelRatio = 1 } = {}) {
    const sheets = [];
    const loads = [];
    const make = (width, height) => {
      const canvas = { width, height, draws: [] };
      canvas.getContext = () => ({
        fillRect() {},
        drawImage: (...args) => canvas.draws.push(args),
        getImageData: (x, y, w, h) =>
          rows(20, Array.from({ length: h }, (_, i) => ((y + i) % calmEvery < 8 ? 255 : (col) => ((col * 7 + (y + i) * 13) % 5) * 50))),
      });
      return canvas;
    };
    return {
      sheets,
      loads,
      options: {
        load: async (shot) => {
          loads.push(shot);
          return { width: 1000 * pixelRatio, height: 800 * pixelRatio };
        },
        canvas: make,
        encode: async (canvas) => {
          sheets.push(canvas);
          return new Uint8Array([1, 2, 3]);
        },
      },
    };
  }

  it("holds every row exactly once, over as many pages as it needs", async () => {
    const { sheets, options, loads } = fakes();
    const progress = [];
    const { blob, pages } = await buildPdf(pictureOf(10_000), { ...options, title: "Long", onProgress: (value) => progress.push(value) });
    assert.equal(sheets.length, pages);
    assert.equal(sheets.reduce((sum, sheet) => sum + sheet.height, 0), 10_000);
    const full = Math.floor((1000 * (297 - 16)) / (210 - 16));
    assert.ok(sheets.slice(0, -1).every(({ height }) => height <= full && height >= Math.floor(full * 0.82)));
    assert.ok(sheets.slice(0, -1).some(({ height }) => height < full), "cut at a gap");
    assert.equal(progress.at(-1), 1);
    assert.deepEqual(progress, [...progress].sort((a, b) => a - b));
    assert.ok(loads.length <= 13 + 2 * pages, `each photograph is decoded about once, not ${loads.length} times`);
    const { objects } = await readPdf(blob);
    assert.equal(objects.filter((object) => object.includes("/Type /Page ")).length, pages);
  });

  it("keeps the sharpness of the screen on pages no single picture could hold", async () => {
    const { sheets, options } = fakes({ pixelRatio: 2 });
    await buildPdf(pictureOf(60_000), options);
    assert.ok(sheets.every(({ width }) => width === 2000));
    assert.equal(sheets.reduce((sum, sheet) => sum + sheet.height, 0), 120_000);
  });

  it("puts a short page on one sheet and squeezes a tiny rest onto the last one", async () => {
    const short = fakes();
    assert.equal((await buildPdf(pictureOf(900), short.options)).pages, 1);
    const full = Math.floor((1000 * (297 - 16)) / (210 - 16));
    const slightlyLonger = fakes();
    const { blob, pages } = await buildPdf(pictureOf(full + 30), slightlyLonger.options);
    assert.equal(pages, 1);
    const { objects } = await readPdf(blob);
    const [drawWidth, , , drawHeight, x, y] = /q (.*) cm/.exec(objects[4])[1].split(" ").map(Number);
    const paper = planPaper(1000);
    assert.ok(drawWidth < paper.boxWidth && drawHeight <= paper.boxHeight + 0.001);
    assert.ok(Math.abs(x * 2 + drawWidth - paper.paperWidth) < 0.01, "centred");
    assert.ok(y >= PAPER.margin - 0.001);
  });

  it("limits the pixels of a page on huge screens", async () => {
    const { sheets, options } = fakes({ pixelRatio: 8 });
    await buildPdf(pictureOf(1200), options);
    assert.equal(sheets[0].width, 4096);
  });

  it("fails clearly without a drawing surface or a JPEG encoder", async () => {
    const isFailure = (error) => error instanceof CaptureError && error.code === "failed";
    const { options } = fakes();
    await assert.rejects(buildPdf(pictureOf(900), { ...options, canvas: () => ({ getContext: () => null }) }), isFailure);
    const encodeAs = (type) => (width, height) => ({
      width,
      height,
      getContext: () => ({ fillRect() {}, drawImage() {} }),
      toBlob: (done) => done(type && new Blob(["jpeg"], { type })),
    });
    const real = { ...options, encode: undefined };
    await assert.rejects(buildPdf(pictureOf(900), { ...real, canvas: encodeAs(null) }), isFailure);
    await assert.rejects(buildPdf(pictureOf(900), { ...real, canvas: encodeAs("image/png") }), isFailure);
    assert.equal((await buildPdf(pictureOf(900), { ...real, canvas: encodeAs("image/jpeg") })).pages, 1);
  });
});
