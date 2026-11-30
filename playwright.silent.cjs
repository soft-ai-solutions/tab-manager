/* eslint-disable -- byte-identical copy of the workspace silent-tests helper; the canonical file is checked there */
// @ts-nocheck
// playwright.silent.cjs - silent-tests helper, version 1.
// Workspace rule: ~/Projects/.cursor/rules/16-silent-tests.mdc
// Canonical copy: ~/Projects/.cursor/silent-tests/playwright.silent.cjs (project copies stay byte-identical;
// `node ~/Projects/.cursor/silent-tests/check-silent-tests.mjs --sync` refreshes them).
//
// Every browser that Playwright opens in this process stays silent: no sound reaches the Mac speakers.
// Load it once, before the first launch (the module patches Playwright's shared client prototypes):
//   playwright.config.*  : import './playwright.silent.cjs';   (or require(...) in a CJS config)
//   ESM script (.mjs)    : import '../playwright.silent.cjs';
//   CJS script (.cjs)    : require('../playwright.silent.cjs');
//
// Layers (each one alone already silences its engine; together nothing gets through):
//   1. Chromium: --mute-audio. Firefox: media.volume_scale = 0.0.
//   2. Every context, every engine (WebKit included), every frame: an init script that routes Web Audio
//      through a zero-gain sink, plays media elements muted at volume 0 and speaks speechSynthesis at volume 0.
//      Page-visible state (AudioContext.state, el.muted, el.volume, events) stays exactly what the page set,
//      so tests behave the same; only the output is silent.
'use strict';

const path = require('node:path');
const { createRequire } = require('node:module');

const VERSION = 1;
const PATCHED = Symbol.for('silent-tests.patched');

