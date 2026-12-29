// Calendar sections for History. Use the actual closing/answer time, not the age of the question or its position in /api/state.
export const historyTime = (d, local = null) => local ?? (Math.max(d.closedAt ?? 0, d.answer?.at ?? 0) || d.askedAt);
export function historyDays(entries) {
  const days = new Map();
  for (const entry of entries.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const day = new Date(entry.at).setHours(0, 0, 0, 0), same = days.get(day);
    if (same) same.push(entry);
    else days.set(day, [entry]);
  }
  return days;
}
