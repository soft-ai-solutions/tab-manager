// Turns a captured page into a PDF, on this device and without a library.
//
// Every PDF page is painted straight from the captured pieces, one at a time:
// a very long page keeps its full sharpness (a single picture has a size
// limit) and memory use stays flat. Pages are cut at a calm place, so a line
// of text is not sliced in two.

import { CaptureError, createCanvas, createPainter } from "./capture.mjs";

const MM = 72 / 25.4;
export const PAPER = { short: 210 * MM, long: 297 * MM, margin: 8 * MM };
// Above this width (CSS pixels) a portrait page would make text too small.
export const LANDSCAPE_FROM = 1_600;
// Widest page picture, in pixels: about 450 dpi on A4.
const MAX_PAGE_PIXELS = 4_096;
const JPEG_QUALITY = 0.95;
// How far above the end of a page a better cut may be.
const CUT_SEARCH = 0.18;
// A rest this small is squeezed onto the last page instead of a new one.
const LAST_PAGE_SLACK = 1.04;

// ---------- pure helpers ----------

/** Paper size and the picture area on it, in points. */
export function planPaper(width) {
  const isWide = width > LANDSCAPE_FROM;
  const paperWidth = isWide ? PAPER.long : PAPER.short;
  const paperHeight = isWide ? PAPER.short : PAPER.long;
  return {
    paperWidth,
    paperHeight,
    boxWidth: paperWidth - 2 * PAPER.margin,
    boxHeight: paperHeight - 2 * PAPER.margin,
  };
}

/**
 * The best row to cut at, or `height` when nothing is better than the end.
 * A good place is a band of rows that look the same (the gap between two lines
 * or blocks); of those, the one with the fewest colour changes along the row,
 * and then the lowest one.
 */
export function findCut({ data, width, height }, { minBand = 4, step = 1 } = {}) {
  const differs = (a, b) =>
    Math.abs(data[a] - data[b]) +
      Math.abs(data[a + 1] - data[b + 1]) +
      Math.abs(data[a + 2] - data[b + 2]) >
    36;
  const isSameAsAbove = (row) => {
    for (let x = 0; x < width; x += step) {
      const at = (row * width + x) * 4;
      if (differs(at, at - width * 4)) {
        return false;
      }
    }
    return true;
  };
  const changesAlong = (row) => {
    let changes = 0;
    for (let x = step; x < width; x += step) {
      const at = (row * width + x) * 4;
      if (differs(at, at - step * 4)) {
        changes += 1;
      }
    }
    return changes;
  };

  let best = { cut: height, changes: Infinity };
  let bottom = height - 1;
  while (bottom > 0) {
    let top = bottom;
    while (top > 0 && isSameAsAbove(top)) {
      top -= 1;
    }
    if (bottom - top + 1 >= minBand) {
      const changes = changesAlong(bottom);
      if (changes < best.changes) {
        best = { cut: Math.ceil((top + bottom + 1) / 2), changes };
      }
      if (changes === 0) {
        break; // an empty band, and the lowest one
      }
    }
    bottom = top - 1;
  }
  return best.cut;
}

const number = (value) => String(Number(value.toFixed(3)));

function textString(text) {
  let hex = "FEFF";
  for (let i = 0; i < text.length; i += 1) {
    hex += text.charCodeAt(i).toString(16).padStart(4, "0");
  }
  return `<${hex.toUpperCase()}>`;
}

const two = (value) => String(value).padStart(2, "0");

function dateString(date) {
  const day = `${date.getUTCFullYear()}${two(date.getUTCMonth() + 1)}${two(date.getUTCDate())}`;
  return `(D:${day}${two(date.getUTCHours())}${two(date.getUTCMinutes())}${two(date.getUTCSeconds())}Z)`;
}

/**
 * Writes the file. Each page: { jpeg: Uint8Array, width, height (pixels),
 * paperWidth, paperHeight, x, y, drawWidth, drawHeight (points) }.
 */