/* Runs inside the page before any page script. Must stay self-contained (it is serialised with toString). */
function silencePage() {
  const g = globalThis;
  if (g.__silentTests) return;
  const report = { version: 1, mediaElements: 0, audioSinks: 0, utterances: 0 };
  Object.defineProperty(g, '__silentTests', { value: report, enumerable: false });

  // Media elements: real output muted at volume 0, page-visible muted/volume kept as the page set them.
  const MediaEl = g.HTMLMediaElement;
  const MP = MediaEl && MediaEl.prototype;
  const mutedD = MP && Object.getOwnPropertyDescriptor(MP, 'muted');
  const volumeD = MP && Object.getOwnPropertyDescriptor(MP, 'volume');
  if (MP && mutedD && mutedD.get && mutedD.set && volumeD && volumeD.get && volumeD.set) {
    const wanted = new WeakMap();
    const state = (el) => {
      let s = wanted.get(el);
      if (!s) {
        s = { muted: mutedD.get.call(el), volume: volumeD.get.call(el) };
        wanted.set(el, s);
        report.mediaElements++;
      }
      return s;
    };
    const silence = (el) => {
      state(el);
      if (!mutedD.get.call(el)) mutedD.set.call(el, true);
      if (volumeD.get.call(el) !== 0) volumeD.set.call(el, 0);
    };
    const changed = (el) => el.dispatchEvent(new Event('volumechange'));
    report.realMuted = (el) => mutedD.get.call(el);
    report.realVolume = (el) => volumeD.get.call(el);

    Object.defineProperty(MP, 'muted', {
      configurable: true,
      enumerable: mutedD.enumerable,
      get() { return state(this).muted; },
      set(value) {
        const s = state(this);
        const next = !!value;
        const differs = s.muted !== next;
        s.muted = next;
        silence(this);
        if (differs) changed(this);
      },
    });
    Object.defineProperty(MP, 'volume', {
      configurable: true,
      enumerable: volumeD.enumerable,
      get() { return state(this).volume; },
      set(value) {
        const n = Number(value);
        if (!Number.isFinite(n)) throw new TypeError("Failed to set the 'volume' property on 'HTMLMediaElement': The provided double value is non-finite.");
        if (n < 0 || n > 1) throw new DOMException(`The volume provided (${n}) is outside the range [0, 1].`, 'IndexSizeError');
        const s = state(this);
        const differs = s.volume !== n;
        s.volume = n;
        silence(this);
        if (differs) changed(this);
      },
    });
    const play = MP.play;
    MP.play = function play_() { silence(this); return play.apply(this, arguments); };
    const createElement = g.Document && g.Document.prototype.createElement;
    if (createElement) {
      g.Document.prototype.createElement = function createElement_() {
        const el = createElement.apply(this, arguments);
        if (el instanceof MediaEl) silence(el);
        return el;
      };
    }
    if (typeof g.Audio === 'function') {
      g.Audio = new Proxy(g.Audio, {
        construct(target, args, newTarget) { const el = Reflect.construct(target, args, newTarget); silence(el); return el; },
      });
    }
    // Parser-created and autoplay elements: muted before the first byte loads. Media events are not composed,
    // so they never leave a shadow root: every shadow root gets its own capture listeners.
    const watch = (target) => {
      for (const type of ['loadstart', 'play', 'playing']) {
        target.addEventListener(type, (e) => { if (e.target instanceof MediaEl) silence(e.target); }, true);
      }
    };
    watch(g);
    const attachShadow = g.Element && g.Element.prototype.attachShadow;
    if (attachShadow) {
      g.Element.prototype.attachShadow = function attachShadow_() {
        const root = attachShadow.apply(this, arguments);
        watch(root);
        return root;
      };
    }
  }

  // Web Audio: every connection to a live destination goes through one zero-gain sink per destination.
  // The context keeps running (timing, state and analysers before the destination behave normally).
  const AN = g.AudioNode && g.AudioNode.prototype;
  const Dest = g.AudioDestinationNode;
  if (AN && Dest && typeof AN.connect === 'function') {
    const connect = AN.connect;
    const disconnect = AN.disconnect;
    const Offline = g.OfflineAudioContext;
    const sinks = new WeakMap();
    const live = (node) => node instanceof Dest && !(Offline && node.context instanceof Offline);
    const sinkFor = (dest) => {
      let sink = sinks.get(dest);
      if (!sink) {
        sink = dest.context.createGain();
        sink.gain.value = 0;
        connect.call(sink, dest);
        sinks.set(dest, sink);
        report.audioSinks++;
      }
      return sink;
    };
    report.sinkGain = (dest) => (sinks.get(dest) ? sinks.get(dest).gain.value : null);
    AN.connect = function connect_(target) {
      if (live(target)) {
        const args = Array.prototype.slice.call(arguments);
        args[0] = sinkFor(target);
        connect.apply(this, args);
        return target;
      }
      return connect.apply(this, arguments);
    };
    AN.disconnect = function disconnect_(target) {
      if (arguments.length && live(target) && sinks.has(target)) {
        const args = Array.prototype.slice.call(arguments);
        args[0] = sinks.get(target);
        return disconnect.apply(this, args);
      }
      return disconnect.apply(this, arguments);
    };
  }

  // Speech synthesis is spoken by the OS (Chromium's --mute-audio does not cover it): speak at volume 0.
  const synth = g.speechSynthesis;
  const SP = synth && Object.getPrototypeOf(synth);
  if (SP && typeof SP.speak === 'function') {
    const speak = SP.speak;
    SP.speak = function speak_(utterance) {
      try { if (utterance) utterance.volume = 0; } catch (_) { /* keep speaking silently even if volume is read-only */ }
      report.utterances++;
      return speak.apply(this, arguments);
    };
  }
}

const INIT_SCRIPT = `(${silencePage.toString()})();`;

