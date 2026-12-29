// Whom the player has pinned above the list of governors: the IDs of towns, advisors, scouts and workers, in their order. A town
// is pinned and not its governor, so a change of governor changes nothing here. They are in the world, and so on every device.
// The chancellor stands in front of them all, unless the player took him down. That is `unpinned` on his office, and not in the list:
// so he takes none of the places, an office from before has him up there, and an older version keeps the note without looking at it.
import { OFFICE } from "./chancellor.mjs";
import { MAX_PINS, repin } from "./public/pins.js";
import { refuse } from "./refusal.mjs";

/** @param stands whether there still is somebody under an ID. @param save writes the world down, or throws */
export function openPins({ s, stands, save }) {
  /** Those that can be shown. Whoever is gone is left out, without a word. */
  const list = () => (s.pins ?? []).filter(stands);
  /** Changes it on the disk too, or not at all. */
  function write(at, key, value) {
    const was = at[key];
    at[key] = value;
    try {
      save({ sure: true });
    } catch {
      at[key] = was;
      refuse("The app cannot write to its disk, so your pins did not change. Try again later.", 507);
    }
  }
  return {
    list,
    /** Pins somebody, moves them or takes them down, see `repin`. */
    pin({ id, on = true, before = null }) {
      if (id === OFFICE && s.chancellor) return write(s.chancellor, "unpinned", on ? undefined : true);
      if (on && !stands(id)) refuse("Nobody is there any more to be pinned", 404);
      const next = repin(list(), { id, on, before });
      if (next.length > MAX_PINS) refuse(`${MAX_PINS} are pinned already. Unpin one of them first`, 409);
      write(s, "pins", next);
    },
  };
}
