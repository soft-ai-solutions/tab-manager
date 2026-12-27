export const DAY_MS = 24 * 60 * 60 * 1000;
export const BOOKMARK_FOLDER_TITLE = "Tab Manager (Extension)";
// Folder names written by earlier releases; still recognised so users never get a second folder.
export const LEGACY_BOOKMARK_FOLDER_TITLES = Object.freeze([
  "Sekme Yöneticisi (Uzantı)",
]);

export function findStaleTabs(tabs, { now, days, extensionId }) {
  if (!Number.isFinite(now)) {
    throw new TypeError("now must be a finite timestamp");
  }
  if (!Number.isInteger(days) || days < 1) {
    throw new RangeError("days must be a positive integer");
  }

  const cutoff = now - days * DAY_MS;
  const extensionPrefix = `chrome-extension://${extensionId}/`;

  return tabs
    .filter(
      (tab) =>
        Number.isInteger(tab.id) &&
        tab.id >= 0 &&
        tab.active === false &&
        tab.pinned !== true &&
        tab.audible !== true &&
        Number.isFinite(tab.lastAccessed) &&
        tab.lastAccessed <= cutoff &&
        !(
          typeof tab.url === "string" &&
          (tab.url.startsWith(extensionPrefix) ||
            tab.url.startsWith("moz-extension://"))
        ),
    )
    .sort((left, right) => left.lastAccessed - right.lastAccessed);
}

// A tab sleeps after this much time without use.
export const SLEEP_AFTER_MS = 30 * 60 * 1000;

/**
 * Tabs whose memory can be given back: loaded websites that nobody used for a while.
 * The tab in front of a window, pinned tabs, tabs with sound and tabs that a site or another
 * extension asked the browser to keep are left alone.
 */
export function findSleepableTabs(tabs, { now, after = SLEEP_AFTER_MS }) {
  if (!Number.isFinite(now)) {
    throw new TypeError("now must be a finite timestamp");
  }
  return tabs.filter(
    (tab) =>
      Number.isInteger(tab.id) &&
      tab.id >= 0 &&
      tab.active === false &&
      tab.pinned !== true &&
      tab.audible !== true &&
      tab.discarded !== true &&
      tab.autoDiscardable !== false &&
      tab.status === "complete" &&
      Number.isFinite(tab.lastAccessed) &&
      tab.lastAccessed <= now - after &&
      parseWebUrl(tab.url) !== null,
  );
}

/** Puts them to sleep one by one. Counts a tab only when the browser confirms it. */
export async function sleepTabs(tabsApi, { now = Date.now, after = SLEEP_AFTER_MS } = {}) {
  const candidates = findSleepableTabs(await tabsApi.query({}), { now: now(), after });
  let asleep = 0;
  let awake = 0;
  for (const { id } of candidates) {
    try {
      // Time passed since the list was made: the tab may be in use now.
      if (findSleepableTabs([await tabsApi.get(id)], { now: now(), after }).length === 0) {
        continue;
      }
    } catch {
      continue;
    }
    try {
      // Chromium answers with the tab, which can have a new number; Firefox answers nothing.
      const answer = await tabsApi.discard(id);
      const tab = answer ?? (await tabsApi.get(id));
      if (tab.discarded === true) {
        asleep += 1;
      } else {
        awake += 1;
      }
    } catch {
      awake += 1;
    }
  }
  return { asleep, awake };
}

function parseWebUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

function getSiteName(value) {
  const url = parseWebUrl(value);
  return url ? url.hostname.toLowerCase().replace(/^www\./, "") : null;
}

function compareRecentTabs(left, right) {
  return (
    Number(right.active === true) - Number(left.active === true) ||
    Number(right.pinned === true) - Number(left.pinned === true) ||
    (right.lastAccessed || 0) - (left.lastAccessed || 0) ||
    left.id - right.id
  );
}

function normalizeSearchText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/ı/g, "i");
}

