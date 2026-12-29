// A long press with a finger or a right click on something in a list: it opens what else one can do with it. What can be lifted
// follows the finger instead, and opens that only when it is let go where it was.
const HOLD_MS = 450, SLIP = 10; // px that a resting finger may move

/**
 * @param pick (target) => the element that is meant, or null
 * @param open (element) => shows what one can do with it
 * @param lift (element) => { move(dx, dy), drop(done) }, or null when it cannot be dragged. done: false when it was not moved, or called off
 */
export function onHold(box, pick, open, lift = () => null) {
  let press = null, swallow = false; // swallow: the click that comes when the finger is lifted is none
  const forget = () => { clearTimeout(press?.timer); press = null; };
  box.addEventListener("pointerdown", (e) => {
    press?.held?.drop(false);
    forget();
    swallow = false;
    const el = e.isPrimary && !e.button && pick(e.target);
    if (!el) return;
    const mine = press = { el, x: e.clientX, y: e.clientY, held: null, moved: false };
    mine.timer = setTimeout(() => {
      mine.held = lift(el);
      if (!mine.held && e.pointerType === "mouse") return; // a mouse has another button for that
      swallow = true;
      if (mine.held) return;
      forget();
      open(el);
    }, HOLD_MS);
  });
  addEventListener("pointermove", (e) => {
    if (!press || !e.isPrimary) return;
    const dx = e.clientX - press.x, dy = e.clientY - press.y;
    if (Math.hypot(dx, dy) > SLIP) press.moved = true;
    if (!press.moved) return;
    if (press.held) press.held.move(dx, dy);
    else forget(); // it scrolls
  });
  const end = (e) => {
    if (!press || !e.isPrimary) return;
    const { el, held, moved } = press;
    forget();
    if (!held) return;
    held.drop(moved && e.type === "pointerup");
    if (!moved && e.type === "pointerup") open(el);
  };
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
  box.addEventListener("touchmove", (e) => press?.held && e.preventDefault(), { passive: false }); // or the page would scroll with it
  box.addEventListener("click", (e) => {
    if (!swallow || !e.detail) return;
    swallow = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  box.addEventListener("contextmenu", (e) => {
    const el = pick(e.target);
    if (!el) return;
    e.preventDefault();
    if (press) return; // Android sends it in the middle of a long press, which has its own end
    if (!swallow) open(el);
  });
}
