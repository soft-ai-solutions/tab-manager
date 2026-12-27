// In-memory model of the WebExtension APIs the extension uses.
// Behaviour follows Chrome unless `flavor: "firefox"` is passed (bookmark nodes carry `type`).

export const DAY = 24 * 60 * 60 * 1000;
export const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);

export function makeTab(overrides = {}) {
  return {
    id: 1,
    windowId: 1,
    index: 0,
    groupId: -1,
    active: false,
    pinned: false,
    audible: false,
    title: "Example",
    url: "https://example.com/",
    lastAccessed: NOW - DAY,
    status: "complete",
    discarded: false,
    ...overrides,
  };
}

export function createFakeTabs(initialTabs = [], { failOn = {} } = {}) {
  let tabs = initialTabs.map((tab) => ({ ...tab }));
  let nextTabId = Math.max(100, ...tabs.map((tab) => tab.id + 1));
  let nextGroupId = 500;
  const groups = new Map();
  const calls = [];

  const fail = (name, arg) => {
    const rule = failOn[name];
    return typeof rule === "function" ? rule(arg, calls) : Boolean(rule);
  };

  const api = {
    calls,
    groups,
    get all() {
      return tabs;
    },
    set all(value) {
      tabs = value;
    },
    async query() {
      calls.push(["query"]);
      if (fail("query")) {
        throw new Error("query failed");
      }
      return tabs.map((tab) => ({ ...tab }));
    },
    async get(tabId) {
      calls.push(["get", tabId]);
      const tab = tabs.find((candidate) => candidate.id === tabId);
      if (!tab || fail("get", tabId)) {
        throw new Error(`No tab with id: ${tabId}`);
      }
      return { ...tab };
    },
    async update(tabId, props) {
      calls.push(["update", tabId, props]);
      const tab = tabs.find((candidate) => candidate.id === tabId);
      if (!tab || fail("update", tabId)) {
        throw new Error("update failed");
      }
      if (props.active === true && !fail("ignoreActivate", tabId)) {
        for (const other of tabs) {
          if (other.windowId === tab.windowId) {
            other.active = other.id === tabId;
          }
        }
      }
      return { ...tab };
    },
    async remove(tabId) {
      calls.push(["remove", tabId]);
      if (fail("remove", tabId)) {
        throw new Error("remove failed");
      }
      if (fail("removeSilently", tabId)) {
        return;
      }
      tabs = tabs.filter((tab) => tab.id !== tabId);
    },
    // Chromium answers with the sleeping tab, which may have a new number; Firefox answers nothing.
    async discard(tabId) {
      calls.push(["discard", tabId]);
      if (fail("discard", tabId)) {
        throw new Error("discard failed");
      }
      const tab = tabs.find((candidate) => candidate.id === tabId);
      if (!fail("discardIgnored", tabId)) {
        tab.discarded = true;
        tab.status = "unloaded";
      }
      if (fail("discardSilently", tabId)) {
        return undefined;
      }
      if (fail("discardRenumbers", tabId)) {
        tab.id = nextTabId++;
      }
      return { ...tab };
    },
    async create(props) {
      calls.push(["create", props]);
      if (fail("create", props)) {
        throw new Error("create failed");
      }
      if (fail("createInvalid", props)) {
        return { id: -1 };
      }
      const tab = makeTab({
        id: nextTabId++,
        url: props.url,
        title: props.url,
        active: props.active === true,
        lastAccessed: NOW,
        index: tabs.length,
      });
      tabs.push(tab);
      return { ...tab };
    },
    async group({ tabIds, groupId, createProperties }) {
      calls.push(["group", tabIds, createProperties]);
      if (fail("group", tabIds)) {
        throw new Error("group failed");
      }
      if (fail("groupInvalid", tabIds)) {
        return -1;
      }
      const id = groupId ?? nextGroupId++;
      groups.set(id, groups.get(id) || { id, title: "", color: "grey" });
      for (const tab of tabs) {
        if (tabIds.includes(tab.id)) {
          tab.groupId = id;
        }
      }
      return id;
    },
    async ungroup(tabIds) {
      calls.push(["ungroup", tabIds]);
      const ids = Array.isArray(tabIds) ? tabIds : [tabIds];
      if (fail("ungroup", ids)) {
        throw new Error("ungroup failed");
      }
      for (const tab of tabs) {
        if (ids.includes(tab.id) && !fail("ungroupKeep", tab.id)) {
          tab.groupId = -1;
        }
      }
    },
  };
  return api;
}