export function findTabsBySearch(tabs, query) {
  const terms = normalizeSearchText(query).trim().split(/\s+/).filter(Boolean);

  if (terms.length === 0) {
    return [];
  }

  return tabs
    .filter((tab) => {
      if (!Number.isInteger(tab.id) || tab.id < 0) {
        return false;
      }

      const searchableText = normalizeSearchText(
        `${tab.title || ""} ${tab.url || ""}`,
      );
      return terms.every((term) => searchableText.includes(term));
    })
    .sort(compareRecentTabs);
}

export function findSavedSessionsBySearch(sessions, query) {
  const terms = normalizeSearchText(query).trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) {
    return [...sessions];
  }

  return sessions.filter((session) => {
    const tabText = Array.isArray(session.tabs)
      ? session.tabs
          .flatMap((tab) => [tab.title || "", tab.url || ""])
          .join(" ")
      : "";
    const searchableText = normalizeSearchText(
      `${session.title || ""} ${tabText}`,
    );
    return terms.every((term) => searchableText.includes(term));
  });
}

function collectSiteTabs(tabs, includeGrouped) {
  const groups = new Map();

  for (const tab of tabs) {
    const site = getSiteName(tab.url);
    if (
      !site ||
      !Number.isInteger(tab.id) ||
      tab.id < 0 ||
      !Number.isInteger(tab.windowId) ||
      tab.pinned === true ||
      (!includeGrouped && Number.isInteger(tab.groupId) && tab.groupId !== -1)
    ) {
      continue;
    }

    const key = `${tab.windowId}:${site}`;
    const group = groups.get(key) || {
      key,
      windowId: tab.windowId,
      site,
      tabs: [],
    };
    group.tabs.push(tab);
    groups.set(key, group);
  }

  return groups;
}

function sortByIndex(tabs) {
  return [...tabs].sort((left, right) => left.index - right.index);
}

function compareSiteGroups(left, right) {
  return left.windowId - right.windowId || left.site.localeCompare(right.site);
}

export function findSiteGroups(tabs, { includeGrouped = false } = {}) {
  return [...collectSiteTabs(tabs, includeGrouped).values()]
    .filter((group) => group.tabs.length > 1)
    .map((group) => ({ ...group, tabs: sortByIndex(group.tabs) }))
    .sort(compareSiteGroups);
}

function normalizeGroupTitle(title) {
  return typeof title === "string"
    ? title.trim().toLowerCase().replace(/^www\./, "")
    : "";
}

function toGroupDetails(groupDetails) {
  if (groupDetails instanceof Map) {
    return groupDetails;
  }
  const details = new Map();
  for (const group of Array.isArray(groupDetails) ? groupDetails : []) {
    if (Number.isInteger(group?.id)) {
      details.set(group.id, group);
    }
  }
  return details;
}

// The site a native group stands for: its title when that is a site name
// ("github.com"), or, for an untitled group, the one site all its tabs share.
function getNativeGroupSite(group, details) {
  const title = normalizeGroupTitle(details.get(group.groupId)?.title);
  if (title) {
    return title;
  }
  const sites = new Set(group.tabs.map((tab) => getSiteName(tab.url)));
  return sites.size === 1 && !sites.has(null) ? [...sites][0] : null;
}

/**
 * Plans "group by site" so that each site ends up in one group per window:
 * loose tabs join the site's existing group, duplicate groups of the same
 * site are merged into the leftmost one, and a new group is created only
 * when the site has no group yet and at least two loose tabs.
 * `groupDetails` is a Map or array of tabGroups records ({ id, title }).
 */
