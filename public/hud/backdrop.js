// The land around the capital behind the faces on the start page, as a still picture. Only Mist has it. It is drawn once, when the page is there
// and nobody touches it, and again only when that land or the look has changed. Without it, the page is the same.
import { look } from "/look.js";
import { h } from "./dom.js";
import { game } from "./game.js";

const SHARPEST = 2; // dots for each px. It fades away, so more would not show
const SOON_MS = 400;

/** @param isCalm whether nobody touches or moves the page just now */
export function backdrop(isCalm) {
  const el = h("div", { class: "land-behind", "aria-hidden": "true" });
  let drawn = "", state = null, ground = "", timer = null; // ground: what of the state is in the picture
  function groundOf(now) {
    if (state !== now) [state, ground] = [now, JSON.stringify([game.towns.map((t) => [t.id, t.q, t.r, t.color, t.improvements.map((i) => [i.q, i.r, i.kind, i.status])]), now.explored.length])];
    return ground;
  }
  const wanted = () => (look().id === "mist" && el.clientWidth ? [look().mode, el.clientWidth, el.clientHeight, groundOf(game.state)].join() : "");
  async function draw() {
    timer = null;
    const sign = wanted();
    if (!sign || sign === drawn) return;
    if (!isCalm() || document.hidden) return later();
    drawn = sign; // also when it fails: it would fail again
    try {
      const { capitalBackdrop } = await import("/strategic/capital-backdrop.js");
      const picture = await capitalBackdrop(game.world, game.state, { width: el.clientWidth, height: el.clientHeight, dpr: Math.min(devicePixelRatio, SHARPEST), mode: look().mode });
      if (drawn !== sign) return; // there is a newer one
      el.replaceChildren(picture);
      el.classList.add("there");
    } catch (error) {
      console.warn("No picture of the land:", error);
    }
  }
  function later() { timer ??= setTimeout(draw, SOON_MS); }
  return { el, update() {
    const sign = wanted();
    if (sign && sign !== drawn) later();
  } };
}
