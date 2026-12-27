import {
  activateTab,
  closeDuplicateTabs,
  closeTab,
  closeStaleTabs,
  deleteSavedSession,
  findDuplicateGroups,
  findNativeTabGroups,
  findSavedSessionsBySearch,
  findSiteGroups,
  findStaleTabs,
  findTabsBySearch,
  formatDisplayUrl,
  getSavedSessionsReport,
  groupTabsBySite,
  planSiteGrouping,
  restoreSavedSession,
  saveTabSession,
  saveSiteGroupsAsBookmarks,
  summarizeTabs,
  ungroupTabGroup,
} from "./core.mjs";
import {
  readLocalPreference,
  rememberOpenPanels,
  takeEarlyInput,
  writeLocalPreference,
} from "./boot.mjs";
import { formatDateTime, plural, t } from "./i18n.mjs";

const extensionApi = globalThis.browser ?? globalThis.chrome;
const $ = (selector) => document.querySelector(selector);

const searchInput = $("#search-input");
const searchStatus = $("#search-status");
const searchResults = $("#search-results");
const shortcutHint = $("#shortcut-hint");
const tabSummary = $("#tab-summary");
const saveWindowButton = $("#save-window-button");
const savedSessionsPanel = $("#saved-sessions-panel");
const savedSessionsSearchInput = $("#saved-sessions-search");
const savedSessionsStatus = $("#saved-sessions-status");
const savedSessionsResults = $("#saved-sessions-results");
const capturePanel = $("#capture-panel");
const captureFullButton = $("#capture-full-button");
const captureVisibleButton = $("#capture-visible-button");
const captureCancelButton = $("#capture-cancel-button");
const captureProgress = $("#capture-progress");
const captureStatus = $("#capture-status");
const captureResult = $("#capture-result");
const capturePreview = $("#capture-preview");
const captureDetails = $("#capture-details");
const captureSaveButton = $("#capture-save-button");
const capturePdfButton = $("#capture-pdf-button");
const captureCopyButton = $("#capture-copy-button");
const siteScanButton = $("#site-scan-button");
const siteStatus = $("#site-status");
const siteResults = $("#site-results");
const siteExistingHeading = $("#site-existing-heading");
const siteExistingGroups = $("#site-existing-groups");
const siteGroupButton = $("#site-group-button");
const bookmarkSyncToggle = $("#bookmark-sync-toggle");
const bookmarkSyncStatus = $("#bookmark-sync-status");
const bookmarkSyncButton = $("#bookmark-sync-button");
const duplicateScanButton = $("#duplicate-scan-button");
const duplicateStatus = $("#duplicate-status");
const duplicateResults = $("#duplicate-results");
const duplicateCloseButton = $("#duplicate-close-button");
const daysInput = $("#days-input");
const daysError = $("#days-error");
const inactiveScanButton = $("#inactive-scan-button");
const inactiveStatus = $("#inactive-status");
const inactiveResults = $("#inactive-results");
const inactiveCloseButton = $("#inactive-close-button");

const BOOKMARK_SYNC_ENABLED_KEY = "bookmarkSyncEnabled";
const BOOKMARK_FOLDER_ID_KEY = "bookmarkSyncFolderId";
const STALE_DAYS_KEY = "staleDays";
const MAX_SEARCH_RESULTS = 50;
const MAX_DAYS = 3650;
const DELETE_CONFIRM_MS = 4000;
const FEEDBACK_MS = 2200;
const GROUP_COLORS = {
  grey: "#8a8f94",
  blue: "#3b82f6",
  red: "#e5484d",
  yellow: "#e2b203",
  green: "#30a46c",
  pink: "#e93d82",
  purple: "#8e4ec6",
  cyan: "#05a2c2",
  orange: "#f76b15",
};

let lastSiteBookmarkGroups = [];
let savedSessions = [];
let savedInvalidCount = 0;
let windowNumbers = new Map();

say(searchStatus, t("searchKeysHint"));
say(savedSessionsStatus, t("savedLoading"));

// ---------- helpers ----------

function rememberWindows(tabs) {
  const ids = [...new Set(tabs.map((tab) => tab.windowId))]
    .filter(Number.isInteger)
    .sort((left, right) => left - right);
  windowNumbers = new Map(ids.map((id, index) => [id, index + 1]));
}

function windowLabel(windowId) {
  return t("windowLabel", windowNumbers.get(windowId) ?? 1);
}