export function planSiteGrouping(tabs, groupDetails = new Map()) {
  const details = toGroupDetails(groupDetails);
  const existing = new Map();
  for (const group of findNativeTabGroups(tabs)) {
    const site = getNativeGroupSite(group, details);
    if (!site) {
      continue;
    }
    const key = `${group.windowId}:${site}`;
    const list = existing.get(key) || [];
    list.push(group);
    existing.set(key, list);
  }

  const loose = collectSiteTabs(tabs, false);
  const plan = [];

  for (const [key, groups] of existing) {
    const [target, ...duplicates] = groups;
    const looseTabs = loose.get(key)?.tabs ?? [];
    const duplicateTabs = duplicates.flatMap((group) => group.tabs);
    if (looseTabs.length === 0 && duplicateTabs.length === 0) {
      continue;
    }
    const site = key.slice(key.indexOf(":") + 1);
    plan.push({
      key,
      windowId: target.windowId,
      site,
      groupId: target.groupId,
      mergeGroupIds: duplicates.map((group) => group.groupId),
      moveTabIds: [...looseTabs, ...duplicateTabs].map((tab) => tab.id),
      joinCount: looseTabs.length,
      tabs: sortByIndex([...target.tabs, ...duplicateTabs, ...looseTabs]),
    });
  }

  for (const [key, group] of loose) {
    if (existing.has(key) || group.tabs.length < 2) {
      continue;
    }
    plan.push({
      ...group,
      groupId: null,
      mergeGroupIds: [],
      moveTabIds: group.tabs.map((tab) => tab.id),
      joinCount: 0,
      tabs: sortByIndex(group.tabs),
    });
  }

  return plan.sort(compareSiteGroups);
}

export function findNativeTabGroups(tabs) {
  const groups = new Map();

  for (const tab of tabs) {
    if (
      !Number.isInteger(tab.id) ||
      tab.id < 0 ||
      !Number.isInteger(tab.windowId) ||
      !Number.isInteger(tab.groupId) ||
      tab.groupId < 0
    ) {
      continue;
    }

    const key = `${tab.windowId}:${tab.groupId}`;
    const group = groups.get(key) || {
      key,
      groupId: tab.groupId,
      windowId: tab.windowId,
      tabs: [],
    };
    group.tabs.push(tab);
    groups.set(key, group);
  }

  return [...groups.values()]
    .map((group) => ({
      ...group,
      tabs: group.tabs.sort((left, right) => left.index - right.index),
    }))
    .sort(
      (left, right) =>
        left.windowId - right.windowId ||
        (left.tabs[0].index ?? 0) - (right.tabs[0].index ?? 0) ||
        left.groupId - right.groupId,
    );
}

export async function ungroupTabGroup(tabsApi, groupId) {
  if (typeof tabsApi?.ungroup !== "function") {
    return { supported: false, ungrouped: 0, remaining: [] };
  }

  const before = await tabsApi.query({});
  const tabIds = before
    .filter((tab) => tab.groupId === groupId && Number.isInteger(tab.id))
    .map((tab) => tab.id);
  if (tabIds.length === 0) {
    return { supported: true, ungrouped: 0, remaining: [] };
  }

  try {
    await tabsApi.ungroup(tabIds);
  } catch {
    const currentTabs = await tabsApi.query({});
    const remaining = currentTabs.filter(
      (tab) => tabIds.includes(tab.id) && tab.groupId === groupId,
    );
    return {
      supported: true,
      ungrouped: tabIds.length - remaining.length,
      remaining,
    };
  }

  const after = await tabsApi.query({});
  const remaining = after.filter(
    (tab) => tabIds.includes(tab.id) && tab.groupId === groupId,
  );
  return {
    supported: true,
    ungrouped: tabIds.length - remaining.length,
    remaining,
  };
}

async function readTabGroupDetails(tabGroupsApi) {
  if (typeof tabGroupsApi?.query !== "function") {
    return new Map();
  }
  try {
    return toGroupDetails(await tabGroupsApi.query({}));
  } catch {
    return new Map();
  }
}

