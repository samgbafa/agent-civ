// Where the player is: on the map, or in the quieter view with the governors. Every place there has its own address, so
// that a reload stays and the browser's Back goes where people expect.
//
//   { view: "map" }                                  no hash, or #map in links, which say it even where the governors were open last
//   { view: "governors" }                            the list
//   { view: "governors", id }                        a conversation. id: a town or a scout
//   { view: "governors", id, page: "about" }         the town's own page
//   { view: "governors", id, page: "directions" }    what the chancellor directed, and what came back
//   { view: "governors", id, page: "worker", agent } the conversation with one of its workers
//   { view: "governors", id, page: "visit", agent }  what a visit of an advisor found. agent: the ID of the visit
//   { view: "governors", page: "advisors" }          bringing one in
//   { view: "governors", id, page: "former", agent } read-only conversation with a former governor
//   { view: "governors", page: "messages" }          what has not arrived
//   { view: "governors", page: "recordings" }        what the player has said
//   { view: "governors", page: "decisions", item }   what waits for the player. item: the ID of one, if it is only about that
//   { view: "governors", page: "reports", item }     what agents report, which waits for nobody
//   { view: "governors", page: "research", item }    what has been researched. item: the report of one
//   { view: "governors", page: "held" }              feedback that was held back, for the player to go through
//   { view: "governors", page: "history", item }     what the player decided or nobody needs any more
export const MAP = { view: "map" };
export const LIST = { view: "governors" };
const PAGES = ["held", "messages", "recordings", "decisions", "compute", "advisors", "prepared"]; // pages without an id, so no town may be called that. Theirs begin with "town-"

export const talkAt = (id) => ({ ...LIST, id });
export const workerAt = (id, agent) => ({ ...LIST, id, page: "worker", agent });
export const visitAt = (id, agent) => ({ ...LIST, id, page: "visit", agent });
export const formerAt = (id, agent) => ({ ...LIST, id, page: "former", agent });
const UNDER = ["worker", "former", "visit"]; // pages of somebody else than the conversation, one level below "about"
export const inboxAt = (item) => ({ ...LIST, page: "decisions", ...(item && { item }) });
export const reportsAt = (item) => ({ ...LIST, page: "reports", ...(item && { item }) });
export const researchAt = (item) => ({ ...LIST, page: "research", ...(item && { item }) });
export const HELD = { ...LIST, page: "held" };
export const historyAt = (item) => ({ ...LIST, page: "history", ...(item && { item }) });

export function parse(hash) {
  let parts;
  try {
    parts = hash.replace(/^#/, "").split("/").map(decodeURIComponent);
  } catch {
    return MAP; // somebody cut the address in the middle of a letter
  }
  const [view, id, page, agent] = parts;
  if (view !== "governors") return MAP;
  if (!id) return LIST;
  if (id === "decisions") return inboxAt(page);
  if (id === "reports") return reportsAt(page);
  if (id === "history") return historyAt(page);
  if (id === "research") return researchAt(page);
  if (PAGES.includes(id)) return { view, page: id };
  if (UNDER.includes(page) && agent) return { view, id, page, agent };
  return ["about", "directions"].includes(page) ? { view, id, page } : { view, id };
}
export const address = ({ view, id, page, agent, item }) =>
  view === "map" ? "" : "#" + [view, id, page, agent, item].filter(Boolean).map(encodeURIComponent).join("/");

export function terminalUrl(town, from = location.hash) {
  const params = new URLSearchParams(), back = address(parse(from));
  if (town) params.set("town", town);
  if (back) params.set("back", back);
  return "/terminal.html" + (params.size ? "?" + params : "");
}

/** Where the arrow in the corner leads. */
export function up({ view, id, page, item }) {
  if (item) return { view, page };
  if (page === "history") return inboxAt();
  if (UNDER.includes(page) || page === "directions") return { view, id, page: "about" };
  return page && id ? { view, id } : LIST;
}

/**
 * Moves between places and keeps the browser's history short: going to the place one came from is a step back, not a new one.
 * @param {{history:History, location:Location, keep:object, changed:(place:object, from:object|null)=>void}} options
 * keep remembers on this device whether the map or the governors were open last.
 */
export function createRouter({ history, location, keep, changed }) {
  let place = null, heading = null; // heading: where a step back should lead, and what to do there
  const base = () => location.pathname + location.search;
  // Each entry says which one lies behind it, `from`. If the player came from the map, without the list in between, `map` says how
  // many steps that is ago. 0: it was so before the page was started anew, and nothing lies behind.
  const fromMap = () => history.state?.map;
  function arrive() {
    const from = place;
    place = parse(location.hash);
    keep.set("place", !place.id && !place.item && ["decisions", "reports"].includes(place.page) ? place.page : place.view);
    changed(place, from);
  }
  function put(to, from, map = fromMap()) {
    history.replaceState({ from, ...(map !== undefined && { map }) }, "", base() + address(to));
    arrive();
  }
  function stepBack(steps, there, then) {
    heading = { there, then };
    history.go(-steps); // the browser says when it is done, see moved
  }
  return {
    get place() { return place; },
    /**
     * Opens a link as written. From the icon, return to the last list or feed, not to an old card.
     * left: the address where the player was a moment ago, when the page has only been started anew. cameFromMap: how they had got there. See spot.js.
     */
    start(left = null, cameFromMap = false) {
      const first = !location.hash && !history.state;
      const saved = first && keep.get("place");
      const home = left && !history.state ? parse(left) : saved === "decisions" ? inboxAt() : saved === "reports" ? reportsAt() : saved === "governors" ? LIST : null;
      put(home ?? parse(location.hash), history.state?.from ?? null, left && !history.state && cameFromMap ? 0 : undefined);
    },
    /** @param then runs once the player is there, which can take a moment */
    go(to, then = () => {}) {
      if (heading) return; // a second tap, before the browser is done with the first
      const here = address(place), there = address(to);
      if (here !== there && history.state?.from === there) return stepBack(1, there, then);
      if (here !== there) {
        const map = there === address(LIST) || !there ? undefined : place.view === "map" ? 1 : fromMap() === undefined ? undefined : fromMap() + 1; // with the list, the player is with the governors
        history.pushState({ from: here, ...(map && { map }) }, "", base() + there);
        arrive();
      }
      then();
    },
    /** Goes to a place without a way back to this one: it is gone, or was only a doorway. */
    replace: (to) => put(to, history.state?.from ?? null),
    /** One level up, and to the map for whoever came from there. From an address that was opened directly there is nothing to go back to. */
    up() {
      if (heading) return;
      const steps = fromMap();
      if (steps === 1) return this.go(MAP);
      const from = parse(history.state?.from ?? "");
      // Follow the way in for card cross-links, visits, and reports opened from History.
      const across = place.item && ["decisions", "reports", "history"].includes(from.page) && from.page !== place.page;
      const fromReports = place.page === "history" && !place.item && from.page === "reports" && !from.item;
      const to = across || fromReports || (["decisions", "reports", "history"].includes(from.page) ? place.id : (place.item || place.page === "visit") && from.id) ? from : up(place);
      if (history.state?.from === address(to)) this.go(to);
      else if (steps === undefined || address(to) !== address(LIST)) this.replace(to);
      else if (steps) stepBack(steps, "", () => {});
      else this.replace(MAP);
    },
    /** For the browser's popstate. */
    moved() {
      const wanted = heading;
      heading = null;
      if (wanted && address(parse(location.hash)) !== wanted.there) this.replace(parse(wanted.there));
      else arrive();
      wanted?.then();
    },
  };
}
