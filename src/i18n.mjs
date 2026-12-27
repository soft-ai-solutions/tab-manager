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

function toSubstitutions(values) {
  return values.map((value) => String(value));
}

export function t(key, ...values) {
  return lookup(key, toSubstitutions(values)) || key;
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
  return (
    lookup(`${key}_${pluralCategory(count)}`, substitutions) ||
    lookup(`${key}_other`, substitutions) ||
    key
  );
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
