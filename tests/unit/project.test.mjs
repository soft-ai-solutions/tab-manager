// Static consistency checks: popup wiring, manifest, versions, docs and packaging.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import {
  FIREFOX_ID,
  build,
  createZip,
  chromiumManifest,
  e2eManifest,
  firefoxManifest,
  readSourceManifest,
} from "../../scripts/build.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const en = JSON.parse(read("src/_locales/en/messages.json"));
const manifest = readSourceManifest();
const popupHtml = read("src/popup.html");
const popupJs = read("src/popup.mjs");

function readZip(buffer) {
  const entries = new Map();
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end > 0, "end of central directory");
  const count = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16);
  for (let index = 0; index < count; index += 1) {
    assert.equal(buffer.readUInt32LE(offset), 0x02014b50);
    const method = buffer.readUInt16LE(offset + 10);
    const crc = buffer.readUInt32LE(offset + 16);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLength);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtra = buffer.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtra;
    const raw = buffer.subarray(start, start + compressedSize);
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    assert.equal(zlib.crc32(data), crc, `crc of ${name}`);
    entries.set(name, data);
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

describe("popup wiring", () => {
  it("every element the script queries exists in the HTML", () => {
    const ids = [...popupJs.matchAll(/\$\("#([a-z0-9-]+)"\)/g)].map((match) => match[1]);
    assert.ok(ids.length > 20);
    for (const id of ids) {
      assert.match(popupHtml, new RegExp(`id="${id}"`), `#${id} missing in popup.html`);
    }
  });

  it("every translated string the UI uses exists", () => {
    const keys = [
      ...[...popupHtml.matchAll(/data-i18n(?:-[a-z-]+)?="([A-Za-z0-9_]+)"/g)].map((m) => m[1]),
      ...[...popupJs.matchAll(/\bt\(\s*"([A-Za-z0-9_]+)"/g)].map((m) => m[1]),
    ];
    assert.ok(keys.length > 60);
    for (const key of keys) {
      assert.ok(en[key], `missing message: ${key}`);
    }
    const pluralKeys = [...popupJs.matchAll(/\bplural\(\s*(?:\n\s*)?"([A-Za-z0-9_]+)"/g)].map((m) => m[1]);
    const ternaryPluralKeys = [...popupJs.matchAll(/retry \? "([A-Za-z]+)" : "([A-Za-z]+)"/g)].flatMap(
      (m) => [m[1], m[2]],
    );
    assert.ok(pluralKeys.length > 30);
    for (const key of [...pluralKeys, ...ternaryPluralKeys]) {
      assert.ok(en[`${key}_other`], `missing plural message: ${key}_other`);
      assert.ok(en[`${key}_one`], `missing plural message: ${key}_one`);
    }
  });

  it("loads only local scripts and styles and never injects HTML", () => {
    assert.doesNotMatch(popupHtml, /<script(?![^>]*src="boot\.mjs")/);
    // One plain link, opened by the reader: where the screenshot of earlier versions went.
    assert.deepEqual(popupHtml.match(/\S*https?:\/\/[^"]*"/g), ['href="https://github.com/soft-ai-solutions/pagepic#install"']);
    assert.doesNotMatch(popupHtml, /\son[a-z]+=/i, "inline event handler");
    for (const file of ["src/boot.mjs", "src/popup.mjs", "src/core.mjs", "src/i18n.mjs", "src/background.js"]) {
      const source = read(file);
      assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function/, file);
      assert.doesNotMatch(source, /console\.|debugger/, file);
      // Only its own language files may be read, and only from the package (src/i18n.mjs).
      const withoutOwnFiles = source.replace("fetch(runtime.getURL(`_locales/", "");
      assert.doesNotMatch(withoutOwnFiles, /fetch\(|XMLHttpRequest|WebSocket|sendBeacon/, `${file} talks to the network`);
    }
  });

  it("nothing heavy stands between the toolbar click and the popup", () => {
    const staticImports = (file) =>
      [...read(file).matchAll(/^(?:import\s[^;]*?from\s+|import\s+)"([^"]+)";/gm)].map((match) => match[1]);
    // The browser shows the popup after the load event, which waits for these files only.
    assert.deepEqual([...popupHtml.matchAll(/<script[^>]*src="([^"]+)"/g)].map((match) => match[1]), ["boot.mjs"]);
    assert.deepEqual(staticImports("src/boot.mjs"), ["./i18n.mjs"]);
    assert.deepEqual(staticImports("src/i18n.mjs"), []);
    assert.doesNotMatch(read("src/popup.css"), /@import|url\("(?!data:)/);
    assert.deepEqual(staticImports("src/popup.mjs"), ["./core.mjs", "./boot.mjs", "./i18n.mjs"]);
  });

  it("dark mode and focus styles exist", () => {
    const css = read("src/popup.css");
    assert.match(css, /prefers-color-scheme: dark/);
    assert.match(css, /:focus-visible/);
    assert.match(css, /prefers-reduced-motion/);
  });
});

describe("manifest", () => {
  it("is Manifest V3 with the smallest permission set", () => {
    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, ["tabs", "tabGroups", "storage"]);
    assert.deepEqual(manifest.optional_permissions, ["bookmarks"]);
    assert.equal(manifest.host_permissions, undefined);
    assert.equal(manifest.content_scripts, undefined);
    assert.deepEqual(manifest.background, { service_worker: "background.js" });
    assert.equal(manifest.web_accessible_resources, undefined);
    assert.equal(manifest.content_security_policy, undefined);
  });

  it("references only existing files and messages", () => {
    const referenced = [
      ...Object.values(manifest.icons),
      ...Object.values(manifest.action.default_icon),
      manifest.action.default_popup,
    ];
    for (const file of referenced) {
      assert.ok(fs.existsSync(path.join(ROOT, "src", file)), file);
    }
    for (const match of JSON.stringify(manifest).matchAll(/__MSG_([A-Za-z0-9_]+)__/g)) {
      assert.ok(en[match[1]], match[1]);
    }
  });

  it("the background worker only listens to tab and window events", () => {
    const source = read("src/background.js");
    const events = [...source.matchAll(/^(\w+\.\w+)\.addListener\(stayReady\);$/gm)].map((match) => match[1]);
    assert.deepEqual(events, [
      "tabs.onActivated",
      "tabs.onCreated",
      "tabs.onUpdated",
      "windows.onFocusChanged",
      "runtime.onStartup",
    ]);
    // Chrome does not allow keeping a worker alive with timers or calls to itself.
    assert.doesNotMatch(source.replace(/^\/\/.*$/gm, ""), /setInterval|setTimeout|alarms|fetch|connect|storage/);
  });

  it("icons have the declared pixel sizes", () => {
    for (const [size, file] of Object.entries(manifest.icons)) {
      const png = fs.readFileSync(path.join(ROOT, "src", file));
      assert.equal(png.toString("ascii", 1, 4), "PNG");
      assert.equal(png.readUInt32BE(16), Number(size), `${file} width`);
      assert.equal(png.readUInt32BE(20), Number(size), `${file} height`);
    }
  });

  it("keeps one version everywhere", () => {
    const pkg = JSON.parse(read("package.json"));
    assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
    assert.equal(pkg.version, manifest.version);
    assert.match(read("CHANGELOG.md"), new RegExp(`## \\[${manifest.version.replaceAll(".", "\\.")}\\]`));
    const guide = read("docs/TEAM-INSTALL.html");
    assert.match(guide, new RegExp(manifest.version.replaceAll(".", "\\.")));
    const otherVersions = [...guide.matchAll(/\b[23]\.\d+\.\d+\b/g)].map((m) => m[0]);
    assert.deepEqual([...new Set(otherVersions)], [manifest.version]);
  });

  it("has no em dash in user-facing text", () => {
    for (const file of ["src/popup.html", "docs/TEAM-INSTALL.html", "README.md", "README.tr.md", "PRIVACY.md", "docs/STORE-LISTING.md"]) {
      assert.doesNotMatch(read(file), /—/, file);
    }
  });
});

describe("browser-specific manifests", () => {
  it("Firefox gets an ID, minimum version and the no-data-collection declaration", () => {
    const firefox = firefoxManifest(manifest);
    assert.equal(firefox.key, undefined);
    assert.equal(firefox.minimum_chrome_version, undefined);
    assert.equal(firefox.background, undefined);
    assert.deepEqual(firefox.browser_specific_settings, {
      gecko: {
        id: FIREFOX_ID,
        strict_min_version: "140.0",
        data_collection_permissions: { required: ["none"] },
      },
    });
    assert.ok(manifest.key, "source manifest is untouched");
  });

  it("Firefox keeps the extension out of private windows, so nothing of them can be saved", () => {
    assert.equal(firefoxManifest(manifest).incognito, "not_allowed");
    assert.equal(chromiumManifest(manifest).incognito, undefined);
  });

  it("only the test build gets bookmarks up front, and no build gets site access", () => {
    const testing = e2eManifest(manifest);
    assert.deepEqual(testing.permissions, ["tabs", "tabGroups", "storage", "bookmarks"]);
    assert.deepEqual(testing.optional_permissions, []);
    assert.equal(testing.host_permissions, undefined);
    assert.equal(firefoxManifest(manifest).host_permissions, undefined);
  });
});

describe("packaging", () => {
  let result;
  before(() => {
    result = build({ quiet: true });
  });

  it("writes three readable ZIPs with every source file", () => {
    const sources = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else {
          sources.push(path.relative(path.join(ROOT, "src"), full).split(path.sep).join("/"));
        }
      }
    };
    walk(path.join(ROOT, "src"));

    const chromium = readZip(fs.readFileSync(result.outputs.chromium));
    const store = readZip(fs.readFileSync(result.outputs.chromeWebStore));
    const firefox = readZip(fs.readFileSync(result.outputs.firefox));
    for (const file of sources) {
      assert.ok(chromium.has(file), `chromium zip lacks ${file}`);
      assert.ok(store.has(file), `store zip lacks ${file}`);
      assert.ok(firefox.has(file), `firefox zip lacks ${file}`);
      if (file !== "manifest.json") {
        assert.deepEqual(firefox.get(file), fs.readFileSync(path.join(ROOT, "src", file)), file);
      }
    }
    assert.ok(chromium.has("TEAM-INSTALL.html"));
    assert.equal(store.has("TEAM-INSTALL.html"), false);

    const storeManifest = JSON.parse(store.get("manifest.json"));
    assert.equal(storeManifest.key, undefined, "store uploads must not contain key");
    assert.equal(JSON.parse(chromium.get("manifest.json")).key, manifest.key);
    assert.equal(
      JSON.parse(firefox.get("manifest.json")).browser_specific_settings.gecko.id,
      FIREFOX_ID,
    );
    for (const entries of [chromium, store, firefox]) {
      for (const name of entries.keys()) {
        assert.doesNotMatch(name, /^(\.|node_modules|tests?\/)|\.DS_Store/, name);
      }
    }
  });

  it("is deterministic", () => {
    const first = fs.readFileSync(result.outputs.firefox);
    build({ quiet: true });
    assert.deepEqual(fs.readFileSync(result.outputs.firefox), first);
  });

  it("the ZIP writer round-trips arbitrary content", () => {
    const data = Buffer.from("héllo ".repeat(1000));
    const zip = createZip([
      { name: "a/ü.txt", data },
      { name: "empty.txt", data: Buffer.alloc(0) },
    ]);
    const entries = readZip(zip);
    assert.deepEqual(entries.get("a/ü.txt"), data);
    assert.equal(entries.get("empty.txt").length, 0);
  });
});
