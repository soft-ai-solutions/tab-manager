#!/usr/bin/env node
// Builds browser-specific packages from src/ with no third-party tools.
//
//   node scripts/build.mjs          -> dist/chromium, dist/firefox and three ZIPs
//   node scripts/build.mjs --e2e    -> also dist/e2e-chromium (bookmarks and site access granted up front, for tests only)
//
// ZIPs are deterministic: same sources, same bytes.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "src");
const DIST = path.join(ROOT, "dist");
export const FIREFOX_ID = "{cc60b6fa-0bed-42cd-9676-02016bfcda86}";
export const FIREFOX_MIN_VERSION = "140.0";
const TEAM_GUIDE = path.join(ROOT, "docs", "TEAM-INSTALL.html");

function listFiles(dir, base = dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.name.startsWith(".")) {
        return [];
      }
      return entry.isDirectory()
        ? listFiles(full, base)
        : [path.relative(base, full).split(path.sep).join("/")];
    })
    .sort();
}

export function readSourceManifest() {
  return JSON.parse(fs.readFileSync(path.join(SRC, "manifest.json"), "utf8"));
}

export function chromiumManifest(source, { keepKey = true } = {}) {
  const manifest = structuredClone(source);
  if (!keepKey) {
    delete manifest.key;
  }
  return manifest;
}

export function firefoxManifest(source) {
  const manifest = structuredClone(source);
  delete manifest.key;
  delete manifest.minimum_chrome_version;
  // Firefox runs all extensions in one process that is always there.
  delete manifest.background;
  // Mozilla's rule: "Data from private browsing sessions must not be stored."
  // Saving tabs would do that, so Firefox keeps the extension out of private windows.
  manifest.incognito = "not_allowed";
  manifest.browser_specific_settings = {
    gecko: {
      id: FIREFOX_ID,
      strict_min_version: FIREFOX_MIN_VERSION,
      data_collection_permissions: { required: ["none"] },
    },
  };
  return manifest;
}

export function e2eManifest(source) {
  const manifest = chromiumManifest(source);
  manifest.permissions = [...manifest.permissions, "bookmarks"];
  manifest.optional_permissions = (manifest.optional_permissions || []).filter(
    (permission) => permission !== "bookmarks",
  );
  return manifest;
}

function writeTree(target, manifest) {
  fs.rmSync(target, { recursive: true, force: true });
  for (const file of listFiles(SRC)) {
    if (file === "manifest.json") {
      continue;
    }
    const destination = path.join(target, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(SRC, file), destination);
  }
  fs.writeFileSync(
    path.join(target, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
}

// ---- minimal deterministic ZIP writer (deflate, no extra fields) ----
const DOS_TIME = 0; // 00:00:00
const DOS_DATE = (2020 - 1980) << 9 | 1 << 5 | 1; // 2020-01-01

export function createZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuffer = Buffer.from(name, "utf8");
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const crc = zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuffer, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4); // made by: Unix, 2.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuffer);
    offset += local.length + nameBuffer.length + compressed.length;
  }
  const centralSize = centrals.reduce((size, part) => size + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

function zipDirectory(dir, extra = []) {
  const entries = listFiles(dir).map((name) => ({
    name,
    data: fs.readFileSync(path.join(dir, name)),
  }));
  return createZip(
    [...entries, ...extra].sort((left, right) =>
      left.name.localeCompare(right.name),
    ),
  );
}

export function build({ e2e = false, quiet = false } = {}) {
  const source = readSourceManifest();
  const version = source.version;
  fs.mkdirSync(DIST, { recursive: true });
  for (const file of fs.readdirSync(DIST)) {
    if (file.endsWith(".zip")) {
      fs.rmSync(path.join(DIST, file));
    }
  }

  const chromiumDir = path.join(DIST, "chromium");
  const firefoxDir = path.join(DIST, "firefox");
  writeTree(chromiumDir, chromiumManifest(source));
  writeTree(firefoxDir, firefoxManifest(source));

  const guide = fs.existsSync(TEAM_GUIDE)
    ? [{ name: "TEAM-INSTALL.html", data: fs.readFileSync(TEAM_GUIDE) }]
    : [];
  const outputs = {
    chromium: path.join(DIST, `tab-manager-chromium-${version}.zip`),
    chromeWebStore: path.join(
      DIST,
      `tab-manager-chrome-web-store-${version}.zip`,
    ),
    firefox: path.join(DIST, `tab-manager-firefox-${version}.zip`),
  };
  fs.writeFileSync(outputs.chromium, zipDirectory(chromiumDir, guide));
  fs.writeFileSync(outputs.firefox, zipDirectory(firefoxDir, guide));

  // Store upload: no "key" (the store assigns the ID) and no side documents.
  const storeDir = path.join(DIST, ".store-staging");
  writeTree(storeDir, chromiumManifest(source, { keepKey: false }));
  fs.writeFileSync(outputs.chromeWebStore, zipDirectory(storeDir));
  fs.rmSync(storeDir, { recursive: true, force: true });

  if (e2e) {
    writeTree(path.join(DIST, "e2e-chromium"), e2eManifest(source));
  }

  if (!quiet) {
    for (const file of Object.values(outputs)) {
      console.log(
        `${path.relative(ROOT, file)}  ${fs.statSync(file).size} bytes`,
      );
    }
  }
  return { version, outputs, chromiumDir, firefoxDir };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  build({ e2e: process.argv.includes("--e2e") });
}
