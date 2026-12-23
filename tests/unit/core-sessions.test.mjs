import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  SAVED_SESSION_KEY_PREFIX,
  deleteSavedSession,
  findSavedSessionsBySearch,
  getSavedSessions,
  getSavedSessionsReport,
  restoreSavedSession,
  saveTabSession,
} from "../../src/core.mjs";
import {
  NOW,
  createFakeStorage,
  createFakeTabGroups,
  createFakeTabs,
  makeTab,
} from "../helpers/fake-browser.mjs";

const now = () => NOW;

function record(id, overrides = {}) {
  return {
    id,
    kind: "tab",
    title: `Saved ${id}`,
    createdAt: NOW,
    tabs: [{ title: "A", url: "https://a.example/" }],
    ...overrides,
  };
}

describe("saveTabSession", () => {
  it("saves a single tab under a prefixed key", async () => {
    const storage = createFakeStorage();
    const { session, savedCount, skippedCount } = await saveTabSession(storage, {
      kind: "tab",
      title: "  Docs  ",
      tabs: [makeTab({ title: "Docs page", url: "https://docs.example/?q=1#x" })],
      now,
    });
    assert.equal(savedCount, 1);
    assert.equal(skippedCount, 0);
    assert.equal(session.title, "Docs");
    assert.equal(session.kind, "tab");
    assert.equal(session.color, undefined);
    assert.deepEqual(storage.data[`${SAVED_SESSION_KEY_PREFIX}${session.id}`], session);
    assert.deepEqual(session.tabs, [
      { title: "Docs page", url: "https://docs.example/?q=1#x" },
    ]);
  });

  it("drops unsafe addresses from a group and keeps the rest", async () => {
    const storage = createFakeStorage();
    const result = await saveTabSession(storage, {
      kind: "group",
      title: "",
      color: "purple",
      fallbackGroupTitle: "Unnamed group",
      tabs: [
        makeTab({ url: "https://ok.example/" }),
        makeTab({ url: "https://user:pw@secret.example/" }),
        makeTab({ url: "javascript:alert(1)" }),
        makeTab({ url: "chrome://settings" }),
        makeTab({ url: "file:///etc/passwd" }),
        { title: "no url" },
        null,
      ],
      now,
    });
    assert.equal(result.savedCount, 1);
    assert.equal(result.skippedCount, 6);
    assert.equal(result.session.title, "Unnamed group");
    assert.equal(result.session.color, "purple");
  });

  it("normalises unknown colours and long titles", async () => {
    const storage = createFakeStorage();
    const { session } = await saveTabSession(storage, {
      kind: "group",
      title: "x".repeat(500),
      color: "#ff0000",
      tabs: [makeTab({ title: "y".repeat(500) })],
      now,
    });
    assert.equal(session.color, "grey");
    assert.equal(session.title.length, 300);
    assert.equal(session.tabs[0].title.length, 300);
  });

  it("falls back to the tab title or address for a single tab", async () => {
    const storage = createFakeStorage();
    const titled = await saveTabSession(storage, {
      kind: "tab",
      tabs: [makeTab({ title: "Page" })],
      now,
    });
    assert.equal(titled.session.title, "Page");
    const untitled = await saveTabSession(storage, {
      kind: "tab",
      tabs: [makeTab({ title: 42, url: "https://x.example/" })],
      now,
    });
    assert.equal(untitled.session.title, "https://x.example/");
  });

  it("rejects bad input without writing anything", async () => {
    const storage = createFakeStorage();
    await assert.rejects(saveTabSession(storage, {}), TypeError);
    await assert.rejects(saveTabSession(storage), TypeError);
    await assert.rejects(
      saveTabSession(storage, { kind: "tab", tabs: [makeTab(), makeTab()] }),
      TypeError,
    );
    await assert.rejects(
      saveTabSession(storage, { kind: "group", tabs: [makeTab({ url: "ftp://x" })] }),
      /No safe web addresses/,
    );
    await assert.rejects(
      saveTabSession(storage, { kind: "tab", tabs: [makeTab()], now: () => NaN }),
      /timestamp/,
    );
    await assert.rejects(
      saveTabSession({}, { kind: "tab", tabs: [makeTab()] }),
      /unavailable/,
    );
    assert.deepEqual(storage.data, {});
  });

  it("surfaces storage quota errors", async () => {
    const storage = createFakeStorage({}, { failOn: { set: true } });
    await assert.rejects(
      saveTabSession(storage, { kind: "tab", tabs: [makeTab()], now }),
      /quota/,
    );
  });

  it("creates unique ids even without crypto.randomUUID", async () => {
    const storage = createFakeStorage();
    const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    Object.defineProperty(globalThis, "crypto", { value: {}, configurable: true });
    try {
      const a = await saveTabSession(storage, { kind: "tab", tabs: [makeTab()], now });
      const b = await saveTabSession(storage, { kind: "tab", tabs: [makeTab()], now });
      assert.notEqual(a.session.id, b.session.id);
    } finally {
      Object.defineProperty(globalThis, "crypto", original);
    }
  });
});

