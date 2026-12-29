// The row of towns on a phone, folded into one round button. It opens beside the button and closes by itself once the player lets go.

/**
 * @param inView gives the entry to bring into sight when the row opens
 */
export function foldTowns(button, row, inView, phone, { notices, later = setTimeout, cancel = clearTimeout, doc = row.ownerDocument } = {}) {
  let open = false, byHand = true, timer;
  const fingers = new Set();
  const held = () => fingers.size || !byHand || row.contains(doc.activeElement);
  // The button hides immediately when the map takes over, even while the row is still fading.
  const available = () => button.checkVisibility({ visibilityProperty: true });
  function wait() {
    cancel(timer);
    if (open && !held()) timer = later(() => { if (!held()) set(false); }, 2500);
  }
  function set(next, restoreFocus = true) {
    if (open === next) return;
    open = next;
    if (!open && restoreFocus && phone.matches && row.contains(doc.activeElement) && available()) button.focus({ preventScroll: true });
    row.inert = phone.matches && !open;
    row.classList.toggle("open", open);
    button.setAttribute("aria-expanded", String(open));
    if (open) {
      row.classList.add("fold-motion");
      inView()?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    wait();
  }
  row.inert = phone.matches;
  phone.addEventListener("change", () => {
    row.classList.remove("fold-motion");
    if (phone.matches && row.contains(doc.activeElement) && available()) button.focus({ preventScroll: true });
    set(false);
    row.inert = phone.matches;
  });
  button.addEventListener("click", (e) => {
    byHand = e.detail > 0;
    set(!open);
  });
  row.addEventListener("click", (e) => e.target.closest("li button") && set(false));
  // Touches and not pointers: a pointer is called off as soon as the row scrolls, with the finger still on it. The end is told
  // to what was touched, also when that has left the page meanwhile.
  const lifted = (e) => {
    for (const { identifier } of e.changedTouches) fingers.delete(identifier);
    wait();
  };
  const touch = (e) => {
    if (!open) return;
    for (const { identifier } of e.changedTouches) fingers.add(identifier);
    for (const end of ["touchend", "touchcancel"]) e.target.addEventListener(end, lifted, { passive: true });
    wait();
  };
  for (const el of [button, row, notices]) el?.addEventListener("touchstart", touch, { passive: true });
  // Scroll events also keep coming after the finger lifts. The list's events do not bubble.
  for (const el of [row, notices]) for (const event of ["scroll", "scrollend"]) el?.addEventListener(event, wait, true);
  row.addEventListener("focusin", wait);
  for (const el of [button, row]) el.addEventListener("focusout", ({ relatedTarget: to }) => {
    if (!to || to === button || row.contains(to)) return;
    byHand = true;
    wait();
  });
  doc.addEventListener("pointerdown", (e) => {
    // When the row closes, the notices move. Don't move a button under a finger that's tapping it.
    if (!fingers.size && !row.contains(e.target) && !button.contains(e.target) && !notices?.contains(e.target)) set(false);
  }, true);
  doc.addEventListener("keydown", (e) => {
    if (!open || e.key !== "Escape" || e.defaultPrevented || e.target.closest?.("dialog[open]")) return;
    if (available()) {
      e.preventDefault();
      e.stopPropagation(); // only a visible fold owns Escape
    }
    set(false);
  });
  return {
    close: () => set(false),
    syncVisibility(hidden) {
      if (open && (hidden || !available())) set(false, false);
    },
  };
}
