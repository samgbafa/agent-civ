const inside = (el) => Boolean(el.closest?.(".decision, .inbox, #dock"));
function control(el) {
  const button = el.closest?.("button, a[href], input, textarea"), key = button?.dataset.k;
  if (!button) return null;
  const option = key?.startsWith("option:"), card = button.closest(".decision")?.dataset.id;
  return { card, option, answers: option || key?.startsWith("send:answer:") || key === "done", meaning: JSON.stringify([card, key, option ? button.dataset.terms : button.href ?? button.textContent]) };
}
export function protectChoices(doc, win, repaint, moved, { now = Date.now, later = setTimeout, cancel = clearTimeout } = {}) {
  let press, held = false, missing, last = -Infinity, quietUntil = -Infinity, quiet = [];
  const paused = (target, at) => target?.answers && at < quietUntil && quiet.includes(target.card);
  const resume = () => { if (held) { held = false; repaint(); } };
  const forget = () => { press = null; cancel(missing); };
  const clear = () => { forget(); resume(); };
  doc.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    clear();
    held = inside(e.target);
    const target = control(e.target), at = now();
    if (held) last = at;
    press = { ...target, inside: held, at, tooSoon: paused(target, at) };
  }, true);
  doc.addEventListener("scroll", (e) => {
    if (press) press.scrolled = true;
    if (inside(e.target)) last = now();
  }, true);
  doc.addEventListener("pointercancel", (e) => { if (e.isPrimary) clear(); }, true);
  doc.addEventListener("pointerup", (e) => {
    if (!e.isPrimary || !press) return;
    const p = press; p.at = now();
    if (p.inside) last = p.at;
    later(() => { if (!press || press === p) resume(); }, 0);
    if (p.inside && p.option) missing = later(() => { if (!p.scrolled) moved(p.card); }, 400);
  }, true);
  doc.addEventListener("click", (e) => {
    const p = press;
    forget();
    if (e.detail <= 0) return;
    const target = control(e.target), here = inside(e.target), tooSoon = here && target?.answers && (p?.tooSoon || paused(target, now()));
    if (!tooSoon && (!p || now() - p.at > 1500 || !(p.inside || here) || p.meaning === target?.meaning)) return;
    e.preventDefault(); e.stopImmediatePropagation(); moved(target?.card ?? p?.card);
  }, true);
  for (const event of ["blur", "pagehide"]) win.addEventListener(event, clear);
  return {
    held: () => held,
    /** Whether nothing was tapped or scrolled for a while, so that things may move. */
    calm: (ms) => now() - last >= ms,
    /** These cards have just moved, or are about to for so many ms. Nobody can have aimed at what is under the finger now. */
    pauseAnswers(cards, moving = 0) {
      quiet = [cards].flat();
      quietUntil = now() + moving + 300; // by then, whoever taps has seen where things are
    },
  };
}