function tabTitle(tab) {
  return tab.title || t("untitledTab");
}

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) {
    element.className = className;
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

function createButton(className, text, onClick) {
  const button = createElement("button", className, text);
  button.type = "button";
  button.addEventListener("click", onClick);
  return button;
}

const ICON_PATHS = {
  check: "M5 12.5l4.5 4.5L19 7.5",
  alert: "M12 7v6M12 16.6v.1",
  close: "M7 7l10 10M17 7L7 17",
};

function createIcon(name) {
  const namespace = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(namespace, "svg");
  icon.setAttribute("class", `icon icon-${name}`);
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(namespace, "path");
  path.setAttribute("d", ICON_PATHS[name]);
  path.setAttribute("pathLength", "1");
  icon.append(path);
  return icon;
}

// tone: "" (neutral), "success" or "error"; the style sheet adds colour and icon.
function say(element, text, tone = "") {
  element.textContent = text;
  element.dataset.tone = tone;
}

const buttonFeedback = new WeakMap();

// Shows the outcome on the pressed button itself for a moment, then puts its
// own label back. Pressing again while it shows starts the moment over.
function flashButton(button, text, tone = "success") {
  const running = buttonFeedback.get(button);
  clearTimeout(running?.timer);
  const content = running?.content ?? [...button.childNodes];
  button.style.minWidth ||= `${Math.ceil(button.getBoundingClientRect().width)}px`;
  button.classList.remove("is-success", "is-error");
  button.classList.add(`is-${tone}`);
  button.replaceChildren(
    createIcon(tone === "success" ? "check" : "alert"),
    createElement("span", "", text),
  );
  const timer = setTimeout(() => {
    buttonFeedback.delete(button);
    button.classList.remove("is-success", "is-error");
    button.style.minWidth = "";
    button.replaceChildren(...content);
  }, FEEDBACK_MS);
  buttonFeedback.set(button, { content, timer });
}

function joinSentences(parts) {
  return parts.filter(Boolean).join(" ");
}

function showTabSummary(tabs) {
  const summary = summarizeTabs(tabs);
  tabSummary.textContent = `${plural("tabCount", summary.tabs)} · ${plural("windowCount", summary.windows)}`;
}

async function queryAllTabs() {
  const tabs = await extensionApi.tabs.query({});
  rememberWindows(tabs);
  showTabSummary(tabs);
  return tabs;
}

function createUrlLine(url) {
  const line = createElement(
    "span",
    "tab-detail tab-url",
    formatDisplayUrl(url) || t("noAddress"),
  );
  if (url) {
    line.title = url;
  }
  return line;
}

async function showShortcutHint() {
  try {
    const commands = await extensionApi.commands?.getAll?.();
    const command = commands?.find(
      (entry) =>
        entry.name === "_execute_action" ||
        entry.name === "_execute_browser_action",
    );
    if (command?.shortcut) {
      shortcutHint.textContent = `· ${t("shortcutHint", command.shortcut)}`;
      shortcutHint.hidden = false;
    }
  } catch {
    shortcutHint.hidden = true;
  }
}

// ---------- bookmarks ----------

function updateBookmarkSyncButton() {
  bookmarkSyncButton.hidden =
    !bookmarkSyncToggle.checked || lastSiteBookmarkGroups.length === 0;
}

async function restoreBookmarkSyncPreference() {
  const stored = readLocalPreference(BOOKMARK_SYNC_ENABLED_KEY);
  // "pending" covers browsers (Firefox) that close the popup while the
  // permission prompt is open, so the request promise never resolves here.
  if (stored !== "true" && stored !== "pending") {
    return;
  }

  try {
    const granted = await extensionApi.permissions.contains({
      permissions: ["bookmarks"],
    });
    if (granted) {
      bookmarkSyncToggle.checked = true;
      writeLocalPreference(BOOKMARK_SYNC_ENABLED_KEY, "true");
      say(bookmarkSyncStatus, t("bookmarkOn"));
      updateBookmarkSyncButton();
      return;
    }
  } catch {
    say(bookmarkSyncStatus, t("bookmarkPermissionError"), "error");
  }

  bookmarkSyncToggle.checked = false;
  writeLocalPreference(BOOKMARK_SYNC_ENABLED_KEY, "false");
}

async function changeBookmarkSyncPreference() {
  if (!bookmarkSyncToggle.checked) {
    writeLocalPreference(BOOKMARK_SYNC_ENABLED_KEY, "false");
    say(bookmarkSyncStatus, t("bookmarkOffKept"));
    updateBookmarkSyncButton();
    // Give the optional permission back: while the option is off the
    // extension cannot touch bookmarks at all.
    try {
      await extensionApi.permissions.remove({ permissions: ["bookmarks"] });
    } catch {
      // Builds that require the permission up front cannot drop it.
    }
    return;
  }

  writeLocalPreference(BOOKMARK_SYNC_ENABLED_KEY, "pending");
  bookmarkSyncToggle.disabled = true;
  say(bookmarkSyncStatus, t("bookmarkWaiting"));
  try {
    // Must be the first await: permission requests need the user gesture.
    const granted = await extensionApi.permissions.request({
      permissions: ["bookmarks"],
    });
    if (!granted) {
      bookmarkSyncToggle.checked = false;
      writeLocalPreference(BOOKMARK_SYNC_ENABLED_KEY, "false");
      say(bookmarkSyncStatus, t("bookmarkDenied"));
      return;
    }

    writeLocalPreference(BOOKMARK_SYNC_ENABLED_KEY, "true");
    say(
      bookmarkSyncStatus,
      lastSiteBookmarkGroups.length > 0
        ? t("bookmarkOnReady")
        : t("bookmarkOnScanFirst"),
    );
  } catch {
    bookmarkSyncToggle.checked = false;
    writeLocalPreference(BOOKMARK_SYNC_ENABLED_KEY, "false");
    say(bookmarkSyncStatus, t("bookmarkPermissionError"), "error");
  } finally {
    bookmarkSyncToggle.disabled = false;
    updateBookmarkSyncButton();
  }
}

async function mirrorSiteBookmarks() {
  if (
    !bookmarkSyncToggle.checked ||
    readLocalPreference(BOOKMARK_SYNC_ENABLED_KEY) !== "true" ||
    lastSiteBookmarkGroups.length === 0
  ) {
    return;
  }

  bookmarkSyncButton.disabled = true;
  say(bookmarkSyncStatus, t("bookmarkSyncing"));
  const folderTitle = t("bookmarkFolderTitle");
  try {
    const result = await saveSiteGroupsAsBookmarks(
      extensionApi.bookmarks,
      lastSiteBookmarkGroups,
      readLocalPreference(BOOKMARK_FOLDER_ID_KEY),
      { folderTitle },
    );
    if (result.folderId) {
      writeLocalPreference(BOOKMARK_FOLDER_ID_KEY, result.folderId);
    }

    const parts = [];
    if (result.bookmarksCreated > 0) {
      parts.push(plural("bookmarksCreated", result.bookmarksCreated));
    }
    if (result.bookmarksUpdated > 0) {
      parts.push(plural("bookmarksUpdated", result.bookmarksUpdated));
    }
    if (result.skipped > 0) {
      parts.push(plural("bookmarksSkipped", result.skipped));
    }
    say(
      bookmarkSyncStatus,
      parts.length > 0
        ? t("bookmarksDoneIn", parts.join("; "), folderTitle)
        : t("bookmarksUpToDate"),
      "success",
    );
    if (result.bookmarksCreated + result.bookmarksUpdated > 0) {
      flashButton(bookmarkSyncButton, t("feedbackCopied"));
    }
  } catch {
    say(bookmarkSyncStatus, t("bookmarksFailed"), "error");
  } finally {
    bookmarkSyncButton.disabled = false;
  }
}

// ---------- saved sessions ----------

function savedStatusText(sessions, matchingCount, query) {
  const invalid =
    savedInvalidCount > 0 ? plural("savedInvalid", savedInvalidCount) : "";
  if (sessions.length === 0) {
    return joinSentences([t("savedEmpty"), invalid]);
  }
  if (query.trim()) {
    return matchingCount > 0
      ? plural("savedMatches", matchingCount)
      : t("savedNoMatches");
  }
  return joinSentences([plural("savedCount", sessions.length), invalid]);
}

function renderSavedSessions(sessions) {
  savedSessions = sessions;
  const query = savedSessionsSearchInput.value;
  const matchingSessions = findSavedSessionsBySearch(sessions, query);
  savedSessionsResults.replaceChildren();

  for (const session of matchingSessions) {
    const item = createElement("li");
    const title = createElement("strong", "group-title", session.title);
    const detail = createElement(
      "span",
      "tab-detail",
      [
        session.kind === "group" ? t("kindGroup") : t("kindTab"),
        plural("tabCount", session.tabs.length),
        formatDateTime(session.createdAt),
      ].join(" · "),
    );
    const actions = createElement("div", "saved-session-actions");
    const restoreButton = createButton(
      "primary-button inline-button",
      plural("openTabs", session.tabs.length),
      () => restoreSessionFromPopup(session, restoreButton),
    );
    const deleteButton = createButton(
      "secondary-button inline-button",
      t("deleteSaved"),
      () => removeSavedSessionFromPopup(session, deleteButton),
    );
    actions.append(restoreButton, deleteButton);
    item.append(title, detail, actions);
    savedSessionsResults.append(item);
  }

  savedSessionsResults.hidden = matchingSessions.length === 0;
  say(
    savedSessionsStatus,
    savedStatusText(sessions, matchingSessions.length, query),
  );
}

async function refreshSavedSessions() {
  try {
    const report = await getSavedSessionsReport(extensionApi.storage);
    savedInvalidCount = report.invalid;
    renderSavedSessions(report.sessions);
    return true;
  } catch {
    savedSessionsResults.replaceChildren();
    savedSessionsResults.hidden = true;
    say(savedSessionsStatus, t("savedReadError"), "error");
    return false;
  }
}

async function saveSessionFromPopup(session, button) {
  savedSessionsPanel.open = true;
  savedSessionsSearchInput.value = "";
  button.disabled = true;
  say(savedSessionsStatus, t("saving"));
  try {
    const result = await saveTabSession(extensionApi.storage, {
      ...session,
      fallbackGroupTitle: t("unnamedGroup"),
    });
    const refreshed = await refreshSavedSessions();
    say(
      savedSessionsStatus,
      joinSentences([
        session.kind === "group"
          ? plural("savedGroupDone", result.savedCount)
          : t("savedTabDone"),
        result.skippedCount > 0
          ? plural("skippedUnsafe", result.skippedCount)
          : "",
        refreshed ? "" : t("saveListStale"),
      ]),
      "success",
    );
    flashButton(button, t("feedbackSaved"));
    savedSessionsPanel.scrollIntoView({ block: "nearest" });
  } catch {
    say(savedSessionsStatus, t("saveFailed"), "error");
    flashButton(button, t("feedbackSaveFailed"), "error");
  } finally {
    button.disabled = false;
  }
}

function createTabSaveButton(tab) {
  const button = createButton("secondary-button inline-button", t("saveTab"));
  button.setAttribute("aria-label", t("saveTabLabel", tabTitle(tab)));
  button.addEventListener("click", () =>
    saveSessionFromPopup(
      { kind: "tab", title: tab.title || tab.url || "", tabs: [tab] },
      button,
    ),
  );
  return button;
}

async function restoreSessionFromPopup(session, button) {
  button.disabled = true;
  say(savedSessionsStatus, t("restoring"));
  try {
    const result = await restoreSavedSession(
      extensionApi.storage,
      extensionApi.tabs,
      extensionApi.tabGroups,
      session.id,
    );
    say(
      savedSessionsStatus,
      joinSentences([
        plural("restoredOpened", result.opened),
        result.failed > 0 ? plural("restoredFailed", result.failed) : "",
        result.groupFailed
          ? t("restoredGroupFailed")
          : result.renameFailed
            ? t("restoredRenameFailed")
            : result.grouped
              ? t("restoredGrouped")
              : "",
      ]),
      result.failed > 0 || result.groupFailed || result.renameFailed
        ? "error"
        : "success",
    );
  } catch {
    say(savedSessionsStatus, t("restoreError"), "error");
  } finally {
    button.disabled = false;
  }
}

async function removeSavedSessionFromPopup(session, button) {
  // Two-step delete without a modal dialog: the first press arms the button.
  if (button.dataset.confirming !== "true") {
    button.dataset.confirming = "true";
    button.classList.add("confirming");
    button.textContent = t("deleteConfirm");
    const timer = setTimeout(() => {
      button.dataset.confirming = "false";
      button.classList.remove("confirming");
      button.textContent = t("deleteSaved");
    }, DELETE_CONFIRM_MS);
    button.dataset.timer = String(timer);
    return;
  }

  clearTimeout(Number(button.dataset.timer));
  button.disabled = true;
  try {
    const deleted = await deleteSavedSession(extensionApi.storage, session.id);
    await refreshSavedSessions();
    say(
      savedSessionsStatus,
      deleted ? t("deleted") : t("deleteMissing"),
      deleted ? "success" : "",
    );
  } catch {
    say(savedSessionsStatus, t("deleteFailed"), "error");
    button.disabled = false;
  }
}

// ---------- screenshot ----------

let captureAbort = null;
let capturedImage = null;
let captureTools = null;

// Only people who take a screenshot wait for its code.
function loadCaptureTools() {
  captureTools ??= Promise.all([
    import("./capture.mjs"),
    import("./pdf.mjs"),
  ]).then(([capture, pdf]) => ({ ...capture, ...pdf }));
  return captureTools;
}

function setCaptureBusy(isBusy) {
  captureFullButton.disabled = isBusy;
  captureVisibleButton.disabled = isBusy;
  capturePdfButton.disabled = isBusy;
  if (!isBusy) {
    captureProgress.hidden = true;
    captureCancelButton.hidden = true;
  }
}

function showCaptureProgress(fraction) {
  const percent = String(Math.round(fraction * 100));
  captureProgress.setAttribute("aria-valuenow", percent);
  captureProgress.style.setProperty("--done", `${percent}%`);
}

function clearCapturedImage() {
  captureResult.hidden = true;
  capturePreview.removeAttribute("src");
  if (capturedImage) {
    URL.revokeObjectURL(capturedImage.url);
    if (capturedImage.pdfUrl) {
      URL.revokeObjectURL(capturedImage.pdfUrl);
    }
    capturedImage = null;
  }
}

async function showCapturedImage({ blob, picture, reduced = false }, tab) {
  const { captureFileName, describeScreen } = await loadCaptureTools();
  const url = URL.createObjectURL(blob);
  const date = new Date();
  capturedImage = {
    blob,
    url,
    picture,
    date,
    title: tab.title || tab.url || "",
    name: captureFileName(tab.url, date),
    pdfName: captureFileName(tab.url, date, "pdf"),
    pdfUrl: "",
  };
  capturePreview.src = url;
  await capturePreview.decode();
  captureDetails.textContent = t(
    "captureDetails",
    capturePreview.naturalWidth,
    capturePreview.naturalHeight,
  );
  capturedImage.picture ??= describeScreen({
    shot: url,
    width: capturePreview.naturalWidth / devicePixelRatio,
    height: capturePreview.naturalHeight / devicePixelRatio,
  });
  captureResult.hidden = false;
  capturePdfButton.disabled = false;
  (reduced ? capturePdfButton : captureSaveButton).focus();
}

async function takeFullPage(tab) {
  const { canvasToBlob, captureFullPage, composeImage, describePicture } =
    await loadCaptureTools();
  captureAbort = new AbortController();
  say(captureStatus, t("captureWorking"));
  showCaptureProgress(0);
  captureProgress.hidden = false;
  captureCancelButton.hidden = false;
  const capture = await captureFullPage({
    tabs: extensionApi.tabs,
    scripting: extensionApi.scripting,
    tab,
    signal: captureAbort.signal,
    onProgress: showCaptureProgress,
  });
  captureCancelButton.hidden = true;
  say(captureStatus, t("captureJoining"));
  const picture = describePicture(capture);
  const { canvas, reduced } = await composeImage(picture);
  const blob = await canvasToBlob(canvas);
  return { blob, picture, reduced, truncated: capture.truncated };
}

async function takeVisibleArea(tab) {
  const { captureVisibleArea, dataUrlToBlob } = await loadCaptureTools();
  say(captureStatus, t("captureWorking"));
  const blob = dataUrlToBlob(
    await captureVisibleArea({ tabs: extensionApi.tabs, tab }),
  );
  return { blob, truncated: false };
}

function captureErrorText(error, isFullPage) {
  switch (error?.code) {
    case "cancelled":
      return t("captureCancelled");
    case "changed":
      return t("captureChanged");
    case "restricted":
      return isFullPage ? t("captureRestricted") : t("captureFailed");
    default:
      return t("captureFailed");
  }
}

async function runCapture(isFullPage) {
  setCaptureBusy(true);
  clearCapturedImage();
  try {
    const { findCaptureTab } = await loadCaptureTools();
    const tab = await findCaptureTab(extensionApi.tabs);
    const result = isFullPage
      ? await takeFullPage(tab)
      : await takeVisibleArea(tab);
    await showCapturedImage(result, tab);
    say(
      captureStatus,
      result.truncated
        ? t("captureTruncated")
        : t(result.reduced ? "captureReduced" : "captureDone"),
      "success",
    );
  } catch (error) {
    clearCapturedImage();
    say(
      captureStatus,
      captureErrorText(error, isFullPage),
      error?.code === "cancelled" ? "" : "error",
    );
  } finally {
    captureAbort = null;
    setCaptureBusy(false);
  }
}

function cancelCapture() {
  captureAbort?.abort();
  captureCancelButton.hidden = true;
}

function downloadFile(url, name, button) {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  say(captureStatus, t("captureSaved", name), "success");
  flashButton(button, t("feedbackDownloading"));
}

function saveCapturedImage() {
  if (capturedImage) {
    downloadFile(capturedImage.url, capturedImage.name, captureSaveButton);
  }
}

async function saveCapturedPdf() {
  if (!capturedImage) {
    return;
  }
  const image = capturedImage;
  if (!image.pdfUrl) {
    setCaptureBusy(true);
    capturePdfButton.setAttribute("aria-busy", "true");
    say(captureStatus, t("capturePdfWorking"));
    showCaptureProgress(0);
    captureProgress.hidden = false;
    try {
      const { buildPdf } = await loadCaptureTools();
      const { blob } = await buildPdf(image.picture, {
        title: image.title,
        date: image.date,
        onProgress: showCaptureProgress,
      });
      image.pdfUrl = URL.createObjectURL(blob);
    } catch {
      say(captureStatus, t("capturePdfFailed"), "error");
      flashButton(capturePdfButton, t("feedbackSaveFailed"), "error");
      return;
    } finally {
      setCaptureBusy(false);
      capturePdfButton.removeAttribute("aria-busy");
      capturePdfButton.focus();
    }
  }
  downloadFile(image.pdfUrl, image.pdfName, capturePdfButton);
}

async function copyCapturedImage() {
  if (!capturedImage) {
    return;
  }
  try {
    await navigator.clipboard.write([
      new ClipboardItem({ "image/png": capturedImage.blob }),
    ]);
    say(captureStatus, t("captureCopied"), "success");
    flashButton(captureCopyButton, t("feedbackCopied"));
  } catch {
    say(captureStatus, t("captureCopyFailed"), "error");
    flashButton(captureCopyButton, t("feedbackCopyFailed"), "error");
  }
}

// ---------- search ----------

async function openTab(tabId) {
  try {
    const result = await activateTab(
      extensionApi.tabs,
      extensionApi.windows,
      tabId,
    );
    if (!result.windowFocused) {
      say(searchStatus, t("activateFocusFailed"), "error");
      return;
    }
    window.close();
  } catch {
    say(searchStatus, t("activateFailed"), "error");
  }
}

let searchTimer;
let searchRequest = 0;
let firstSearchMatchId = null;

function scheduleSearch() {
  const request = ++searchRequest;
  clearTimeout(searchTimer);
  firstSearchMatchId = null;

  const query = searchInput.value.trim();
  if (!query) {
    searchResults.replaceChildren();
    searchResults.hidden = true;
    say(searchStatus, t("searchKeysHint"));
    return;
  }

  say(searchStatus, t("searchBusy"));
  searchTimer = setTimeout(() => renderSearch(request, query), 100);
}

async function renderSearch(request, query) {
  try {
    const tabs = await queryAllTabs();
    if (request !== searchRequest) {
      return;
    }

    const matches = findTabsBySearch(tabs, query);
    const visibleMatches = matches.slice(0, MAX_SEARCH_RESULTS);
    firstSearchMatchId = visibleMatches[0]?.id ?? null;
    searchResults.replaceChildren();
    for (const tab of visibleMatches) {
      const item = createElement("li");
      const row = createElement("div", "tab-result-row");
      const button = createButton("tab-result", undefined, () =>
        openTab(tab.id),
      );
      button.dataset.tabId = String(tab.id);
      button.append(
        createElement("strong", "tab-title", tabTitle(tab)),
        createUrlLine(tab.url),
      );
      const actions = createElement("div", "result-actions");
      const closeButton = createButton("icon-button", undefined, () =>
        closeTabFromSearch(tab.id),
      );
      closeButton.append(createIcon("close"));
      closeButton.setAttribute("aria-label", t("closeTabLabel", tabTitle(tab)));
      closeButton.title = t("closeTabLabel", tabTitle(tab));
      actions.append(createTabSaveButton(tab), closeButton);
      row.append(button, actions);
      item.append(row);
      searchResults.append(item);
    }

    searchResults.hidden = visibleMatches.length === 0;
    say(
      searchStatus,
      matches.length === 0
        ? t("searchNoMatches")
        : matches.length > MAX_SEARCH_RESULTS
        ? t("searchTruncated", matches.length, MAX_SEARCH_RESULTS)
        : plural("searchMatches", matches.length),
    );
  } catch {
    if (request === searchRequest) {
      say(searchStatus, t("tabsReadError"), "error");
    }
  }
}

async function closeTabFromSearch(tabId) {
  const buttons = [...searchResults.querySelectorAll(".tab-result")];
  const index = buttons.findIndex(
    (button) => button.dataset.tabId === String(tabId),
  );
  const closed = await closeTab(extensionApi.tabs, tabId).catch(() => false);
  clearTimeout(searchTimer);
  await renderSearch(++searchRequest, searchInput.value.trim());
  const remaining = [...searchResults.querySelectorAll(".tab-result")];
  if (remaining.length > 0) {
    remaining[Math.min(Math.max(index, 0), remaining.length - 1)].focus();
  } else {
    searchInput.focus();
  }
  const outcome = closed ? t("tabClosed") : t("tabCloseFailed");
  say(
    searchStatus,
    `${outcome} ${searchStatus.textContent}`,
    closed ? "success" : "error",
  );
}

async function openFirstMatch() {
  const query = searchInput.value.trim();
  if (firstSearchMatchId === null && query) {
    // Enter came before the delayed search ran: search now.
    clearTimeout(searchTimer);
    const request = ++searchRequest;
    await renderSearch(request, query);
    if (request !== searchRequest) {
      return;
    }
  }
  if (firstSearchMatchId !== null) {
    await openTab(firstSearchMatchId);
  }
}

function handleSearchKeys(event) {
  if (event.key === "Enter" && !event.isComposing) {
    event.preventDefault();
    void openFirstMatch();
  } else if (event.key === "ArrowDown") {
    const first = searchResults.querySelector(".tab-result");
    if (first) {
      event.preventDefault();
      first.focus();
    }
  }
}

function handleResultKeys(event) {
  const buttons = [...searchResults.querySelectorAll(".tab-result")];
  const index = buttons.indexOf(document.activeElement);
  if (index === -1) {
    return;
  }
  if (event.key === "Delete" || event.key === "Backspace") {
    event.preventDefault();
    closeTabFromSearch(Number(buttons[index].dataset.tabId));
    return;
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
    return;
  }
  event.preventDefault();
  if (event.key === "ArrowDown") {
    buttons[Math.min(index + 1, buttons.length - 1)].focus();
  } else if (index === 0) {
    searchInput.focus();
  } else {
    buttons[index - 1].focus();
  }
}

// ---------- site groups ----------

function renderSiteGroups(groups) {
  siteResults.replaceChildren();
  for (const group of groups) {
    const item = createElement("li");
    const examples = group.tabs
      .slice(0, 3)
      .map((tab) => tab.title || tab.url)
      .join(" · ");
    const saveButton = createButton(
      "secondary-button inline-button",
      t("saveGroup"),
    );
    saveButton.setAttribute("aria-label", t("saveGroupLabel", group.site));
    saveButton.addEventListener("click", () =>
      saveSessionFromPopup(
        { kind: "group", title: group.site, color: "blue", tabs: group.tabs },
        saveButton,
      ),
    );
    item.append(
      createElement("strong", "group-title", group.site),
      createElement(
        "span",
        "tab-detail",
        `${plural("tabCount", group.tabs.length)} · ${windowLabel(group.windowId)}`,
      ),
      createElement("span", "tab-detail", examples),
    );
    if (group.mergeGroupIds?.length > 0) {
      item.append(
        createElement(
          "span",
          "tab-detail",
          plural("siteMergesGroups", group.mergeGroupIds.length + 1),
        ),
      );
    } else if (Number.isInteger(group.groupId)) {
      item.append(createElement("span", "tab-detail", t("siteJoinsExisting")));
    }
    item.append(saveButton);
    siteResults.append(item);
  }
  siteResults.hidden = groups.length === 0;
}

async function readGroupDetails() {
  const details = new Map();
  if (typeof extensionApi.tabGroups?.query !== "function") {
    return details;
  }
  try {
    for (const group of await extensionApi.tabGroups.query({})) {
      details.set(group.id, group);
    }
  } catch {
    details.clear();
  }
  return details;
}

function renderNativeGroups(groups, details) {
  siteExistingGroups.replaceChildren();
  for (const group of groups) {
    const info = details.get(group.groupId);
    const name = info?.title?.trim() || t("unnamedGroup");
    const color = typeof info?.color === "string" ? info.color : "grey";
    const item = createElement("li");
    const title = createElement("strong", "group-title");
    const dot = createElement("span", "group-dot");
    dot.style.setProperty("--dot", GROUP_COLORS[color] || GROUP_COLORS.grey);
    dot.setAttribute("aria-hidden", "true");
    title.append(dot, document.createTextNode(name));

    const actions = createElement("div", "group-actions");
    const saveButton = createButton(
      "secondary-button inline-button",
      t("saveGroup"),
    );
    saveButton.setAttribute("aria-label", t("saveGroupLabel", name));
    saveButton.addEventListener("click", () =>
      saveSessionFromPopup(
        { kind: "group", title: name, color, tabs: group.tabs },
        saveButton,
      ),
    );
    const ungroupButton = createButton(
      "secondary-button inline-button",
      t("ungroupButton"),
    );
    ungroupButton.addEventListener("click", () =>
      ungroupNativeGroup(group.groupId, ungroupButton),
    );
    actions.append(saveButton, ungroupButton);
    item.append(
      title,
      createElement(
        "span",
        "tab-detail",
        `${plural("tabCount", group.tabs.length)} · ${windowLabel(group.windowId)}`,
      ),
      actions,
    );
    siteExistingGroups.append(item);
  }
  siteExistingGroups.hidden = groups.length === 0;
  siteExistingHeading.hidden = groups.length === 0;
}

async function renderAllGroups(tabs) {
  const details = await readGroupDetails();
  const candidates = planSiteGrouping(tabs, details);
  lastSiteBookmarkGroups = findSiteGroups(tabs, { includeGrouped: true });
  renderSiteGroups(candidates);
  renderNativeGroups(findNativeTabGroups(tabs), details);
  updateBookmarkSyncButton();
  return candidates;
}

function showSiteGroupButton(candidates, retry) {
  siteGroupButton.hidden = candidates.length === 0;
  if (candidates.length > 0) {
    siteGroupButton.textContent = plural(
      retry ? "siteRetryButton" : "siteCreateButton",
      candidates.length,
    );
  }
}

async function scanSites() {
  siteScanButton.disabled = true;
  siteGroupButton.hidden = true;
  say(siteStatus, t("siteScanning"));

  try {
    const candidates = await renderAllGroups(await queryAllTabs());
    say(
      siteStatus,
      candidates.length > 0
        ? plural("siteCandidates", candidates.length)
        : t("siteNone"),
    );
    showSiteGroupButton(candidates, false);
    if (bookmarkSyncToggle.checked && lastSiteBookmarkGroups.length > 0) {
      say(bookmarkSyncStatus, t("bookmarkOnReady"));
    }
  } catch {
    say(siteStatus, t("tabsReadError"), "error");
  } finally {
    siteScanButton.disabled = false;
  }
}

async function ungroupNativeGroup(groupId, button) {
  button.disabled = true;
  say(siteStatus, t("ungrouping"));

  try {
    const result = await ungroupTabGroup(extensionApi.tabs, groupId);
    if (!result.supported) {
      say(siteStatus, t("ungroupUnsupported"), "error");
      return;
    }

    const candidates = await renderAllGroups(await queryAllTabs());
    showSiteGroupButton(candidates, false);
    say(
      siteStatus,
      joinSentences([
        plural("ungrouped", result.ungrouped),
        result.remaining.length > 0
          ? plural("ungroupRemaining", result.remaining.length)
          : "",
      ]),
      result.remaining.length > 0 ? "error" : "success",
    );
  } catch {
    say(siteStatus, t("ungroupError"), "error");
  } finally {
    button.disabled = false;
  }
}

async function createSiteGroups() {
  siteGroupButton.disabled = true;
  siteScanButton.disabled = true;
  say(siteStatus, t("siteCreating"));

  try {
    const result = await groupTabsBySite(
      extensionApi.tabs,
      extensionApi.tabGroups,
    );
    if (!result.supported) {
      say(siteStatus, t("siteGroupsUnsupported"), "error");
      siteGroupButton.hidden = true;
      return;
    }

    const remaining = await renderAllGroups(await queryAllTabs());
    showSiteGroupButton(remaining, true);
    say(
      siteStatus,
      joinSentences([
        result.created > 0 || (result.joined === 0 && result.merged === 0)
          ? plural("siteCreated", result.created)
          : "",
        result.joined > 0 ? plural("siteJoined", result.joined) : "",
        result.merged > 0 ? plural("siteMerged", result.merged) : "",
        result.failed > 0 ? plural("siteCreateFailed", result.failed) : "",
        result.renameFailed > 0
          ? plural("siteRenameFailed", result.renameFailed)
          : "",
        remaining.length > 0 ? plural("siteRemaining", remaining.length) : "",
      ]),
      result.failed > 0 || result.renameFailed > 0 ? "error" : "success",
    );

    if (bookmarkSyncToggle.checked && lastSiteBookmarkGroups.length > 0) {
      await mirrorSiteBookmarks();
    }
  } catch {
    say(siteStatus, t("siteGroupError"), "error");
  } finally {
    siteGroupButton.disabled = false;
    siteScanButton.disabled = false;
  }
}

// ---------- duplicates ----------

function countDuplicateCandidates(groups) {
  return groups.reduce((count, group) => count + group.duplicates.length, 0);
}

function renderDuplicateGroups(groups) {
  duplicateResults.replaceChildren();
  for (const group of groups) {
    const item = createElement("li");
    item.append(
      createElement(
        "strong",
        "group-title",
        plural("dupGroupTitle", group.duplicates.length),
      ),
      createElement("span", "tab-detail", group.key),
    );

    for (const tab of group.tabs) {
      const label =
        tab.id === group.keeper.id
          ? t("dupKeep")
          : group.duplicates.some((duplicate) => duplicate.id === tab.id)
            ? t("dupClosable")
            : t("dupProtected");
      const row = createElement("div", "tab-result-row");
      row.append(
        createElement("span", "tab-detail", `${label}: ${tabTitle(tab)}`),
        createTabSaveButton(tab),
      );
      item.append(row);
    }
    duplicateResults.append(item);
  }
  duplicateResults.hidden = groups.length === 0;
}

async function scanDuplicates() {
  duplicateScanButton.disabled = true;
  duplicateCloseButton.hidden = true;
  say(duplicateStatus, t("dupScanning"));

  try {
    const groups = findDuplicateGroups(await queryAllTabs());
    const closeable = countDuplicateCandidates(groups);
    renderDuplicateGroups(groups);
    say(
      duplicateStatus,
      closeable > 0
        ? plural("dupFound", closeable)
        : groups.length > 0
        ? t("dupProtectedOnly")
        : t("dupNone"),
    );
    if (closeable > 0) {
      duplicateCloseButton.textContent = plural("dupCloseButton", closeable);
      duplicateCloseButton.hidden = false;
    }
  } catch {
    duplicateResults.replaceChildren();
    duplicateResults.hidden = true;
    say(duplicateStatus, t("tabsReadError"), "error");
  } finally {
    duplicateScanButton.disabled = false;
  }
}

function closeSummary(result, remainingCount) {
  if (result.leftOpen > 0) {
    return joinSentences([
      plural("closed", result.closed),
      plural("stillOpen", result.leftOpen),
    ]);
  }
  if (result.closed > 0) {
    return plural("closedVerified", result.closed);
  }
  return remainingCount > 0
    ? plural("stillOpen", remainingCount)
    : t("nothingLeftToClose");
}

function closeTone(result, remainingCount) {
  if (result.leftOpen > 0 || (result.closed === 0 && remainingCount > 0)) {
    return "error";
  }
  return result.closed > 0 ? "success" : "";
}

async function closeDuplicates() {
  duplicateCloseButton.disabled = true;
  duplicateScanButton.disabled = true;
  duplicateCloseButton.hidden = true;
  say(duplicateStatus, t("dupClosing"));

  try {
    const result = await closeDuplicateTabs(extensionApi.tabs);
    renderDuplicateGroups(result.remaining);
    const remaining = countDuplicateCandidates(result.remaining);
    if (remaining > 0) {
      duplicateCloseButton.textContent = plural("dupRetryButton", remaining);
      duplicateCloseButton.hidden = false;
    }
    say(
      duplicateStatus,
      closeSummary(result, remaining),
      closeTone(result, remaining),
    );
  } catch {
    say(duplicateStatus, t("closeVerifyError"), "error");
  } finally {
    duplicateCloseButton.disabled = false;
    duplicateScanButton.disabled = false;
  }
}

// ---------- inactive tabs ----------

function setDaysError(message) {
  daysError.textContent = message;
  daysError.hidden = !message;
  if (message) {
    daysInput.setAttribute("aria-invalid", "true");
  } else {
    daysInput.removeAttribute("aria-invalid");
  }
}

function getDays() {
  const days = daysInput.valueAsNumber;
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
    setDaysError(t("daysInvalid", MAX_DAYS));
    daysInput.focus();
    return null;
  }
  setDaysError("");
  return days;
}

