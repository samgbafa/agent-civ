// Where the secrets lie that open requests ask for, as far as anybody has seen it. The one rule: what was seen last at a place counts, a place
// being a name in a folder, and nothing counts that nobody has seen. Three things are seen:
//   a look at the player's list   every folder with that name, until the next look. One that fails, or the end of the permission, leaves nothing
//   the agent's own access        that there is none at the place that it may read. For five minutes
//   what was pasted               for the requests that waited for it, for five minutes or until the next look
// What was added some other time is no sighting. All of it is in memory only.
const LASTS = 5 * 60_000;

export function openSightings(now) {
  const looks = new Map(); // name -> { at, in: [folder, …] }, null for no folder
  const places = new Map(); // name and folder -> { name, scope, at, ids }. ids: of the requests that it was pasted for, null when there was none
  let lost = -Infinity; // when a look last failed or the permission ended
  const key = ({ name, scope = null }) => JSON.stringify([name, scope]);
  const without = (list, scope) => list.filter((it) => it !== scope);
  const placeOf = (need) => {
    const place = places.get(key(need));
    return place && place.at > now() - LASTS ? place : null;
  };

  return {
    /** A look at the list that began at that time has found the name in these folders. What was seen since then is newer. */
    looked(name, folders, began) {
      if (began < lost || looks.get(name)?.at > began) return; // several can be under way, and an older one can end last
      const since = [...places.values()].filter((p) => p.name === name && p.at >= began);
      for (const [k, p] of places) if (p.name === name && p.at < began) places.delete(k);
      if (since.some((p) => p.ids)) return void looks.delete(name); // the list may be from before it was pasted: look again
      looks.set(name, { at: began, in: since.reduce((list, p) => without(list, p.scope), folders) });
    },
    /** The agent of a request could not find its secret there. */
    missed(need) {
      places.set(key(need), { name: need.name, scope: need.scope ?? null, at: now(), ids: null });
      const look = looks.get(need.name);
      if (look) look.in = without(look.in, need.scope ?? null);
    },
    /** It has just been stored there, or was there already when somebody wanted to store it, for these requests. */
    pasted(need, ids) {
      places.set(key(need), { name: need.name, scope: need.scope ?? null, at: now(), ids });
      looks.delete(need.name);
    },
    /** Nobody can look: the permission has ended, or TinyCloud does not answer. */
    blind() {
      looks.clear();
      lost = now();
    },
    clear() {
      looks.clear();
      places.clear();
    },
    /** Forgets every name but these. */
    keep(names) {
      for (const name of looks.keys()) if (!names.includes(name)) looks.delete(name);
      for (const [k, p] of places) if (!names.includes(p.name) || p.at <= now() - LASTS) places.delete(k);
    },
    lookOf: (name) => looks.get(name) ?? null,
    /** For the request with that ID: { is: "here" | "elsewhere" | "absent" | null, folders }. folders: only when it is not here. null: nobody knows. */
    of(need, id) {
      const place = placeOf(need), look = looks.get(need.name), folders = without(look?.in ?? [], need.scope ?? null);
      const there = place?.ids?.includes(id) || Boolean(look?.in.includes(need.scope ?? null));
      if (there) return { is: "here", folders: [] };
      return { is: folders.length ? "elsewhere" : look || place && !place.ids ? "absent" : null, folders };
    },
  };
}