/** Launch options with the engine-level mute merged in; config `launchOptions` are never dropped. */
function silentLaunchOptions(browserType, options) {
  const name = typeof browserType.name === 'function' ? browserType.name() : '';
  if (name !== 'chromium' && name !== 'firefox') return options;
  const pw = browserType._playwright;
  const underRunner = process.env.TEST_WORKER_INDEX !== undefined;
  const hasDefaults = !!pw && '_defaultLaunchOptions' in pw;
  // The runner hands config launchOptions over through _defaultLaunchOptions. If a future Playwright moves it,
  // adding args here would replace the config's args: skip layer 1 then; the init script still silences.
  if (underRunner && !hasDefaults) return options;
  const merged = { ...((hasDefaults && pw._defaultLaunchOptions) || {}), ...(options || {}) };
  if (name === 'chromium') {
    const args = Array.isArray(merged.args) ? merged.args : [];
    merged.args = args.includes('--mute-audio') ? args : [...args, '--mute-audio'];
  } else {
    merged.firefoxUserPrefs = { ...(merged.firefoxUserPrefs || {}), 'media.volume_scale': '0.0' };
  }
  return merged;
}

async function silenceContext(context) {
  if (context && typeof context.addInitScript === 'function') await context.addInitScript({ content: INIT_SCRIPT });
  return context;
}

function wrap(proto, key, make) {
  const original = proto[key];
  if (typeof original === 'function') proto[key] = make(original);
}

function patchBrowser(browser) {
  const proto = browser && Object.getPrototypeOf(browser);
  if (!proto || proto[PATCHED]) return browser;
  Object.defineProperty(proto, PATCHED, { value: VERSION });
  wrap(proto, 'newContext', (orig) => async function newContext(...a) { return silenceContext(await orig.apply(this, a)); });
  // Playwright Test's reuse mode (UI / VS Code "show browser"). Reset may drop init scripts, so add them every time.
  wrap(proto, '_newContextForReuse', (orig) => async function _newContextForReuse(...a) { return silenceContext(await orig.apply(this, a)); });
  return browser;
}

function patchPlaywright(pw) {
  const proto = pw && pw.chromium && Object.getPrototypeOf(pw.chromium);
  if (!proto || proto[PATCHED]) return false;
  Object.defineProperty(proto, PATCHED, { value: VERSION });
  wrap(proto, 'launch', (orig) => async function launch(options) {
    return patchBrowser(await orig.call(this, silentLaunchOptions(this, options)));
  });
  wrap(proto, 'launchServer', (orig) => async function launchServer(options) {
    return orig.call(this, silentLaunchOptions(this, options));
  });
  wrap(proto, 'launchPersistentContext', (orig) => async function launchPersistentContext(dir, options) {
    const context = await orig.call(this, dir, silentLaunchOptions(this, options));
    if (context && typeof context.browser === 'function' && context.browser()) patchBrowser(context.browser());
    return silenceContext(context);
  });
  wrap(proto, 'connect', (orig) => async function connect(...a) { return patchBrowser(await orig.apply(this, a)); });
  wrap(proto, 'connectOverCDP', (orig) => async function connectOverCDP(...a) {
    const browser = patchBrowser(await orig.apply(this, a));
    for (const context of browser.contexts()) await silenceContext(context);
    return browser;
  });
  return true;
}

/** Every distinct playwright-core reachable from here, the cwd or the entry script (monorepos, pnpm). */
function findPlaywrightCores() {
  const bases = new Set([__dirname, process.cwd()]);
  if (process.argv[1]) bases.add(path.dirname(path.resolve(process.argv[1])));
  const cores = new Set();
  const chain = { 'playwright-core': [], playwright: ['playwright-core'], '@playwright/test': ['playwright', 'playwright-core'] };
  for (const base of bases) {
    for (const [entry, hops] of Object.entries(chain)) {
      try {
        let file = createRequire(path.join(base, 'noop.js')).resolve(entry);
        for (const hop of hops) file = createRequire(file).resolve(hop);
        cores.add(file);
      } catch (_) { /* not installed from this base */ }
    }
  }
  return [...cores];
}

for (const file of findPlaywrightCores()) {
  try { patchPlaywright(require(file)); } catch (_) { /* unusable copy: skip */ }
}

module.exports = { VERSION, INIT_SCRIPT, silencePage, silentLaunchOptions, patchPlaywright, findPlaywrightCores };