function renderInactiveTabs(tabs) {
  inactiveResults.replaceChildren();
  for (const tab of tabs) {
    const item = createElement("li");
    const row = createElement("div", "tab-result-row");
    const details = createElement("div", "stack");
    const time = createElement(
      "time",
      "tab-detail",
      t("lastUsed", formatDateTime(tab.lastAccessed)),
    );
    time.dateTime = new Date(tab.lastAccessed).toISOString();
    details.append(
      createElement("strong", "tab-title", tabTitle(tab)),
      createUrlLine(tab.url),
      time,
    );
    row.append(details, createTabSaveButton(tab));
    item.append(row);
    inactiveResults.append(item);
  }
  inactiveResults.hidden = tabs.length === 0;
}

async function scanInactiveTabs() {
  const days = getDays();
  if (days === null) {
    return;
  }

  inactiveScanButton.disabled = true;
  inactiveCloseButton.hidden = true;
  say(inactiveStatus, t("staleScanning"));
  try {
    const tabs = await queryAllTabs();
    const candidates = findStaleTabs(tabs, {
      now: Date.now(),
      days,
      extensionId: extensionApi.runtime.id,
    });
    const unknownCount = tabs.filter(
      (tab) => tab.active === false && !Number.isFinite(tab.lastAccessed),
    ).length;
    renderInactiveTabs(candidates);
    say(
      inactiveStatus,
      joinSentences([
        candidates.length > 0
          ? plural("staleFound", candidates.length)
          : plural("staleNone", days),
        unknownCount > 0 ? plural("staleUnknownKept", unknownCount) : "",
      ]),
    );
    if (candidates.length > 0) {
      inactiveCloseButton.textContent = plural(
        "staleCloseButton",
        candidates.length,
      );
      inactiveCloseButton.hidden = false;
    }
  } catch {
    inactiveResults.replaceChildren();
    inactiveResults.hidden = true;
    say(inactiveStatus, t("tabsReadError"), "error");
  } finally {
    inactiveScanButton.disabled = false;
  }
}

