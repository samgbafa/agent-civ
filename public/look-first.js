// How the app looks on this device: today's look, or Mist in light or dark. It runs before anything is drawn, so that nothing flashes. A module would
// come too late for that, so look.js, which the app asks, has it from here. Kept under "look" as { id, mode }. Whatever is not known there means today.
globalThis.civLook ??= (() => {
  const KEY = "look", BARS = { today: "#10263b", light: "#f8f9f7", dark: "#0f1413" }; // of the browser, and of the phone above the app
  const root = globalThis.document?.documentElement, device = globalThis.matchMedia?.("(prefers-color-scheme: dark)"), listeners = new Set();
  const known = (it) => ({ id: it?.id === "mist" ? "mist" : "today", mode: ["dark", "device"].includes(it?.mode) ? it.mode : "light" });
  function kept() {
    try { return known(root && JSON.parse(localStorage.getItem(KEY))); } catch { return known(null); }
  }
  let chosen = kept(), now = {};
  function apply() {
    const { id, mode } = chosen, next = id === "today" || (mode === "device" ? device?.matches : mode === "dark") ? "dark" : "light"; // today's look has no light one
    if (now.id === id && now.mode === next) return;
    now = { id, mode: next };
    if (root?.dataset) {
      root.dataset.changing = ""; // nothing fades from one look to the other: with reduced motion each element would wait for the one around it
      Object.assign(root.dataset, { look: id, mode: next });
      root.offsetWidth;
      delete root.dataset.changing;
    }
    globalThis.document?.querySelector?.('meta[name="theme-color"]')?.setAttribute("content", BARS[id === "today" ? id : next]);
    for (const fn of [...listeners]) fn({ ...now });
  }
  apply();
  device?.addEventListener?.("change", apply);
  globalThis.addEventListener?.("storage", (e) => { // it was changed in another window
    if (e.key !== KEY && e.key !== null) return;
    chosen = kept();
    apply();
  });
  return {
    look: () => ({ ...now }),
    chosenLook: () => ({ ...chosen }),
    onLook(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    setLook(change) {
      chosen = known({ ...chosen, ...change });
      try { localStorage.setItem(KEY, JSON.stringify(chosen)); } catch { /* then it lasts as long as the page */ }
      apply();
    },
  };
})();
