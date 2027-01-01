import { after, afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as i18n from "../../src/i18n.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LOCALES_DIR = path.join(ROOT, "src/_locales");
const LOCALES = fs.readdirSync(LOCALES_DIR).sort();
const catalogs = Object.fromEntries(
  LOCALES.map((locale) => [
    locale,
    JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, locale, "messages.json"), "utf8")),
  ]),
);
const en = catalogs.en;

// Mirrors chrome.i18n.getMessage: named placeholders + $1..$9 substitutions.
function getMessage(catalog, key, substitutions = []) {
  const entry = catalog[key];
  if (!entry) {
    return "";
  }
  return entry.message.replace(/\$([a-z0-9_@]+)\$/gi, (match, name) => {
    const placeholder = entry.placeholders?.[name.toLowerCase()];
    if (!placeholder) {
      return match;
    }
    return placeholder.content.replace(/\$(\d)/g, (_, n) => substitutions[n - 1] ?? "");
  });
}

describe("locale catalogs", () => {
  it("ship the expected languages with English as default", () => {
    assert.deepEqual(LOCALES, ["de", "en", "es", "fr", "tr"]);
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "src/manifest.json"), "utf8"));
    assert.equal(manifest.default_locale, "en");
  });

  for (const locale of LOCALES) {
    describe(locale, () => {
      const catalog = catalogs[locale];

      it("has exactly the English keys", () => {
        assert.deepEqual(Object.keys(catalog).sort(), Object.keys(en).sort());
      });

      it("uses the same placeholders as English and defines each one", () => {
        for (const [key, entry] of Object.entries(catalog)) {
          assert.equal(typeof entry.message, "string", key);
          assert.ok(entry.message.trim().length > 0, `${locale}.${key} is empty`);
          const used = [...entry.message.matchAll(/\$([a-z0-9_@]+)\$/gi)]
            .map((match) => match[1].toLowerCase())
            .sort();
          const defined = Object.keys(entry.placeholders || {}).sort();
          assert.deepEqual([...new Set(used)], defined, `${locale}.${key}`);
          const englishDefined = Object.keys(en[key].placeholders || {}).sort();
          // Plural "one" forms may omit the number in languages that spell it out.
          if (!key.endsWith("_one")) {
            assert.deepEqual(defined, englishDefined, `${locale}.${key} placeholders`);
          }
          assert.doesNotMatch(entry.message, /\$\d/, `${locale}.${key} has a raw $N`);
        }
      });

      it("covers the plural categories the language needs", () => {
        const categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
        const bases = new Set(
          Object.keys(catalog)
            .filter((key) => /_(zero|one|two|few|many|other)$/.test(key))
            .map((key) => key.replace(/_[a-z]+$/, "")),
        );
        assert.ok(bases.size > 20);
        for (const base of bases) {
          assert.ok(catalog[`${base}_other`], `${locale}.${base}_other missing`);
          // "many" (es/fr millions) falls back to "other" by design; "one" must exist.
          if (categories.includes("one")) {
            assert.ok(catalog[`${base}_one`], `${locale}.${base}_one missing`);
          }
        }
      });

      it("fits store limits and avoids the em dash", () => {
        assert.ok(catalog.extName.message.length <= 45, "name too long");
        assert.ok(catalog.extName.message.startsWith(catalog.appName.message), "the store name begins with the short one");
        assert.ok(catalog.extDescription.message.length <= 132, "description over 132");
        for (const [key, entry] of Object.entries(catalog)) {
          assert.doesNotMatch(entry.message, /—/, `${locale}.${key}`);
        }
      });
    });
  }

  it("substitutes numbers into plural forms", () => {
    assert.equal(getMessage(en, "tabCount_other", ["3"]), "3 tabs");
    assert.equal(getMessage(catalogs.tr, "tabCount_other", ["3"]), "3 sekme");
    assert.equal(getMessage(catalogs.fr, "tabCount_one", ["1"]), "1 onglet");
    assert.equal(
      getMessage(en, "searchTruncated", ["120", "50"]),
      "120 matches; showing the first 50.",
    );
  });
});