async function closeInactiveTabs() {
  const days = getDays();
  if (days === null) {
    return;
  }

  inactiveScanButton.disabled = true;
  inactiveCloseButton.disabled = true;
  inactiveCloseButton.hidden = true;
  say(inactiveStatus, t("staleClosing"));
  try {
    const result = await closeStaleTabs(extensionApi.tabs, {
      days,
      extensionId: extensionApi.runtime.id,
    });
    renderInactiveTabs(result.remaining);
    if (result.remaining.length > 0) {
      inactiveCloseButton.textContent = plural(
        "staleRetryButton",
        result.remaining.length,
      );
      inactiveCloseButton.hidden = false;
    }
    say(
      inactiveStatus,
      closeSummary(result, result.remaining.length),
      closeTone(result, result.remaining.length),
    );
  } catch {
    say(inactiveStatus, t("closeVerifyError"), "error");
  } finally {
    inactiveScanButton.disabled = false;
    inactiveCloseButton.disabled = false;
  }
}

// ---------- save window ----------

async function saveCurrentWindow() {
  try {
    const tabs = await extensionApi.tabs.query({ currentWindow: true });
    await saveSessionFromPopup(
      {
        kind: "group",
        title: t("savedWindowTitle", formatDateTime(Date.now())),
        color: "grey",
        tabs,
      },
      saveWindowButton,
    );
  } catch {
    say(savedSessionsStatus, t("saveFailed"), "error");
  }
}