export async function groupTabsBySite(tabsApi, tabGroupsApi) {
  const result = {
    supported: false,
    created: 0,
    joined: 0,
    merged: 0,
    failed: 0,
    renameFailed: 0,
    remaining: [],
  };
  if (
    typeof tabsApi?.group !== "function" ||
    typeof tabGroupsApi?.update !== "function"
  ) {
    return result;
  }
  result.supported = true;

  const readPlan = async () =>
    planSiteGrouping(
      await tabsApi.query({}),
      await readTabGroupDetails(tabGroupsApi),
    );

  for (const candidate of await readPlan()) {
    // Re-plan before each step: tabs may have moved or closed meanwhile.
    const current = (await readPlan()).find(
      (entry) => entry.key === candidate.key,
    );
    if (!current) {
      continue;
    }

    if (current.groupId !== null) {
      try {
        await tabsApi.group({
          groupId: current.groupId,
          tabIds: current.moveTabIds,
        });
        result.joined += current.joinCount;
        result.merged += current.mergeGroupIds.length;
      } catch {
        result.failed += 1;
      }
      continue;
    }

    let groupId;
    try {
      groupId = await tabsApi.group({
        tabIds: current.moveTabIds,
        createProperties: { windowId: current.windowId },
      });
    } catch {
      result.failed += 1;
      continue;
    }
    if (!Number.isInteger(groupId) || groupId < 0) {
      result.failed += 1;
      continue;
    }
    result.created += 1;

    try {
      await tabGroupsApi.update(groupId, {
        title: current.site,
        color: "blue",
      });
    } catch {
      result.renameFailed += 1;
    }
  }

  result.remaining = await readPlan();
  return result;
}

export function isBookmarkFolder(node) {
  if (!node || typeof node !== "object") {
    return false;
  }
  if (typeof node.type === "string") {
    return node.type === "folder";
  }
  return typeof node.url !== "string";
}

export function isBookmarkItem(node) {
  if (!node || typeof node !== "object" || typeof node.url !== "string") {
    return false;
  }
  return typeof node.type === "string" ? node.type === "bookmark" : true;
}

function findBookmarksBar(nodes) {
  for (const node of nodes) {
    if (
      isBookmarkFolder(node) &&
      (node.folderType === "bookmarks-bar" ||
        node.id === "1" ||
        node.id === "toolbar_____" ||
        node.root === "toolbar" ||
        node.root === "bookmark_bar")
    ) {
      return node;
    }

    if (Array.isArray(node.children)) {
      const nested = findBookmarksBar(node.children);
      if (nested) {
        return nested;
      }
    }
  }

  return null;
}

