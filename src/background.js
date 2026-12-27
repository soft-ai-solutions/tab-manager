// Chromium only. Without this worker every click on the toolbar button starts a new
// browser process before the popup can appear, which takes many seconds while the
// computer is busy. The browser wakes the worker when tabs or windows are used, so the
// process is already there when the click comes. It does no work, keeps nothing and has
// no timer: when the browser is idle, it sleeps.
const { runtime, tabs, windows } = globalThis.chrome;
const stayReady = () => {};

tabs.onActivated.addListener(stayReady);
tabs.onCreated.addListener(stayReady);
tabs.onUpdated.addListener(stayReady);
windows.onFocusChanged.addListener(stayReady);
runtime.onStartup.addListener(stayReady);
