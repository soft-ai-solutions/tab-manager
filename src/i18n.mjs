// Thin wrapper over the WebExtension i18n API with CLDR plural support.
// Plural messages live under "<key>_<category>" (one, few, many, other, ...);
// "<key>_other" is always present and is the fallback.

function getI18nApi() {
  const api = globalThis.browser ?? globalThis.chrome;
  return api?.i18n;
}

export function uiLocale() {
  try {
    const locale = getI18nApi()?.getUILanguage?.();
    return typeof locale === "string" && locale ? locale : undefined;
  } catch {
    return undefined;
  }
}

function lookup(key, substitutions) {
  try {
    const message = getI18nApi()?.getMessage?.(key, substitutions);
    return typeof message === "string" ? message : "";
  } catch {
    return "";
  }
}

// The browser answers every question about words from one table. Chromium (seen in 159 and 160, so Chrome, Edge and
// Brave too) keeps an empty table for as long as the process lives when it was asked while the extension was being
// installed or updated (extensions/renderer/shared_l10n_map.cc). Then the same files are read from the package.
export const LOCALES = ["de", "en", "es", "fr", "tr"];
let own = null;
let reading = null;

// A working table always holds this entry, in every language.
const hasBrowserWords = () => lookup("@@extension_id") !== "";

async function readCatalog(locale) {
  try {
    const { runtime } = globalThis.browser ?? globalThis.chrome;
    return await (await fetch(runtime.getURL(`_locales/${locale}/messages.json`))).json();
  } catch {
    return {};
  }
}

/** To be awaited before the first word. It does nothing when the browser knows the words. */
export async function loadWords() {
  if (own || hasBrowserWords()) {
    return;
  }
  reading ??= (async () => {
    // The same order as the browser: English, over it the language, over it the language of the region.
    const [language, region = ""] = (uiLocale() ?? "en").split(/[-_]/);
    const wanted = new Set(["en", language, `${language}_${region.toUpperCase()}`]);
    own = Object.assign({}, ...(await Promise.all([...wanted].filter((name) => LOCALES.includes(name)).map(readCatalog))));
  })();
  await reading;
}

function lookupOwn(key, values) {
  if (!own) {
    return "";
  }
  const { message = "", placeholders = {} } = own[key] ?? {};
  return message
    .replace(/\$(\w+)\$/g, (whole, name) => placeholders[name.toLowerCase()]?.content ?? whole)
    .replace(/\$(\d)/g, (_, place) => values[place - 1] ?? "");
}

function toSubstitutions(values) {
  return values.map((value) => String(value));
}

const textOf = (key, values) => lookup(key, values) || lookupOwn(key, values);

/** The text in the language of the browser. Never the name of the key: nobody could read that. */
export function t(key, ...values) {
  return textOf(key, toSubstitutions(values));
}

let pluralRules;
let pluralLocale;
function pluralCategory(count) {
  const locale = uiLocale();
  if (!pluralRules || pluralLocale !== locale) {
    try {
      pluralRules = new Intl.PluralRules(locale);
    } catch {
      pluralRules = new Intl.PluralRules("en");
    }
    pluralLocale = locale;
  }
  return pluralRules.select(count);
}

export function plural(key, count, ...values) {
  const substitutions = toSubstitutions([count, ...values]);
  return textOf(`${key}_${pluralCategory(count)}`, substitutions) || textOf(`${key}_other`, substitutions);
}

let dateFormat;
let dateLocale;
// Building a formatter is slow and formatting is fast: one serves every date in the lists.
function dateTimeFormat() {
  const locale = uiLocale();
  if (!dateFormat || dateLocale !== locale) {
    dateFormat = new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
    });
    dateLocale = locale;
  }
  return dateFormat;
}

export function formatDateTime(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  try {
    return dateTimeFormat().format(date);
  } catch {
    return date.toISOString();
  }
}

// Fills static text: data-i18n (textContent), data-i18n-placeholder,
// data-i18n-aria-label, data-i18n-title and data-i18n-alt.
export function localizeDocument(root = document) {
  const attributes = [
    ["i18nPlaceholder", "placeholder"],
    ["i18nAriaLabel", "aria-label"],
    ["i18nTitle", "title"],
    ["i18nAlt", "alt"],
  ];
  for (const element of root.querySelectorAll(
    "[data-i18n],[data-i18n-placeholder],[data-i18n-aria-label],[data-i18n-title],[data-i18n-alt]",
  )) {
    if (element.dataset.i18n) {
      element.textContent = t(element.dataset.i18n);
    }
    for (const [dataKey, attribute] of attributes) {
      if (element.dataset[dataKey]) {
        element.setAttribute(attribute, t(element.dataset[dataKey]));
      }
    }
  }

  const locale = uiLocale();
  if (locale && root.documentElement) {
    root.documentElement.lang = locale;
    root.documentElement.dir = t("@@bidi_dir") === "rtl" ? "rtl" : "ltr";
  }
}