export async function saveSiteGroupsAsBookmarks(
  bookmarksApi,
  groups,
  existingFolderId = null,
  { folderTitle = BOOKMARK_FOLDER_TITLE } = {},
) {
  const knownTitles = new Set([
    folderTitle,
    BOOKMARK_FOLDER_TITLE,
    ...LEGACY_BOOKMARK_FOLDER_TITLES,
  ]);
  if (groups.length === 0) {
    return {
      folderId: existingFolderId,
      foldersCreated: 0,
      bookmarksCreated: 0,
      bookmarksUpdated: 0,
      skipped: 0,
    };
  }
  if (
    typeof bookmarksApi?.getTree !== "function" ||
    typeof bookmarksApi.getChildren !== "function" ||
    typeof bookmarksApi.create !== "function" ||
    typeof bookmarksApi.update !== "function"
  ) {
    throw new TypeError("Bookmarks API is unavailable");
  }

  const tree = await bookmarksApi.getTree();
  const bookmarksBar = findBookmarksBar(tree);
  if (!bookmarksBar) {
    throw new Error("Bookmarks bar folder was not found");
  }

  let managedFolder;
  if (existingFolderId && typeof bookmarksApi.get === "function") {
    try {
      const [storedFolder] = await bookmarksApi.get(existingFolderId);
      if (
        isBookmarkFolder(storedFolder) &&
        storedFolder.parentId === bookmarksBar.id &&
        knownTitles.has(storedFolder.title)
      ) {
        managedFolder = storedFolder;
      }
    } catch {
      managedFolder = null;
    }
  }

  if (!managedFolder) {
    const toolbarChildren = await bookmarksApi.getChildren(bookmarksBar.id);
    managedFolder =
      toolbarChildren.find(
        (child) => isBookmarkFolder(child) && child.title === folderTitle,
      ) ||
      toolbarChildren.find(
        (child) => isBookmarkFolder(child) && knownTitles.has(child.title),
      );
  }

  let foldersCreated = 0;
  let bookmarksCreated = 0;
  let bookmarksUpdated = 0;
  let skipped = 0;

  if (!managedFolder) {
    managedFolder = await bookmarksApi.create({
      parentId: bookmarksBar.id,
      title: folderTitle,
    });
    foldersCreated += 1;
  }

  for (const group of groups) {
    const rootChildren = await bookmarksApi.getChildren(managedFolder.id);
    let siteFolder = rootChildren.find(
      (child) => isBookmarkFolder(child) && child.title === group.site,
    );

    if (!siteFolder) {
      siteFolder = await bookmarksApi.create({
        parentId: managedFolder.id,
        title: group.site,
      });
      foldersCreated += 1;
    }

    const children = await bookmarksApi.getChildren(siteFolder.id);
    const bookmarksByUrl = new Map(
      children
        .filter((child) => isBookmarkItem(child) && child.url)
        .map((child) => [child.url, child]),
    );

    for (const tab of group.tabs) {
      const url = parseWebUrl(tab.url);
      if (!url || url.username || url.password) {
        skipped += 1;
        continue;
      }

      const bookmarkUrl = url.href;
      const title = tab.title || bookmarkUrl;
      const existingBookmark = bookmarksByUrl.get(bookmarkUrl);
      if (existingBookmark) {
        if (existingBookmark.title !== title) {
          const updatedBookmark = await bookmarksApi.update(
            existingBookmark.id,
            { title },
          );
          bookmarksByUrl.set(bookmarkUrl, updatedBookmark);
          bookmarksUpdated += 1;
        }
        continue;
      }

      const createdBookmark = await bookmarksApi.create({
        parentId: siteFolder.id,
        title,
        url: bookmarkUrl,
      });
      bookmarksByUrl.set(bookmarkUrl, createdBookmark);
      bookmarksCreated += 1;
    }
  }

  return {
    folderId: managedFolder.id,
    foldersCreated,
    bookmarksCreated,
    bookmarksUpdated,
    skipped,
  };
}

function getDuplicateKey(value) {
  const url = parseWebUrl(value);
  if (!url) {
    return null;
  }
  url.hash = "";
  return url.href;
}

export function findDuplicateGroups(tabs) {
  const groups = new Map();

  for (const tab of tabs) {
    const key = getDuplicateKey(tab.url);
    if (!key || !Number.isInteger(tab.id) || tab.id < 0) {
      continue;
    }

    const group = groups.get(key) || { key, tabs: [] };
    group.tabs.push(tab);
    groups.set(key, group);
  }

  return [...groups.values()]
    .filter((group) => group.tabs.length > 1)
    .map((group) => {
      const orderedTabs = group.tabs.sort(compareRecentTabs);
      return {
        ...group,
        tabs: orderedTabs,
        keeper: orderedTabs[0],
        duplicates: orderedTabs
          .slice(1)
          .filter((tab) => tab.active !== true && tab.pinned !== true),
      };
    })
    .sort((left, right) => left.key.localeCompare(right.key));
}

