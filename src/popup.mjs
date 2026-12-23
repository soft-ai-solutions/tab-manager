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
  canvasToBlob,
  captureFileName,
  captureFullPage,
  captureVisibleArea,
  composeImage,
  dataUrlToBlob,
  describePicture,
  describeScreen,
  findCaptureTab,
} from "./capture.mjs";
import { buildPdf } from "./pdf.mjs";
import { formatDateTime, localizeDocument, plural, t } from "./i18n.mjs";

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
const OPEN_PANELS_KEY = "openPanels";
const STALE_DAYS_KEY = "staleDays";
const MAX_SEARCH_RESULTS = 50;
const MAX_DAYS = 3650;
const DELETE_CONFIRM_MS = 4000;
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

localizeDocument(document);
searchStatus.textContent = t("searchKeysHint");
savedSessionsStatus.textContent = t("savedLoading");

// ---------- helpers ----------

function readLocalPreference(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocalPreference(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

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
      bookmarkSyncStatus.textContent = t("bookmarkOn");
      updateBookmarkSyncButton();
      return;
    }
  } catch {
    bookmarkSyncStatus.textContent = t("bookmarkPermissionError");
  }

  bookmarkSyncToggle.checked = false;
  writeLocalPreference(BOOKMARK_SYNC_ENABLED_KEY, "false");
}