// ---------- remembered view state (this browser profile, best effort) ----------

function restoreDays() {
  const days = Number(readLocalPreference(STALE_DAYS_KEY));
  if (Number.isInteger(days) && days >= 1 && days <= MAX_DAYS) {
    daysInput.value = String(days);
  }
}

// ---------- wiring ----------

searchInput.addEventListener("input", scheduleSearch);
searchInput.addEventListener("keydown", handleSearchKeys);
searchResults.addEventListener("keydown", handleResultKeys);
savedSessionsSearchInput.addEventListener("input", () =>
  renderSavedSessions(savedSessions),
);
bookmarkSyncToggle.addEventListener("change", changeBookmarkSyncPreference);
saveWindowButton.addEventListener("click", saveCurrentWindow);
for (const details of document.querySelectorAll("details[id]")) {
  details.addEventListener("toggle", rememberOpenPanels);
}
capturePanel.addEventListener("toggle", () => void loadCaptureTools());
// The popup can close before a queued "toggle" event runs: save once more on the way out.
window.addEventListener("pagehide", rememberOpenPanels);
captureFullButton.addEventListener("click", () => runCapture(true));
captureVisibleButton.addEventListener("click", () => runCapture(false));
captureCancelButton.addEventListener("click", cancelCapture);
captureSaveButton.addEventListener("click", saveCapturedImage);
capturePdfButton.addEventListener("click", saveCapturedPdf);
captureCopyButton.addEventListener("click", copyCapturedImage);
bookmarkSyncButton.addEventListener("click", mirrorSiteBookmarks);
siteScanButton.addEventListener("click", scanSites);
siteGroupButton.addEventListener("click", createSiteGroups);
duplicateScanButton.addEventListener("click", scanDuplicates);
duplicateCloseButton.addEventListener("click", closeDuplicates);
inactiveScanButton.addEventListener("click", scanInactiveTabs);
inactiveCloseButton.addEventListener("click", closeInactiveTabs);
daysInput.addEventListener("input", () => {
  setDaysError("");
  const days = daysInput.valueAsNumber;
  if (Number.isInteger(days) && days >= 1 && days <= MAX_DAYS) {
    writeLocalPreference(STALE_DAYS_KEY, String(days));
  }
  inactiveResults.replaceChildren();
  inactiveResults.hidden = true;
  inactiveCloseButton.hidden = true;
  say(inactiveStatus, t("staleThresholdChanged"));
});
daysInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    scanInactiveTabs();
  }
});

document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    searchInput.focus();
    searchInput.select();
  }
});

restoreDays();
void queryAllTabs().catch(() => {
  tabSummary.textContent = "";
});
void showShortcutHint();
void restoreBookmarkSyncPreference();
void refreshSavedSessions();
if (capturePanel.open) {
  void loadCaptureTools();
}

// What was typed or pressed while this file was still loading.
const early = takeEarlyInput();
if (searchInput.value) {
  scheduleSearch();
}
if (early.enter) {
  void openFirstMatch();
}
early.button?.click();
