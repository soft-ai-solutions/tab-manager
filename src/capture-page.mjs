// Screenshot code that runs inside the photographed page (see capture.mjs).
//
// scripting.executeScript sends each exported function as text, so none of
// them may use an import or anything else from this module.

/** Finds what scrolls, prepares the page and returns its measurements. */
export function pagePrepare(idleMs) {
  globalThis.__tabManagerCapture?.restore();

  const root = document.scrollingElement || document.documentElement;
  const range = (element) => element.scrollHeight - element.clientHeight;
  const isLocked = [root, document.body].some(
    (element) =>
      element && /^(hidden|clip)$/.test(getComputedStyle(element).overflowY),
  );

  function* everyElement(scope) {
    for (const element of scope.querySelectorAll("*")) {
      yield element;
      if (element.shadowRoot) {
        yield* everyElement(element.shadowRoot);
      }
    }
  }

  // Many web apps scroll a box inside a page that does not scroll itself.
  function findInnerScroller() {
    let best = null;
    let bestArea = innerWidth * innerHeight * 0.3;
    for (const element of everyElement(document)) {
      if (range(element) <= 1 || element.clientHeight < 100) {
        continue;
      }
      if (!/^(auto|scroll|overlay)$/.test(getComputedStyle(element).overflowY)) {
        continue;
      }
      const box = element.getBoundingClientRect();
      const width = Math.min(box.right, innerWidth) - Math.max(box.left, 0);
      const height = Math.min(box.bottom, innerHeight) - Math.max(box.top, 0);
      if (width > 0 && height > 0 && width * height > bestArea) {
        best = element;
        bestArea = width * height;
      }
    }
    return best;
  }

  const pageScrolls = !isLocked && range(root) > innerHeight * 0.1;
  const inner = pageScrolls ? null : findInnerScroller();
  const scroller = inner || root;
  const startTop = scroller.scrollTop;
  const changed = new Map();

  function setStyle(element, property, value) {
    const saved = changed.get(element) || new Map();
    if (!saved.has(property)) {
      saved.set(property, [
        element.style.getPropertyValue(property),
        element.style.getPropertyPriority(property),
      ]);
    }
    changed.set(element, saved);
    element.style.setProperty(property, value, "important");
  }

  function resetStyle(element, property) {
    const saved = changed.get(element)?.get(property);
    if (!saved) {
      return;
    }
    if (saved[0]) {
      element.style.setProperty(property, saved[0], saved[1]);
    } else {
      element.style.removeProperty(property);
      if (element.getAttribute("style") === "") {
        element.removeAttribute("style");
      }
    }
  }

  function containsScroller(element) {
    for (let node = inner; node; node = node.parentNode || node.host) {
      if (node === element) {
        return true;
      }
    }
    return false;
  }

  // Bars that stay on screen would be repeated in every picture. Sticky ones
  // go back to their own place; fixed ones show once: at the top or the end.
  function arrangeFloating(isFirst, isLast) {
    for (const element of everyElement(document)) {
      if (!element.style || element === inner) {
        continue;
      }
      const position = getComputedStyle(element).position;
      if (position === "sticky") {
        if (!inner || inner.contains(element)) {
          setStyle(element, "position", "relative");
          for (const side of ["top", "right", "bottom", "left"]) {
            setStyle(element, side, "auto");
          }
        }
        continue;
      }
      if (position !== "fixed" || containsScroller(element)) {
        continue;
      }
      const box = element.getBoundingClientRect();
      const isBackdrop =
        box.width >= innerWidth * 0.9 && box.height >= innerHeight * 0.9;
      const atBottom = box.top + box.height / 2 > innerHeight / 2;
      if (isBackdrop || (atBottom ? isLast : isFirst)) {
        resetStyle(element, "opacity");
      } else {
        setStyle(element, "transition", "none");
        setStyle(element, "opacity", "0");
      }
    }
  }

  let timer;
  const state = {
    restore() {
      clearTimeout(timer);
      for (const [element, saved] of changed) {
        for (const property of saved.keys()) {
          resetStyle(element, property);
        }
      }
      changed.clear();
      scroller.scrollTo({ top: startTop, behavior: "instant" });
      if (globalThis.__tabManagerCapture === state) {
        delete globalThis.__tabManagerCapture;
      }
    },
    // The popup can close at any time: the page then puts itself back.
    keepAlive() {
      clearTimeout(timer);
      timer = setTimeout(state.restore, idleMs);
    },
    measure() {
      return {
        top: scroller.scrollTop,
        contentHeight: scroller.scrollHeight,
        viewHeight: scroller.clientHeight,
      };
    },
    async show(top, isFirst, isLast) {
      state.keepAlive();
      scroller.scrollTo({ top, behavior: "instant" });
      arrangeFloating(isFirst, isLast);
      // Two frames: scroll handlers have run and the result is painted.
      // Hidden pages paint no frames, so never wait for them alone.
      const painted = () =>
        Promise.race([
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          ),
          new Promise((done) => setTimeout(done, 300)),
        ]);
      await painted();
      // A header can turn "fixed" because of the scroll itself.
      arrangeFloating(isFirst, isLast);
      await painted();
      return state.measure();
    },
  };
  globalThis.__tabManagerCapture = state;

  try {
    setStyle(scroller, "scroll-snap-type", "none");
    state.keepAlive();

    const paint = (element) =>
      element ? getComputedStyle(element).backgroundColor : "";
    const visible = (color) =>
      color && !/^transparent$|^rgba\(.*,\s*0\)$|\/\s*0\)$/.test(color);
    const area = { left: 0, top: 0, width: root.clientWidth, height: innerHeight };
    if (inner) {
      const box = inner.getBoundingClientRect();
      area.left = Math.max(0, box.left + inner.clientLeft);
      area.top = Math.max(0, box.top + inner.clientTop);
      area.width =
        Math.min(innerWidth, box.left + inner.clientLeft + inner.clientWidth) -
        area.left;
      area.height =
        Math.min(innerHeight, box.top + inner.clientTop + inner.clientHeight) -
        area.top;
    } else {
      area.height = root.clientHeight;
    }
    return {
      ...state.measure(),
      area,
      boxed: Boolean(inner),
      loadedAt: performance.timeOrigin,
      screenWidth: innerWidth,
      screenHeight: innerHeight,
      outputWidth: inner ? innerWidth : root.clientWidth,
      background:
        [paint(inner), paint(document.body), paint(document.documentElement)].find(
          visible,
        ) || "#ffffff",
    };
  } catch (error) {
    state.restore();
    throw error;
  }
}

/** Scrolls to a position and returns where the page really ended up. */
export function pageShow(top, isFirst, isLast) {
  return globalThis.__tabManagerCapture?.show(top, isFirst, isLast) ?? null;
}

/** Puts scroll position and styles back; false when the page was replaced. */
export function pageRestore() {
  const isSamePage = Boolean(globalThis.__tabManagerCapture);
  globalThis.__tabManagerCapture?.restore();
  return isSamePage;
}