async function changeBookmarkSyncPreference() {
  if (!bookmarkSyncToggle.checked) {
    writeLocalPreference(BOOKMARK_SYNC_ENABLED_KEY, "false");
    bookmarkSyncStatus.textContent = t("bookmarkOffKept");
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
  bookmarkSyncStatus.textContent = t("bookmarkWaiting");
  try {
    // Must be the first await: permission requests need the user gesture.
    const granted = await extensionApi.permissions.request({
      permissions: ["bookmarks"],
    });
    if (!granted) {
      bookmarkSyncToggle.checked = false;
      writeLocalPreference(BOOKMARK_SYNC_ENABLED_KEY, "false");
      bookmarkSyncStatus.textContent = t("bookmarkDenied");
      return;
    }

    writeLocalPreference(BOOKMARK_SYNC_ENABLED_KEY, "true");
    bookmarkSyncStatus.textContent =
      lastSiteBookmarkGroups.length > 0
        ? t("bookmarkOnReady")
        : t("bookmarkOnScanFirst");
  } catch {
    bookmarkSyncToggle.checked = false;
    writeLocalPreference(BOOKMARK_SYNC_ENABLED_KEY, "false");
    bookmarkSyncStatus.textContent = t("bookmarkPermissionError");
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
  bookmarkSyncStatus.textContent = t("bookmarkSyncing");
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
    bookmarkSyncStatus.textContent =
      parts.length > 0
        ? t("bookmarksDoneIn", parts.join("; "), folderTitle)
        : t("bookmarksUpToDate");
  } catch {
    bookmarkSyncStatus.textContent = t("bookmarksFailed");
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
  savedSessionsStatus.textContent = savedStatusText(
    sessions,
    matchingSessions.length,
    query,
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
    savedSessionsStatus.textContent = t("savedReadError");
    return false;
  }
}

async function saveSessionFromPopup(session, button) {
  savedSessionsPanel.open = true;
  savedSessionsSearchInput.value = "";
  button.disabled = true;
  savedSessionsStatus.textContent = t("saving");
  try {
    const result = await saveTabSession(extensionApi.storage, {
      ...session,
      fallbackGroupTitle: t("unnamedGroup"),
    });
    const refreshed = await refreshSavedSessions();
    savedSessionsStatus.textContent = joinSentences([
      session.kind === "group"
        ? plural("savedGroupDone", result.savedCount)
        : t("savedTabDone"),
      result.skippedCount > 0
        ? plural("skippedUnsafe", result.skippedCount)
        : "",
      refreshed ? "" : t("saveListStale"),
    ]);
    savedSessionsPanel.scrollIntoView({ block: "nearest" });
  } catch {
    savedSessionsStatus.textContent = t("saveFailed");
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
  savedSessionsStatus.textContent = t("restoring");
  try {
    const result = await restoreSavedSession(
      extensionApi.storage,
      extensionApi.tabs,
      extensionApi.tabGroups,
      session.id,
    );
    savedSessionsStatus.textContent = joinSentences([
      plural("restoredOpened", result.opened),
      result.failed > 0 ? plural("restoredFailed", result.failed) : "",
      result.groupFailed
        ? t("restoredGroupFailed")
        : result.renameFailed
          ? t("restoredRenameFailed")
          : result.grouped
            ? t("restoredGrouped")
            : "",
    ]);
  } catch {
    savedSessionsStatus.textContent = t("restoreError");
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
    savedSessionsStatus.textContent = deleted
      ? t("deleted")
      : t("deleteMissing");
  } catch {
    savedSessionsStatus.textContent = t("deleteFailed");
    button.disabled = false;
  }
}

// ---------- screenshot ----------

let captureAbort = null;
let capturedImage = null;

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
  captureAbort = new AbortController();
  captureStatus.textContent = t("captureWorking");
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
  captureStatus.textContent = t("captureJoining");
  const picture = describePicture(capture);
  const { canvas, reduced } = await composeImage(picture);
  const blob = await canvasToBlob(canvas);
  return { blob, picture, reduced, truncated: capture.truncated };
}

async function takeVisibleArea(tab) {
  captureStatus.textContent = t("captureWorking");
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
    const tab = await findCaptureTab(extensionApi.tabs);
    const result = isFullPage
      ? await takeFullPage(tab)
      : await takeVisibleArea(tab);
    await showCapturedImage(result, tab);
    captureStatus.textContent = result.truncated
      ? t("captureTruncated")
      : t(result.reduced ? "captureReduced" : "captureDone");
  } catch (error) {
    clearCapturedImage();
    captureStatus.textContent = captureErrorText(error, isFullPage);
  } finally {
    captureAbort = null;
    setCaptureBusy(false);
  }
}

function cancelCapture() {
  captureAbort?.abort();
  captureCancelButton.hidden = true;
}

function downloadFile(url, name) {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  captureStatus.textContent = t("captureSaved", name);
}

function saveCapturedImage() {
  if (capturedImage) {
    downloadFile(capturedImage.url, capturedImage.name);
  }
}

async function saveCapturedPdf() {
  if (!capturedImage) {
    return;
  }
  const image = capturedImage;
  if (!image.pdfUrl) {
    setCaptureBusy(true);
    captureStatus.textContent = t("capturePdfWorking");
    showCaptureProgress(0);
    captureProgress.hidden = false;
    try {
      const { blob } = await buildPdf(image.picture, {
        title: image.title,
        date: image.date,
        onProgress: showCaptureProgress,
      });
      image.pdfUrl = URL.createObjectURL(blob);
    } catch {
      captureStatus.textContent = t("capturePdfFailed");
      return;
    } finally {
      setCaptureBusy(false);
      capturePdfButton.focus();
    }
  }
  downloadFile(image.pdfUrl, image.pdfName);
}

async function copyCapturedImage() {
  if (!capturedImage) {
    return;
  }
  try {
    await navigator.clipboard.write([
      new ClipboardItem({ "image/png": capturedImage.blob }),
    ]);
    captureStatus.textContent = t("captureCopied");
  } catch {
    captureStatus.textContent = t("captureCopyFailed");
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
      searchStatus.textContent = t("activateFocusFailed");
      return;
    }
    window.close();
  } catch {
    searchStatus.textContent = t("activateFailed");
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
    searchStatus.textContent = t("searchKeysHint");
    return;
  }

  searchStatus.textContent = t("searchBusy");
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
      const closeButton = createButton("icon-button", "\u00d7", () =>
        closeTabFromSearch(tab.id),
      );
      closeButton.setAttribute("aria-label", t("closeTabLabel", tabTitle(tab)));
      closeButton.title = t("closeTabLabel", tabTitle(tab));
      actions.append(createTabSaveButton(tab), closeButton);
      row.append(button, actions);
      item.append(row);
      searchResults.append(item);
    }

    searchResults.hidden = visibleMatches.length === 0;
    searchStatus.textContent =
      matches.length === 0
        ? t("searchNoMatches")
        : matches.length > MAX_SEARCH_RESULTS
          ? t("searchTruncated", matches.length, MAX_SEARCH_RESULTS)
          : plural("searchMatches", matches.length);
  } catch {
    if (request === searchRequest) {
      searchStatus.textContent = t("tabsReadError");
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
  searchStatus.textContent = `${outcome} ${searchStatus.textContent}`;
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
  siteStatus.textContent = t("siteScanning");

  try {
    const candidates = await renderAllGroups(await queryAllTabs());
    siteStatus.textContent =
      candidates.length > 0
        ? plural("siteCandidates", candidates.length)
        : t("siteNone");
    showSiteGroupButton(candidates, false);
    if (bookmarkSyncToggle.checked && lastSiteBookmarkGroups.length > 0) {
      bookmarkSyncStatus.textContent = t("bookmarkOnReady");
    }
  } catch {
    siteStatus.textContent = t("tabsReadError");
  } finally {
    siteScanButton.disabled = false;
  }
}

async function ungroupNativeGroup(groupId, button) {
  button.disabled = true;
  siteStatus.textContent = t("ungrouping");

  try {
    const result = await ungroupTabGroup(extensionApi.tabs, groupId);
    if (!result.supported) {
      siteStatus.textContent = t("ungroupUnsupported");
      return;
    }

    const candidates = await renderAllGroups(await queryAllTabs());
    showSiteGroupButton(candidates, false);
    siteStatus.textContent = joinSentences([
      plural("ungrouped", result.ungrouped),
      result.remaining.length > 0
        ? plural("ungroupRemaining", result.remaining.length)
        : "",
    ]);
  } catch {
    siteStatus.textContent = t("ungroupError");
  } finally {
    button.disabled = false;
  }
}

async function createSiteGroups() {
  siteGroupButton.disabled = true;
  siteScanButton.disabled = true;
  siteStatus.textContent = t("siteCreating");

  try {
    const result = await groupTabsBySite(
      extensionApi.tabs,
      extensionApi.tabGroups,
    );
    if (!result.supported) {
      siteStatus.textContent = t("siteGroupsUnsupported");
      siteGroupButton.hidden = true;
      return;
    }

    const remaining = await renderAllGroups(await queryAllTabs());
    showSiteGroupButton(remaining, true);
    siteStatus.textContent = joinSentences([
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
    ]);

    if (bookmarkSyncToggle.checked && lastSiteBookmarkGroups.length > 0) {
      await mirrorSiteBookmarks();
    }
  } catch {
    siteStatus.textContent = t("siteGroupError");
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
  duplicateStatus.textContent = t("dupScanning");

  try {
    const groups = findDuplicateGroups(await queryAllTabs());
    const closeable = countDuplicateCandidates(groups);
    renderDuplicateGroups(groups);
    duplicateStatus.textContent =
      closeable > 0
        ? plural("dupFound", closeable)
        : groups.length > 0
          ? t("dupProtectedOnly")
          : t("dupNone");
    if (closeable > 0) {
      duplicateCloseButton.textContent = plural("dupCloseButton", closeable);
      duplicateCloseButton.hidden = false;
    }
  } catch {
    duplicateResults.replaceChildren();
    duplicateResults.hidden = true;
    duplicateStatus.textContent = t("tabsReadError");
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

async function closeDuplicates() {
  duplicateCloseButton.disabled = true;
  duplicateScanButton.disabled = true;
  duplicateCloseButton.hidden = true;
  duplicateStatus.textContent = t("dupClosing");

  try {
    const result = await closeDuplicateTabs(extensionApi.tabs);
    renderDuplicateGroups(result.remaining);
    const remaining = countDuplicateCandidates(result.remaining);
    if (remaining > 0) {
      duplicateCloseButton.textContent = plural("dupRetryButton", remaining);
      duplicateCloseButton.hidden = false;
    }
    duplicateStatus.textContent = closeSummary(result, remaining);
  } catch {
    duplicateStatus.textContent = t("closeVerifyError");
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
  inactiveStatus.textContent = t("staleScanning");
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
    inactiveStatus.textContent = joinSentences([
      candidates.length > 0
        ? plural("staleFound", candidates.length)
        : plural("staleNone", days),
      unknownCount > 0 ? plural("staleUnknownKept", unknownCount) : "",
    ]);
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
    inactiveStatus.textContent = t("tabsReadError");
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
  inactiveStatus.textContent = t("staleClosing");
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
    inactiveStatus.textContent = closeSummary(result, result.remaining.length);
  } catch {
    inactiveStatus.textContent = t("closeVerifyError");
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
    savedSessionsStatus.textContent = t("saveFailed");
  }
}

// ---------- remembered view state (this browser profile, best effort) ----------

function restoreViewState() {
  try {
    const open = JSON.parse(readLocalPreference(OPEN_PANELS_KEY) || "[]");
    for (const details of document.querySelectorAll("details[id]")) {
      details.open = Array.isArray(open) && open.includes(details.id);
    }
  } catch {
    // Damaged state: keep the default (all panels closed).
  }
  const days = Number(readLocalPreference(STALE_DAYS_KEY));
  if (Number.isInteger(days) && days >= 1 && days <= MAX_DAYS) {
    daysInput.value = String(days);
  }
}

function rememberOpenPanels() {
  const open = [...document.querySelectorAll("details[id]")]
    .filter((details) => details.open)
    .map((details) => details.id);
  writeLocalPreference(OPEN_PANELS_KEY, JSON.stringify(open));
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
  inactiveStatus.textContent = t("staleThresholdChanged");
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

restoreViewState();
searchInput.focus();
void queryAllTabs().catch(() => {
  tabSummary.textContent = "";
});
void showShortcutHint();
void restoreBookmarkSyncPreference();
void refreshSavedSessions();