export async function closeDuplicateTabs(tabsApi) {
  const initialGroups = findDuplicateGroups(await tabsApi.query({}));
  const candidateIds = initialGroups.flatMap((group) =>
    group.duplicates.map((tab) => tab.id),
  );
  const attemptedIds = [];

  for (const tabId of candidateIds) {
    const currentGroups = findDuplicateGroups(await tabsApi.query({}));
    const stillDuplicate = currentGroups.some((group) =>
      group.duplicates.some((tab) => tab.id === tabId),
    );
    if (!stillDuplicate) {
      continue;
    }

    attemptedIds.push(tabId);
    try {
      await tabsApi.remove(tabId);
    } catch {
      continue;
    }
  }

  const finalTabs = await tabsApi.query({});
  const openIds = new Set(finalTabs.map((tab) => tab.id));
  const leftOpen = attemptedIds.filter((tabId) => openIds.has(tabId)).length;
  const remaining = findDuplicateGroups(finalTabs).filter(
    (group) => group.duplicates.length > 0,
  );

  return {
    closed: attemptedIds.length - leftOpen,
    leftOpen,
    remaining,
  };
}

export const SAVED_SESSION_KEY_PREFIX = "savedSession:";

const SAVED_SESSION_COLORS = new Set([
  "grey",
  "blue",
  "red",
  "yellow",
  "green",
  "pink",
  "purple",
  "cyan",
  "orange",
]);

function getLocalStorageArea(storageApi) {
  const localArea = storageApi?.local;
  if (
    typeof localArea?.get !== "function" ||
    typeof localArea.set !== "function"
  ) {
    throw new TypeError("Extension local storage is unavailable");
  }
  return localArea;
}