export function createFakeTabGroups(tabsApi, { failOn = {} } = {}) {
  return {
    calls: [],
    async update(groupId, props) {
      this.calls.push(["update", groupId, props]);
      if (failOn.update) {
        throw new Error("update failed");
      }
      const group = tabsApi.groups.get(groupId);
      Object.assign(group, props);
      return { ...group };
    },
    async query() {
      return [...tabsApi.groups.values()].map((group) => ({ ...group }));
    },
  };
}

export function createFakeStorage(initial = {}, { failOn = {} } = {}) {
  const data = structuredClone(initial);
  return {
    data,
    local: {
      async get(keys) {
        if (failOn.get) {
          throw new Error("get failed");
        }
        if (keys === null || keys === undefined) {
          return structuredClone(data);
        }
        const list = Array.isArray(keys) ? keys : [keys];
        return Object.fromEntries(
          list
            .filter((key) => Object.prototype.hasOwnProperty.call(data, key))
            .map((key) => [key, structuredClone(data[key])]),
        );
      },
      async set(items) {
        if (failOn.set) {
          throw new Error("QUOTA_BYTES quota exceeded");
        }
        Object.assign(data, structuredClone(items));
      },
      async remove(keys) {
        for (const key of Array.isArray(keys) ? keys : [keys]) {
          delete data[key];
        }
      },
    },
  };
}

// Chrome nodes: folders have no `url` and no `type`. Firefox nodes: `type` is set.
export function createFakeBookmarks({ flavor = "chrome", failOn = {} } = {}) {
  const firefox = flavor === "firefox";
  const nodes = new Map();
  let nextId = 100;
  const barId = firefox ? "toolbar_____" : "1";

  function add(node) {
    nodes.set(node.id, node);
    return node;
  }
  function shape(node) {
    const copy = { ...node };
    delete copy.childIds;
    if (!firefox) {
      delete copy.type;
    }
    return copy;
  }
  function tree(id) {
    const node = nodes.get(id);
    const copy = shape(node);
    if (node.childIds) {
      copy.children = node.childIds.map(tree);
    }
    return copy;
  }

  add({ id: "root", title: "", type: "folder", childIds: [barId, "other"] });
  add({
    id: barId,
    parentId: "root",
    title: firefox ? "Bookmarks Toolbar" : "Bookmarks bar",
    type: "folder",
    childIds: [],
    ...(firefox ? {} : { folderType: "bookmarks-bar" }),
  });
  add({
    id: "other",
    parentId: "root",
    title: "Other bookmarks",
    type: "folder",
    childIds: [],
  });

  const api = {
    nodes,
    barId,
    async getTree() {
      if (failOn.getTree) {
        throw new Error("getTree failed");
      }
      return [tree("root")];
    },
    async get(id) {
      if (!nodes.has(id)) {
        throw new Error("Can't find bookmark for id.");
      }
      return [shape(nodes.get(id))];
    },
    async getChildren(id) {
      const node = nodes.get(id);
      if (!node?.childIds) {
        throw new Error("Can't find parent bookmark for id.");
      }
      return node.childIds.map((childId) => shape(nodes.get(childId)));
    },
    async create({ parentId, title, url }) {
      if (failOn.create) {
        throw new Error("create failed");
      }
      const parent = nodes.get(parentId);
      const node = add({
        id: String(nextId++),
        parentId,
        title: title || "",
        ...(url
          ? { url, type: "bookmark" }
          : { type: "folder", childIds: [] }),
      });
      parent.childIds.push(node.id);
      return shape(node);
    },
    async update(id, changes) {
      const node = nodes.get(id);
      Object.assign(node, changes);
      return shape(node);
    },
    childrenOf(id) {
      return nodes.get(id).childIds.map((childId) => nodes.get(childId));
    },
  };
  return api;
}

export function createFakeWindows({ failFocus = false } = {}) {
  return {
    calls: [],
    async update(windowId, props) {
      this.calls.push([windowId, props]);
      if (failFocus) {
        throw new Error("focus failed");
      }
      return { id: windowId, ...props };
    },
  };
}