export function writePdf(pages, { title = "", date = new Date() } = {}) {
  const encoder = new TextEncoder();
  const parts = [];
  const offsets = [];
  let length = 0;
  const add = (part) => {
    const bytes = typeof part === "string" ? encoder.encode(part) : part;
    parts.push(bytes);
    length += bytes.length;
  };
  const addObject = (id, ...body) => {
    offsets[id] = length;
    add(`${id} 0 obj\n`);
    body.forEach(add);
    add("\nendobj\n");
  };
  const stream = (dictionary, bytes) => [
    `<< ${dictionary}/Length ${bytes.length} >>\nstream\n`,
    bytes,
    "\nendstream",
  ];

  const firstPageId = 4;
  const pageId = (index) => firstPageId + index * 3;
  add("%PDF-1.4\n");
  add(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // marks the file as binary
  addObject(1, "<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /DisplayDocTitle true >> >>");
  const kids = pages.map((_, index) => `${pageId(index)} 0 R`).join(" ");
  addObject(2, `<< /Type /Pages /Count ${pages.length} /Kids [${kids}] >>`);
  addObject(
    3,
    `<< /Title ${textString(title)} /Producer (Tab Manager) /CreationDate ${dateString(date)} >>`,
  );
  pages.forEach((page, index) => {
    const id = pageId(index);
    addObject(
      id,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${number(page.paperWidth)} ${number(page.paperHeight)}] ` +
        `/Resources << /XObject << /P ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`,
    );
    const matrix = [page.drawWidth, 0, 0, page.drawHeight, page.x, page.y].map(number);
    addObject(id + 1, ...stream("", encoder.encode(`q ${matrix.join(" ")} cm /P Do Q`)));
    addObject(
      id + 2,
      ...stream(
        `/Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} ` +
          "/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode ",
        page.jpeg,
      ),
    );
  });
  const start = length;
  const size = firstPageId + pages.length * 3;
  add(`xref\n0 ${size}\n0000000000 65535 f \n`);
  for (let id = 1; id < size; id += 1) {
    add(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  }
  add(`trailer\n<< /Size ${size} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}

// ---------- pages ----------

function encodeJpeg(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob?.type === "image/jpeg"
          ? resolve(blob.arrayBuffer().then((buffer) => new Uint8Array(buffer)))
          : reject(new CaptureError("failed")),
      "image/jpeg",
      JPEG_QUALITY,
    );
  });
}

function contextOf(canvas, options) {
  const context = canvas.getContext("2d", options);
  if (!context) {
    throw new CaptureError("failed");
  }
  return context;
}

/** Makes the PDF of a picture (see describePicture() in capture.mjs). */
export async function buildPdf(
  picture,
  {
    title = "",
    date = new Date(),
    onProgress = () => {},
    load,
    canvas: makeCanvas = createCanvas,
    encode = encodeJpeg,
  } = {},
) {
  const paper = planPaper(picture.width);
  const painter = await createPainter(picture, load);
  const scale = Math.min(painter.pixelRatio, MAX_PAGE_PIXELS / picture.width);
  const width = Math.max(1, Math.round(picture.width * scale));
  const total = Math.max(1, Math.round(picture.height * scale));
  const full = Math.max(1, Math.floor((width * paper.boxHeight) / paper.boxWidth));

  const pages = [];
  let top = 0;
  while (top < total) {
    const rest = total - top;
    const isLast = rest <= full * LAST_PAGE_SLACK;
    let height = isLast ? rest : full;
    let sheet = makeCanvas(width, height);
    const context = contextOf(sheet, { alpha: false, willReadFrequently: !isLast });
    await painter.paint(context, { scale, width, top, height });
    if (!isLast) {
      const search = Math.max(1, Math.floor(full * CUT_SEARCH));
      const rows = context.getImageData(0, full - search, width, search);
      height =
        full -
        search +
        findCut(rows, {
          minBand: Math.max(3, Math.round(4 * scale)),
          step: Math.max(1, Math.floor(scale)),
        });
      if (height < full) {
        const cut = makeCanvas(width, height);
        contextOf(cut, { alpha: false }).drawImage(sheet, 0, 0);
        sheet = cut;
      }
    }
    // Only a squeezed last page is narrower than the paper allows.
    const points = Math.min(paper.boxWidth / width, paper.boxHeight / height);
    const drawWidth = width * points;
    const drawHeight = height * points;
    pages.push({
      jpeg: await encode(sheet),
      width,
      height,
      paperWidth: paper.paperWidth,
      paperHeight: paper.paperHeight,
      x: (paper.paperWidth - drawWidth) / 2,
      y: paper.paperHeight - PAPER.margin - drawHeight,
      drawWidth,
      drawHeight,
    });
    top += height;
    onProgress(Math.min(1, top / total));
  }
  return { blob: writePdf(pages, { title, date }), pages: pages.length };
}