describe("getSavedSessions", () => {
  it("returns valid sessions newest first and skips damaged ones", async () => {
    const storage = createFakeStorage({
      bookmarkSyncEnabled: true,
      [`${SAVED_SESSION_KEY_PREFIX}a`]: record("a", { createdAt: 1 }),
      [`${SAVED_SESSION_KEY_PREFIX}b`]: record("b", {
        kind: "group",
        createdAt: 2,
        color: "nope",
        tabs: [
          { title: "1", url: "https://1.example/" },
          { title: "2", url: "https://2.example/" },
        ],
      }),
      [`${SAVED_SESSION_KEY_PREFIX}wrong-key`]: record("c"),
      [`${SAVED_SESSION_KEY_PREFIX}d`]: record("d", { tabs: [] }),
      [`${SAVED_SESSION_KEY_PREFIX}e`]: record("e", {
        tabs: [{ title: "x", url: "javascript:alert(1)" }],
      }),
      [`${SAVED_SESSION_KEY_PREFIX}f`]: "garbage",
      [`${SAVED_SESSION_KEY_PREFIX}g`]: record("g", {
        tabs: [
          { title: "1", url: "https://1.example/" },
          { title: "2", url: "https://2.example/" },
        ],
      }),
      [`${SAVED_SESSION_KEY_PREFIX}h`]: record("h", { tabs: [{ url: "https://x.example/" }] }),
      [`${SAVED_SESSION_KEY_PREFIX}i`]: record("i", { createdAt: "yesterday" }),
    });
    const report = await getSavedSessionsReport(storage);
    assert.deepEqual(
      report.sessions.map((session) => session.id),
      ["b", "a"],
    );
    assert.equal(report.invalid, 7);
    assert.equal(report.sessions[0].color, "grey");
    assert.deepEqual(
      (await getSavedSessions(storage)).map((session) => session.id),
      ["b", "a"],
    );
  });

  it("throws when storage is broken rather than pretending it is empty", async () => {
    await assert.rejects(getSavedSessions({}), TypeError);
    await assert.rejects(
      getSavedSessions(createFakeStorage({}, { failOn: { get: true } })),
      /get failed/,
    );
    const weird = { local: { get: async () => [], set: async () => {} } };
    await assert.rejects(getSavedSessions(weird), /invalid/);
  });
});

describe("findSavedSessionsBySearch", () => {
  const sessions = [
    record("a", { title: "Çalışma", tabs: [{ title: "Rapor", url: "https://rapor.example/" }] }),
    record("b", { title: "Recipes", tabs: [{ title: "Crème brûlée", url: "https://food.example/" }] }),
    { id: "c", title: undefined, tabs: undefined },
  ];

  it("returns everything for an empty query (as a copy)", () => {
    const all = findSavedSessionsBySearch(sessions, " ");
    assert.equal(all.length, 3);
    assert.notEqual(all, sessions);
  });

  it("matches titles, tab titles and addresses ignoring accents", () => {
    assert.deepEqual(findSavedSessionsBySearch(sessions, "calisma").map((s) => s.id), ["a"]);
    assert.deepEqual(findSavedSessionsBySearch(sessions, "creme brulee").map((s) => s.id), ["b"]);
    assert.deepEqual(findSavedSessionsBySearch(sessions, "rapor.example").map((s) => s.id), ["a"]);
    assert.deepEqual(findSavedSessionsBySearch(sessions, "rapor food"), []);
  });
});

describe("deleteSavedSession", () => {
  it("deletes an existing record, even a damaged one, and reports missing ones", async () => {
    const storage = createFakeStorage({
      [`${SAVED_SESSION_KEY_PREFIX}a`]: record("a"),
      [`${SAVED_SESSION_KEY_PREFIX}bad`]: "garbage",
      other: 1,
    });
    assert.equal(await deleteSavedSession(storage, "a"), true);
    assert.equal(await deleteSavedSession(storage, "bad"), true);
    assert.equal(await deleteSavedSession(storage, "a"), false);
    assert.deepEqual(storage.data, { other: 1 });
  });

  it("validates input", async () => {
    await assert.rejects(deleteSavedSession(createFakeStorage(), ""), TypeError);
    await assert.rejects(deleteSavedSession(createFakeStorage(), 5), TypeError);
    const noRemove = { local: { get: async () => ({}), set: async () => {} } };
    await assert.rejects(deleteSavedSession(noRemove, "a"), /cannot remove/);
  });
});