function createSavedSessionId() {
  const randomUUID = globalThis.crypto?.randomUUID;
  if (typeof randomUUID === "function") {
    return randomUUID.call(globalThis.crypto);
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function normalizeSavedSession(record) {
  if (
    !record ||
    typeof record.id !== "string" ||
    record.id.length === 0 ||
    (record.kind !== "tab" && record.kind !== "group") ||
    typeof record.title !== "string" ||
    !Number.isFinite(record.createdAt) ||
    !Array.isArray(record.tabs) ||
    record.tabs.length === 0 ||
    (record.kind === "tab" && record.tabs.length !== 1)
  ) {
    throw new TypeError("Saved session data is invalid");
  }

  const tabs = record.tabs.map((tab) => {
    if (!tab || typeof tab.title !== "string" || typeof tab.url !== "string") {
      throw new TypeError("Saved tab data is invalid");
    }
    const url = parseWebUrl(tab.url);
    if (!url || url.username || url.password) {
      throw new TypeError("Saved tab URL is not allowed");
    }
    return { title: tab.title, url: tab.url };
  });

  const session = {
    id: record.id,
    kind: record.kind,
    title: record.title,
    createdAt: record.createdAt,
    tabs,
  };
  if (record.kind === "group") {
    session.color = SAVED_SESSION_COLORS.has(record.color)
      ? record.color
      : "grey";
  }
  return session;
}

async function readSavedSessions(localArea) {
  const stored = await localArea.get(null);
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) {
    throw new TypeError("Saved session data is invalid");
  }

  // One damaged record must never hide the others: invalid entries are skipped and counted.
  const sessions = [];
  let invalid = 0;
  for (const [key, record] of Object.entries(stored)) {
    if (!key.startsWith(SAVED_SESSION_KEY_PREFIX)) {
      continue;
    }
    try {
      const session = normalizeSavedSession(record);
      if (key !== `${SAVED_SESSION_KEY_PREFIX}${session.id}`) {
        throw new TypeError("Saved session key is invalid");
      }
      sessions.push(session);
    } catch {
      invalid += 1;
    }
  }
  sessions.sort(
    (left, right) =>
      right.createdAt - left.createdAt || left.id.localeCompare(right.id),
  );
  return { sessions, invalid };
}

export async function getSavedSessions(storageApi) {
  return (await readSavedSessions(getLocalStorageArea(storageApi))).sessions;
}

export async function getSavedSessionsReport(storageApi) {
  return readSavedSessions(getLocalStorageArea(storageApi));
}

export async function saveTabSession(
  storageApi,
  {
    kind,
    title,
    tabs,
    color = "grey",
    now = Date.now,
    fallbackGroupTitle = "Saved tab group",
  } = {},
) {
  if (
    (kind !== "tab" && kind !== "group") ||
    !Array.isArray(tabs) ||
    tabs.length === 0 ||
    (kind === "tab" && tabs.length !== 1)
  ) {
    throw new TypeError("A saved tab or group is required");
  }

  const savedTabs = tabs
    .map((tab) => {
      if (!tab || typeof tab.url !== "string") {
        return null;
      }
      const url = parseWebUrl(tab.url);
      if (!url || url.username || url.password) {
        return null;
      }
      return {
        title: typeof tab.title === "string" ? tab.title.slice(0, 300) : "",
        url: tab.url,
      };
    })
    .filter(Boolean);

  if (savedTabs.length === 0 || (kind === "tab" && savedTabs.length !== 1)) {
    throw new TypeError("No safe web addresses could be saved");
  }

  const localArea = getLocalStorageArea(storageApi);
  const createdAt = now();
  if (!Number.isFinite(createdAt)) {
    throw new TypeError("Saved session timestamp is invalid");
  }

  const fallbackTitle =
    kind === "tab"
      ? savedTabs[0].title || savedTabs[0].url
      : String(fallbackGroupTitle || "Saved tab group").slice(0, 300);
  const session = {
    id: createSavedSessionId(),
    kind,
    title:
      (typeof title === "string" ? title.trim() : "").slice(0, 300) ||
      fallbackTitle,
    createdAt,
    tabs: savedTabs,
  };
  if (kind === "group") {
    session.color = SAVED_SESSION_COLORS.has(color) ? color : "grey";
  }

  await localArea.set({
    [`${SAVED_SESSION_KEY_PREFIX}${session.id}`]: session,
  });
  return {
    session,
    savedCount: savedTabs.length,
    skippedCount: tabs.length - savedTabs.length,
  };
}

export async function deleteSavedSession(storageApi, sessionId) {
  if (typeof sessionId !== "string" || sessionId.length === 0) {
    throw new TypeError("Saved session ID is required");
  }
  const localArea = getLocalStorageArea(storageApi);
  if (typeof localArea.remove !== "function") {
    throw new TypeError("Extension local storage cannot remove saved sessions");
  }
  const key = `${SAVED_SESSION_KEY_PREFIX}${sessionId}`;
  const stored = await localArea.get(key);
  if (!stored || !Object.prototype.hasOwnProperty.call(stored, key)) {
    return false;
  }
  await localArea.remove(key);
  return true;
}

export async function restoreSavedSession(
  storageApi,
  tabsApi,
  tabGroupsApi,
  sessionId,
) {
  if (typeof tabsApi?.create !== "function") {
    throw new TypeError("Tab creation API is unavailable");
  }
  const session = (await getSavedSessions(storageApi)).find(
    (savedSession) => savedSession.id === sessionId,
  );
  if (!session) {
    throw new Error("Saved session was not found");
  }

  // The browser closes the popup, and stops this code, as soon as another tab
  // becomes active: open and group everything in the background first and show
  // the first tab as the very last step.
  const openedTabs = [];
  let failed = 0;
  for (const savedTab of session.tabs) {
    try {
      const openedTab = await tabsApi.create({
        url: savedTab.url,
        active: false,
      });
      if (!Number.isInteger(openedTab?.id) || openedTab.id < 0) {
        failed += 1;
        continue;
      }
      openedTabs.push(openedTab);
    } catch {
      failed += 1;
    }
  }

  let grouped = false;
  let groupFailed = false;
  let renameFailed = false;
  if (session.kind === "group" && openedTabs.length > 0) {
    if (typeof tabsApi.group !== "function") {
      groupFailed = true;
    } else {
      try {
        const groupId = await tabsApi.group({
          tabIds: openedTabs.map((tab) => tab.id),
        });
        if (!Number.isInteger(groupId) || groupId < 0) {
          groupFailed = true;
        } else {
          grouped = true;
          if (typeof tabGroupsApi?.update === "function") {
            try {
              await tabGroupsApi.update(groupId, {
                title: session.title,
                color: session.color,
              });
            } catch {
              renameFailed = true;
            }
          } else {
            renameFailed = true;
          }
        }
      } catch {
        groupFailed = true;
      }
    }
  }

  if (openedTabs.length > 0) {
    try {
      await tabsApi.update(openedTabs[0].id, { active: true });
    } catch {
      // The tabs are open; only the switch to the first one failed.
    }
  }

  return {
    opened: openedTabs.length,
    failed,
    grouped,
    groupFailed,
    renameFailed,
  };
}

export async function activateTab(tabsApi, windowsApi, tabId) {
  const tab = await tabsApi.get(tabId);
  await tabsApi.update(tab.id, { active: true });
  const activeTab = await tabsApi.get(tab.id);
  if (activeTab.active !== true) {
    throw new Error("Browser did not activate the requested tab");
  }

  try {
    await windowsApi.update(tab.windowId, { focused: true });
    return { activated: true, windowFocused: true };
  } catch {
    return { activated: true, windowFocused: false };
  }
}

export async function closeStaleTabs(
  tabsApi,
  { days, extensionId, now = Date.now },
) {
  const options = () => ({ now: now(), days, extensionId });
  const initialOptions = options();
  findStaleTabs([], initialOptions);

  const initialTabs = await tabsApi.query({});
  const candidates = findStaleTabs(initialTabs, initialOptions);
  const attemptedIds = [];

  for (const candidate of candidates) {
    let currentTab;
    try {
      currentTab = await tabsApi.get(candidate.id);
    } catch {
      continue;
    }

    if (findStaleTabs([currentTab], options()).length === 0) {
      continue;
    }

    attemptedIds.push(candidate.id);
    try {
      await tabsApi.remove(candidate.id);
    } catch {
      continue;
    }
  }

  const finalTabs = await tabsApi.query({});
  const openIds = new Set(finalTabs.map((tab) => tab.id));
  const leftOpen = attemptedIds.filter((tabId) => openIds.has(tabId)).length;
  const remaining = findStaleTabs(finalTabs, options());

  return {
    closed: attemptedIds.length - leftOpen,
    leftOpen,
    remaining,
  };
}

// Short, human-readable form of an address for display only (never for opening):
// "https://www.example.com/a%20b?q=1" -> "example.com/a b?q=1".
export function formatDisplayUrl(value) {
  if (typeof value !== "string" || value.length === 0) {
    return "";
  }
  const url = parseWebUrl(value);
  if (!url) {
    return value;
  }
  let rest = `${url.pathname}${url.search}${url.hash}`;
  try {
    rest = decodeURI(rest);
  } catch {
    // Keep the encoded form when it is not valid UTF-8.
  }
  const host = url.host.replace(/^www\./, "");
  return rest === "/" ? host : `${host}${rest}`;
}

export function summarizeTabs(tabs) {
  const valid = tabs.filter((tab) => Number.isInteger(tab.id) && tab.id >= 0);
  return {
    tabs: valid.length,
    windows: new Set(
      valid.map((tab) => tab.windowId).filter(Number.isInteger),
    ).size,
  };
}

// Closes one tab the user picked and reports only what the browser confirms.
export async function closeTab(tabsApi, tabId) {
  if (!Number.isInteger(tabId) || tabId < 0) {
    throw new TypeError("A tab ID is required");
  }
  try {
    await tabsApi.remove(tabId);
  } catch {
    // Fall through: the check below decides.
  }
  try {
    await tabsApi.get(tabId);
    return false;
  } catch {
    return true;
  }
}
