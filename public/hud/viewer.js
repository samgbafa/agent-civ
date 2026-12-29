// A picture on all of the screen, with those that belong to it. Swipe for the next one. Pinch or tap to look closer. On a card that
// takes it, a tap marks a spot to say something about, and looking closer takes two taps.
import { h, live } from "./dom.js";
import { onRender, render } from "./game.js";
import { placeOf } from "./grouped.js";
import { isAway, isThin } from "./link.js";
import { keptPicture } from "./offline.js";
import { addSpot, markable, moveSpot, removeSpots, spotsOn } from "./spots.js";
import { cmd } from "./ui.js";
import { isComing, speakable } from "./voice.js";

const CLOSEST = 8, SWIPE = 56; // times as large as it fits, and px
const DOUBLE_MS = 280; // a second tap within this makes it larger
const MOST = 1000; // letters about one spot
const between = (value, least, most) => Math.min(most, Math.max(least, value));

let viewer = null, refresh = () => {};
onRender(() => viewer?.open && refresh());
/** from: a button with the picture in it. spot: the name of one to open. */
export function enlarge(from, spot = null) {
  const all = [...(from.closest(".choices, .gallery, .decision, .finding-page, .files, .said") ?? from.parentElement).querySelectorAll(".shot-frame button, button.thumb")].map((b) => b.querySelector("img")).filter(Boolean);
  let at = Math.max(0, all.indexOf(from.querySelector("img"))), scale = 1, own = 1; // own: the scale at which it is as large as it is
  const marks = markable.get(from.closest(".gallery")) ?? null, takes = () => Boolean(marks?.can());
  const image = h("img", { alt: "", draggable: "false" }), pins = h("div", { class: "pins" }), sheet = h("div", { class: "sheet" }, image, pins), bar = h("div", { class: "mark-bar" });
  const stage = h("div", { class: "stage", tabindex: 0 }, sheet), name = h("p", { "aria-live": "polite" });
  const step = (by) => { at = (at + by + all.length) % all.length; draw(); };
  const arrow = (by, title) => cmd("step" + by, null, () => step(by), { symbol: by < 0 ? "back" : "forward", cls: "square plain", title });

  function draw() {
    const it = all[at], whole = it.dataset.whole;
    Object.assign(image, { src: it.src, alt: it.alt });
    if (whole) { // the small one stands there until all of it has come. On a thin line only one that this device has
      const show = async (src) => {
        const large = new Image();
        large.src = src;
        await large.decode();
        if (all[at] === it && viewer.open) image.src = src;
      };
      const ifKept = async () => { const kept = await keptPicture(whole); if (kept) await show(kept); };
      (isThin() ? ifKept() : show(whole).catch(ifKept)).catch(() => {});
    }
    name.textContent = [it.alt || it.closest("[data-file]")?.querySelector("strong")?.textContent, all.length > 1 && `${at + 1} of ${all.length}`, whole && isThin() && !isAway() && "Small, because the connection is slow"].filter(Boolean).join(" · ");
    scale = 1;
    lay();
    leave();
  }

  // ---- What the player says about spots
  let active = null, tapped = null; // the spot whose box is open, and the tap that may become a double one
  const here = () => (marks ? spotsOn(marks.card).filter(({ draft }) => draft.src === all[at].dataset.src) : []);
  const isEmpty = ({ draft }) => !draft.text.trim() && !isComing(draft);
  /** Closes the box. A spot about which nothing was said is gone. */
  function leave(next = null) {
    active = next;
    removeSpots(here().filter((s) => s.name !== active?.name && isEmpty(s)));
    mark();
  }
  function mark() {
    const all = here(), can = takes();
    if (active && !all.some((s) => s.name === active.name)) active = null; // sent or removed on another device
    live(pins, [all.map((s) => [s.name, s.draft.x, s.draft.y]), active?.name], () => all.map((s, n) => h("button", { type: "button", class: "pin", "data-k": s.name, "aria-pressed": String(s.name === active?.name),
      "aria-label": `Spot ${n + 1}, ${placeOf(s.draft)}`, vars: { x: s.draft.x + "%", y: s.draft.y + "%" }, onclick: (e) => {
        e.stopPropagation();
        if (can && s.name === active?.name && isEmpty(s)) put(e.clientX, e.clientY);
        else leave(s);
      } }, h("span", null, n + 1))));
    // One that was set stays in reach when the card is closed meanwhile, to read or remove it.
    live(bar, [active?.name, can], () => active ? box(active) : can && [h("p", { class: "soft" }, "Tap a spot to write or speak about it. Tap twice to look closer."),
      cmd("closer", null, () => { const { left, top, width, height } = stage.getBoundingClientRect(); zoom(scale > 1 ? 1 : 2.5, left + width / 2, top + height / 2); }, { symbol: "search", cls: "square plain", title: "Look closer, or see all of it" })]);
    const title = bar.querySelector("strong"), says = active && `${all.findIndex((s) => s.name === active.name) + 1} · ${placeOf(active.draft)}`;
    if (title && title.textContent !== says) title.textContent = says;
    marks?.changed();
  }
  function box(spot) {
    const { draft, name } = spot, text = h("textarea", { "data-draft": name, rows: 2, maxlength: MOST, value: draft.text, placeholder: "What about this spot?", "aria-label": "About this spot", oninput: () => { draft.text = text.value; } });
    return h("form", { class: "spot-box", onsubmit: (e) => { e.preventDefault(); leave(); } },
      h("header", null, h("strong"), cmd("remove", "Remove", () => { removeSpots([spot]); leave(); }, { cls: "plain" }), cmd("set", "Done", null, { submit: true, cls: "main" })),
      speakable(text, draft, "text", undefined, marks.asks));
  }
  function put(clientX, clientY) {
    const { left, top, width, height } = sheet.getBoundingClientRect(), part = (at, size) => between(Math.round((at / size) * 100), 0, 100);
    const x = part(clientX - left, width), y = part(clientY - top, height);
    if (active && isEmpty(active)) { // a slip of the thumb: it goes to where it was meant
      moveSpot(active, x, y);
      return mark();
    }
    leave(addSpot(marks.card, all[at].dataset.src, x, y));
    if (!matchMedia("(pointer: coarse)").matches) bar.querySelector("textarea").focus(); // on a phone the keyboard would cover the picture, and they may want to speak
  }
  /** Gives the picture its size. That is known before it is there. */
  function lay() {
    const it = all[at], here = image.naturalWidth > 0 && image.complete;
    const wide = Number(it.getAttribute("width")) || it.naturalWidth || image.naturalWidth || 1;
    const tall = here ? (wide * image.naturalHeight) / image.naturalWidth : Number(it.getAttribute("height")) || wide;
    const fits = Math.min(1, stage.clientWidth / wide, stage.clientHeight / tall);
    own = 1 / fits;
    sheet.style.width = wide * fits * scale + "px";
    sheet.style.aspectRatio = `${wide} / ${tall}`;
    stage.classList.toggle("near", scale > 1);
  }
  /** Makes it larger or smaller. What was at one place of the screen goes to another, or stays there. */
  function zoom(to, x, y, toX = x, toY = y) {
    const was = sheet.getBoundingClientRect(), across = (x - was.left) / was.width, down = (y - was.top) / was.height;
    scale = between(to, 1, Math.max(CLOSEST, own));
    lay();
    const now = sheet.getBoundingClientRect();
    stage.scrollLeft += now.left + across * now.width - toX;
    stage.scrollTop += now.top + down * now.height - toY;
  }
  image.onload = lay;
  const closer = (x, y) => zoom(scale > 1 ? 1 : Math.max(2, own), x, y);
  stage.onclick = ({ target, clientX, clientY }) => {
    if (!sheet.contains(target)) return active ? leave() : viewer.close();
    if (!takes()) return closer(clientX, clientY);
    const twice = tapped;
    clearTimeout(tapped);
    tapped = twice ? null : setTimeout(() => { tapped = null; if (viewer.open && takes()) put(clientX, clientY); }, DOUBLE_MS);
    if (twice) closer(clientX, clientY);
  };

  let pinch = null, swipe = null; // with two fingers, and with one while all of the picture is in sight
  const spread = ([a, b]) => ({ size: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });
  stage.addEventListener("touchstart", ({ touches }) => {
    sheet.style.translate = "";
    pinch = touches.length === 2 ? { ...spread(touches), scale } : null;
    swipe = touches.length === 1 && scale === 1 && all.length > 1 ? { x: touches[0].clientX, y: touches[0].clientY, by: 0 } : null;
  }, { passive: true });
  stage.addEventListener("touchmove", (e) => {
    if (pinch && e.touches.length === 2) {
      e.preventDefault();
      const now = spread(e.touches);
      zoom((pinch.scale * now.size) / pinch.size, pinch.x, pinch.y, now.x, now.y);
      Object.assign(pinch, { x: now.x, y: now.y });
    } else if (swipe) {
      const by = e.touches[0].clientX - swipe.x, aside = e.touches[0].clientY - swipe.y;
      if (!swipe.by && Math.abs(by) < Math.max(8, Math.abs(aside))) return;
      e.preventDefault();
      swipe.by = by;
      sheet.style.translate = by + "px";
    }
  }, { passive: false });
  for (const end of ["touchend", "touchcancel"]) stage.addEventListener(end, () => {
    sheet.style.translate = "";
    if (end === "touchend" && Math.abs(swipe?.by ?? 0) > SWIPE) step(swipe.by < 0 ? 1 : -1);
    pinch = swipe = null;
  });

  viewer?.remove();
  const size = new ResizeObserver(lay);
  viewer = h("dialog", { class: "viewer", "aria-label": "Picture", onclose: () => { size.disconnect(); clearTimeout(tapped); leave(); viewer.remove(); render(); }, onkeydown: (e) => {
    if (e.target.matches("textarea")) return;
    if (e.key === "Enter" && e.target === stage && takes()) { // without a pointer it begins in the middle
      const { left, top, width, height } = sheet.getBoundingClientRect();
      put(left + width / 2, top + height / 2);
      e.preventDefault();
    }
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (by && all.length > 1 && scale === 1) step(by);
  } }, h("header", null, name, all.length > 1 && [arrow(-1, "The one before"), arrow(1, "The next one")], cmd("shut", null, () => viewer.close(), { symbol: "close", cls: "square plain", title: "Close" })), stage, bar);
  refresh = mark;
  document.body.append(viewer);
  viewer.showModal();
  draw();
  size.observe(stage);
  stage.focus();
  const wanted = spot && here().find((s) => s.name === spot);
  if (wanted) leave(wanted);
}
