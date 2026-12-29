// What every kind of card has in the same place. The line high on it: "Details" opens in place right below, "Full card" leads to the card's
// own page. And the links that the player needs, right above the choices.
import { copy, h, isHere, markdown, wayTo } from "./dom.js";
import { icon } from "./icons.js";
import { address } from "./route.js";
import { cmd, toast } from "./ui.js";

/** The links of a card, see card-links.js, each a line for a thumb. It always says which site it opens: the words are the agent's.
 * Beside it, the address to copy: also without a connection, or for another device. */
export const linkLines = (links) => links.map(({ words, address: to, note }, n) => {
  const url = new URL(to), here = isHere(url);
  return [h("div", { class: "card-way" }, h("a", { class: "card-link", href: to, title: to, "data-k": "link:" + n, ...wayTo(here) }, icon("leave", 22), h("span", null, words), h("small", null, here ? "on this map" : url.protocol === "http:" ? url.origin : url.host)),
    cmd("copy-link:" + n, "Copy", async () => toast(await copy(to) ? "The link is copied" : "This browser does not let the map copy it"), { cls: "plain quiet", title: "Copy the link to " + url.host })),
    note && h("div", { class: "prose soft" }, markdown(note))];
});

const HEAD = 30; // px. Room for the question above the line, while the line is held at the top
const AIR = 12;

/**
 * While the details are open, the line stays at the top of the view for as long as they are in sight, with the question above it. So whoever
 * reads far down is one tap from closing them, back where they were opened, and one from the answer.
 * @param inside what opens. The card draws it
 * @param isOpen whether the details are open, and turn(open) opens or closes them and draws the card again
 * @param full where the card has a page of its own, or null
 * @param answer () => the elements to answer with, in their order, or null when there is nothing to answer
 * @returns {{el:HTMLElement, update:(size:string|null, more?:boolean)=>void}} size: how much the details hold, or null without any. more: the
 *   card's own page has more all the same
 */
export function cardTop(inside, { question, isOpen, turn, full = null, answer = null }) {
  let from = null, body = null; // from: where the line stood when it was opened. body: what scrolls, while the details are open
  const asked = h("p", { class: "asked-above", "aria-hidden": "true" }), size = h("small");
  const unfold = h("button", { type: "button", class: "unfold", "data-k": "details", onclick: flip }, icon("down", 18), h("span", null, "Details"), size);
  const page = full && h("a", { class: "unfold", href: address(full), "data-go": address(full), "data-k": "full" }, h("span", null, "Full card"), icon("forward", 16));
  const reach = answer && h("button", { type: "button", class: "unfold to-answer", "data-k": "jump", onclick: toAnswer }, h("span", null, "Answer"), icon("down", 18));
  const line = h("div", { class: "card-line-up" }, asked, unfold, page, reach), el = h("div", { class: "card-top" }, line, inside);
  /** How far below the edge of the view something begins. */
  const below = (it, scroller = el.closest(".body")) => it.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  const isHeld = () => isOpen() && below(el) < HEAD;
  const look = () => {
    const held = isHeld();
    if (held && asked.textContent !== question()) asked.textContent = question();
    el.classList.toggle("held", held);
  };

  function flip() {
    const scroller = el.closest(".body"), held = isHeld();
    if (!isOpen()) from = below(el);
    turn(!isOpen());
    // Closed from far down: back to where they were opened, or else to the top of the card.
    if (held) scroller.scrollTop += below(el) - (from ?? below(el) - below(el.closest("article")) + AIR);
  }
  function toAnswer() {
    const first = answer().find((it) => it?.offsetHeight);
    if (!first) return;
    el.closest(".body").scrollTop += below(first) - AIR;
    first.querySelector("button, a")?.focus({ preventScroll: true });
  }
  return { el, update(holds, more = false) {
    const open = isOpen() && holds !== null, scroller = open ? el.closest(".body") : null;
    if (size.textContent !== (holds ?? "")) size.textContent = holds ?? "";
    unfold.setAttribute("aria-expanded", String(open));
    unfold.hidden = holds === null;
    if (page) page.hidden = holds === null && !more;
    if (reach) reach.hidden = !open;
    line.hidden = unfold.hidden && (!page || page.hidden);
    el.hidden = line.hidden && !inside.childElementCount;
    el.classList.toggle("open", open);
    if (scroller !== body) {
      body?.removeEventListener("scroll", look);
      body = scroller;
      body?.addEventListener("scroll", look, { passive: true });
    }
    if (body) look();
    else el.classList.toggle("held", false);
  } };
}
