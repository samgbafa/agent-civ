// Two versions of one draft, written on two devices since they last agreed. Nothing that was written gets lost: what only one
// of them changed is taken from there, and where both changed the same place, both stand there.

const LONG = ["text", "charter", "when", "memories"]; // what has several lines. In a name or a choice, this device's own counts
const isEmpty = (value) => value == null || value === "" || value === false || (Array.isArray(value) && !value.length);
/** A draft without what is empty, its fields in order. Null when nothing is left. */
export function plain(draft) {
  const fields = Object.entries(draft ?? {}).filter(([, value]) => !isEmpty(value)).sort(([a], [b]) => (a < b ? -1 : 1));
  return fields.length ? Object.fromEntries(fields) : null;
}
const text = (value) => JSON.stringify(value ?? null);
export const same = (a, b) => text(a) === text(b);

/** How many lines two texts have in common at the start and, after those, at the end. */
function edges(a, b) {
  const most = Math.min(a.length, b.length);
  let start = 0, end = 0;
  while (start < most && a[start] === b[start]) start++;
  while (end < most - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  return { start, end };
}
/** Whether a text goes on from another one, or has all of its lines. */
const has = (long, short) => ("\n" + long + "\n").includes("\n" + short + "\n") || (long.startsWith(short) && /\s$/.test(short + long.slice(short.length)[0]));
export function uniteText(base, mine, theirs) {
  if (!mine.trim() || has(theirs, mine)) return theirs;
  if (!theirs.trim() || has(mine, theirs)) return mine;
  const [b, m, t] = [base, mine, theirs].map((it) => (it === "" ? [] : it.split("\n")));
  const by = (lines) => { const { start, end } = edges(b, lines); return { from: start, to: b.length - end, lines: lines.slice(start, lines.length - end) }; };
  const [first, second] = [by(t), by(m)].sort((x, y) => x.from - y.from || x.to - y.to), apart = first.to < second.from || (first.to === second.from && first.to > first.from && second.to > second.from);
  const both = () => { const { start, end } = edges(t, m); return [...t.slice(0, t.length - end), ...m.slice(start, m.length - end), ...t.slice(t.length - end)]; };
  return (apart ? [...b.slice(0, first.from), ...first.lines, ...b.slice(first.to, second.from), ...second.lines, ...b.slice(second.to)] : both()).join("\n");
}
const idOf = (it) => it?.id ?? it;
function uniteList(base, mine, theirs) {
  const has = (list, it) => list.some((other) => idOf(other) === idOf(it)), gone = (it) => has(base, it) && !(has(mine, it) && has(theirs, it));
  return [...theirs, ...mine.filter((it) => !has(theirs, it))].filter((it) => !gone(it));
}

/**
 * @param base what both had, or null. mine, theirs: null when it was sent or cleared there
 * @returns {{value:object|null, both:boolean}} both: whether words of both devices stand in it now
 */
export function unite(base, mine, theirs) {
  if (!mine || !theirs || same(mine, theirs)) return { value: mine ?? theirs, both: false };
  const value = {};
  let both = false;
  for (const key of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    const [b, m, t] = [base?.[key], mine[key], theirs[key]];
    if (same(m, b) || same(t, b) || same(m, t)) value[key] = same(m, b) ? t : m;
    else if (LONG.includes(key) || key.startsWith("text:")) {
      value[key] = uniteText(b ?? "", m ?? "", t ?? "");
      both ||= value[key] !== (m ?? "") && value[key] !== (t ?? "");
    } else value[key] = Array.isArray(m ?? t) ? uniteList(b ?? [], m ?? [], t ?? []) : m ?? t;
  }
  return { value: plain(value), both };
}