describe("restoreSavedSession", () => {
  const groupRecord = record("g", {
    kind: "group",
    title: "Work",
    color: "red",
    tabs: [
      { title: "1", url: "https://1.example/" },
      { title: "2", url: "https://2.example/" },
      { title: "3", url: "https://3.example/" },
    ],
  });
  const storageWith = (...records) =>
    createFakeStorage(
      Object.fromEntries(records.map((r) => [`${SAVED_SESSION_KEY_PREFIX}${r.id}`, r])),
    );

  it("reopens a group with its name and colour, first tab focused", async () => {
    const tabs = createFakeTabs([]);
    const groups = createFakeTabGroups(tabs);
    const result = await restoreSavedSession(storageWith(groupRecord), tabs, groups, "g");
    assert.deepEqual(result, {
      opened: 3,
      failed: 0,
      grouped: true,
      groupFailed: false,
      renameFailed: false,
    });
    assert.deepEqual(
      tabs.all.map((tab) => [tab.url, tab.active]),
      [
        ["https://1.example/", true],
        ["https://2.example/", false],
        ["https://3.example/", false],
      ],
    );
    const [group] = tabs.groups.values();
    assert.equal(group.title, "Work");
    assert.equal(group.color, "red");
  });

  it("switches to the first tab only after every tab is open and grouped", async () => {
    // The browser closes the popup when the active tab changes, which stops the restore.
    const tabs = createFakeTabs([]);
    const groups = createFakeTabGroups(tabs);
    let renamedBeforeSwitch = false;
    const update = tabs.update.bind(tabs);
    tabs.update = (tabId, props) => {
      renamedBeforeSwitch = groups.calls.length === 1;
      return update(tabId, props);
    };
    await restoreSavedSession(storageWith(groupRecord), tabs, groups, "g");
    const steps = tabs.calls.filter(([name]) => ["create", "group", "update"].includes(name));
    assert.deepEqual(
      steps.map(([name]) => name),
      ["create", "create", "create", "group", "update"],
    );
    assert.ok(steps.slice(0, 3).every(([, props]) => props.active === false));
    assert.deepEqual(steps.at(-1), ["update", tabs.all[0].id, { active: true }]);
    assert.equal(renamedBeforeSwitch, true);
  });

  it("still reports the opened tabs when switching to the first one fails", async () => {
    const tabs = createFakeTabs([], { failOn: { update: true } });
    const result = await restoreSavedSession(storageWith(record("t")), tabs, undefined, "t");
    assert.equal(result.opened, 1);
    assert.equal(result.failed, 0);
  });

  it("reopens a single tab without grouping", async () => {
    const tabs = createFakeTabs([]);
    const result = await restoreSavedSession(storageWith(record("t")), tabs, undefined, "t");
    assert.equal(result.opened, 1);
    assert.equal(result.grouped, false);
    assert.equal(tabs.groups.size, 0);
  });

  it("keeps opened tabs when some tabs or the group fail", async () => {
    const tabs = createFakeTabs([], {
      failOn: {
        create: (props) => props.url === "https://2.example/",
        createInvalid: (props) => props.url === "https://3.example/",
      },
    });
    const result = await restoreSavedSession(storageWith(groupRecord), tabs, undefined, "g");
    assert.equal(result.opened, 1);
    assert.equal(result.failed, 2);
    assert.equal(result.grouped, true);
    assert.equal(result.renameFailed, true);

    for (const failOn of [{ group: true }, { groupInvalid: true }]) {
      const broken = createFakeTabs([], { failOn });
      const outcome = await restoreSavedSession(storageWith(groupRecord), broken, undefined, "g");
      assert.equal(outcome.opened, 3);
      assert.equal(outcome.groupFailed, true);
    }

    const noGroupApi = createFakeTabs([]);
    delete noGroupApi.group;
    assert.equal(
      (await restoreSavedSession(storageWith(groupRecord), noGroupApi, undefined, "g")).groupFailed,
      true,
    );

    const renameFails = createFakeTabs([]);
    const result2 = await restoreSavedSession(
      storageWith(groupRecord),
      renameFails,
      createFakeTabGroups(renameFails, { failOn: { update: true } }),
      "g",
    );
    assert.equal(result2.renameFailed, true);
  });

  it("fails for a missing record or missing API", async () => {
    await assert.rejects(
      restoreSavedSession(storageWith(), createFakeTabs([]), undefined, "x"),
      /not found/,
    );
    await assert.rejects(restoreSavedSession(storageWith(), {}, undefined, "x"), TypeError);
  });
});
