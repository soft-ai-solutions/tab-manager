// First paint. The browser shows the popup only after the page's "load" event, so
// that event waits for nothing but this file, i18n.mjs, the style sheet and the icon.
// Everything else is loaded as soon as the popup is on the screen.
import { loadWords, localizeDocument } from "./i18n.mjs";

const OPEN_PANELS_KEY = "openPanels";
const searchInput = document.querySelector("#search-input");

export function readLocalPreference(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeLocalPreference(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function rememberOpenPanels() {
  const open = [...document.querySelectorAll("details[id]")]
    .filter((details) => details.open)
    .map((details) => details.id);
  writeLocalPreference(OPEN_PANELS_KEY, JSON.stringify(open));
}

// True when the popup was opened before in this profile, also with an earlier version.
export function isKnownProfile() {
  return readLocalPreference(OPEN_PANELS_KEY) !== null;
}

function restoreOpenPanels() {
  try {
    const open = JSON.parse(readLocalPreference(OPEN_PANELS_KEY) || "[]");
    for (const details of document.querySelectorAll("details[id]")) {
      details.open = Array.isArray(open) && open.includes(details.id);
    }
  } catch {
    // Damaged state: keep the default (all panels closed).
  }
}

// What the user does before the rest is loaded is kept, never lost.
const early = { button: null, enter: false };

function keepClick(event) {
  early.button = event.target.closest?.("button") ?? early.button;
}

function keepEnter(event) {
  if (event.key === "Enter" && !event.isComposing) {
    early.enter = true;
  }
}

export function takeEarlyInput() {
  document.removeEventListener("click", keepClick, true);
  searchInput.removeEventListener("keydown", keepEnter);
  return early;
}

document.addEventListener("click", keepClick, true);
searchInput.addEventListener("keydown", keepEnter);

await loadWords(); // only waits when the browser has lost the words
localizeDocument(document);
restoreOpenPanels();
searchInput.focus();

function loadRest() {
  void import("./popup.mjs");
}

// One step after the event, so that even asking for the files cannot hold it up.
if (document.readyState === "complete") {
  loadRest();
} else {
  window.addEventListener("load", () => setTimeout(loadRest), { once: true });
}