describe("i18n.mjs", () => {
  let previous;
  let locale;

  beforeEach(() => {
    previous = globalThis.chrome;
    locale = "en";
    globalThis.chrome = {
      i18n: {
        getUILanguage: () => locale,
        getMessage: (key, substitutions) =>
          getMessage(catalogs[locale.split("-")[0]] || en, key, substitutions),
      },
    };
  });

  afterEach(() => {
    globalThis.chrome = previous;
  });

  it("translates, pluralises and never shows the name of a key", async () => {
    const { t, plural, uiLocale } = i18n;
    assert.equal(uiLocale(), "en");
    assert.equal(t("saveTab"), "Save tab");
    assert.equal(t("windowLabel", 2), "Window 2");
    assert.equal(t("missingKey"), "");
    assert.equal(plural("tabCount", 1), "1 tab");
    assert.equal(plural("tabCount", 0), "0 tabs");
    assert.equal(plural("tabCount", 7), "7 tabs");
    assert.equal(plural("noSuchPlural", 2), "");
  });

  it("uses the language's own plural rules (French counts 0 as singular)", async () => {
    locale = "fr";
    const { plural } = i18n;
    assert.equal(plural("tabCount", 0), "0 onglet");
    assert.equal(plural("tabCount", 2), "2 onglets");
    assert.equal(plural("tabCount", 1000000), "1000000 onglets");
  });

  it("falls back safely when the browser reports a malformed locale", () => {
    locale = "en_US";
    assert.equal(i18n.plural("tabCount", 2), "2 tabs");
    assert.ok(i18n.formatDateTime(0).length > 0);
  });

  it("survives a missing or throwing i18n API", async () => {
    globalThis.chrome = {
      i18n: {
        getUILanguage: () => {
          throw new Error("x");
        },
        getMessage: () => {
          throw new Error("x");
        },
      },
    };
    const { t, plural, uiLocale, formatDateTime } = i18n;
    assert.equal(uiLocale(), undefined);
    assert.equal(t("saveTab"), "");
    assert.equal(plural("tabCount", 2), "");
    assert.equal(formatDateTime(Number.NaN), "");
    assert.ok(formatDateTime(0).length > 0);
    globalThis.chrome = undefined;
    assert.equal(t("saveTab"), "");
  });

  it("localizes text and attributes in a document", async () => {
    const { localizeDocument } = i18n;
    const make = (dataset) => ({
      dataset,
      textContent: "",
      attributes: {},
      setAttribute(name, value) {
        this.attributes[name] = value;
      },
    });
    const heading = make({ i18n: "appName" });
    const input = make({ i18nPlaceholder: "searchPlaceholder", i18nAriaLabel: "searchLabel" });
    const link = make({ i18nTitle: "saveTab" });
    const image = make({ i18nAlt: "savedPanel" });
    const root = {
      documentElement: { lang: "", dir: "" },
      querySelectorAll: () => [heading, input, link, image],
    };
    localizeDocument(root);
    assert.equal(heading.textContent, "Tab Manager");
    assert.equal(input.attributes.placeholder, "Type a title or address");
    assert.equal(input.attributes["aria-label"], "Search open tabs");
    assert.equal(link.attributes.title, "Save tab");
    assert.equal(image.attributes.alt, "Saved");
    assert.equal(root.documentElement.lang, "en");
    assert.equal(root.documentElement.dir, "ltr");
  });
});

// Chromium can keep an empty table of words for a whole process (see src/i18n.mjs): every question is answered with "".
describe("a browser that has lost the words", () => {
  const before = { chrome: globalThis.chrome, fetch: globalThis.fetch };
  let asked;

  // A module remembers what it has read, so every case gets its own copy (outside src, or the coverage counts it as a second file).
  const copies = fs.mkdtempSync(path.join(os.tmpdir(), "words-"));
  let count = 0;
  async function freshWords(language, { table = {}, file = (address) => fs.readFileSync(address.slice("ext://".length), "utf8") } = {}) {
    asked = [];
    globalThis.chrome = {
      i18n: { getUILanguage: () => language, getMessage: (key) => table[key] ?? "" },
      runtime: { getURL: (address) => `ext://${path.join(ROOT, "src", address)}` },
    };
    globalThis.fetch = async (address) => {
      asked.push(path.basename(path.dirname(address)));
      return new Response(file(address));
    };
    count += 1;
    const copy = path.join(copies, `i18n-${count}.mjs`);
    fs.copyFileSync(path.join(ROOT, "src/i18n.mjs"), copy);
    return import(pathToFileURL(copy));
  }

  afterEach(() => {
    Object.assign(globalThis, before);
  });

  after(() => fs.rmSync(copies, { recursive: true, force: true }));

  it("knows every language folder of the package", () => {
    assert.deepEqual(i18n.LOCALES, LOCALES);
  });

  for (const locale of LOCALES) {
    it(`${locale}: every text is read from the package`, async () => {
      const words = await freshWords(locale.replace("_", "-"));
      await words.loadWords();
      for (const key of Object.keys(catalogs[locale])) {
        assert.equal(words.t(key, 1, 2), getMessage(catalogs[locale], key, ["1", "2"]), `${locale}.${key}`);
        assert.doesNotMatch(words.t(key, 1, 2), /\$/, `${locale}.${key}`);
      }
    });
  }

  it("takes the language without its region, and English for a language that is not there", async () => {
    for (const [language, expected] of [["tr-TR", "tr"], ["de-AT", "de"], ["nl", "en"], ["zh-TW", "en"]]) {
      const words = await freshWords(language);
      await words.loadWords();
      assert.equal(words.t("saveTab"), catalogs[expected].saveTab.message, language);
    }
  });

  it("reads nothing when the browser knows the words, and reads once when it does not", async () => {
    const healthy = await freshWords("tr", { table: { "@@extension_id": "abc", saveTab: "Sekmeyi kaydet" } });
    await healthy.loadWords();
    assert.equal(healthy.t("saveTab"), "Sekmeyi kaydet");
    assert.deepEqual(asked, []);

    const lost = await freshWords("tr");
    await Promise.all([lost.loadWords(), lost.loadWords()]);
    await lost.loadWords();
    assert.deepEqual(asked.sort(), ["en", "tr"]);
  });

  it("stays without text, never with a key, when even the package cannot be read", async () => {
    const words = await freshWords("tr", { file: () => "not json" });
    await words.loadWords();
    assert.equal(words.t("saveTab"), "");
  });

  it("the shipped module does the same", async () => {
    await freshWords("tr-TR");
    await i18n.loadWords();
    assert.equal(i18n.t("saveTab"), catalogs.tr.saveTab.message);
    assert.equal(i18n.t("missingKey"), "");
  });
});
