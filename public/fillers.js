// Remove hesitation sounds from dictated prose, not from the sound file.
const sound = 'umm?|uhh?|err?|ahh?|ehh?|hmm?|m{2,3}|erm|urm|ugh';
const space = '[^\\S\\r\\n\\u2028\\u2029]';
// Backtick code and quoted sounds are literal. A word joined to an identifier, path, address or hyphen isn't standalone.
const tokens = new RegExp(
  `(?<!\`)(\`+)(?!\`)[\\s\\S]*?(?<!\`)\\1(?!\`)|["“‘']${space}*(?:${sound})[,.;:!?…]?${space}*["”’']|` +
  `(?<![^\\s([{"“‘',.;:!?…—–])(?<filler>${sound})(?![^\\s)\\]}"”’',.;:!?…—–])`, 'giu',
);
const gap = /[^\S\r\n\u2028\u2029]|[,.;:!?…—–]/;
const newline = /[\r\n\u2028\u2029]/;
const opening = /[([{“‘"]/;
const closing = /[)\]}”’]/;
const terminal = /[.!?…]/;
const word = /[\p{L}\p{M}\p{N}_]/u;
const name = new RegExp(`^${space}+\\p{Lu}[\\p{L}\\p{M}]+`, 'u');
const horizontal = /[^\S\r\n\u2028\u2029]/;

export function withoutFillers(text) {
  let result = '', copied = 0, run;
  const flush = () => {
    const { from, end, capital } = run;
    const left = from > 0 && !newline.test(text[from - 1]) && !opening.test(text[from - 1]);
    const right = end < text.length && !newline.test(text[end]) && !closing.test(text[end]);
    const marks = text.slice(from, end).match(/[,.;:!?…—–]/g) ?? [];
    const stop = marks.findLast((mark) => /[!?]/.test(mark)) ?? marks.findLast((mark) => terminal.test(mark));
    const mark = left ? stop ?? (right ? marks[0] ?? '' : '') : '';
    result += text.slice(copied, from) + mark + (left && right ? ' ' : '');
    copied = end;
    if (right && (terminal.test(mark) || (!left && capital))) {
      const first = /^([([{“‘"']*)(\p{Ll})/u.exec(text.slice(end));
      if (first) {
        result += first[1] + first[2].toUpperCase();
        copied += first[0].length;
      }
    }
  };
  for (const match of text.matchAll(tokens)) {
    const { filler } = match.groups;
    if (!filler || filler === filler.toUpperCase()) continue;
    let start = match.index, to = start + filler.length;
    const before = text[start - 1], after = text[to];
    if ((/[.:'’]/.test(before ?? '') && word.test(text[start - 2] ?? '')) ||
        (/[.:'’]/.test(after ?? '') && word.test(text[to + 1] ?? ''))) continue;
    let left = start, right = to;
    while (left > 0 && horizontal.test(text[left - 1])) left--;
    while (right < text.length && horizontal.test(text[right])) right++;
    if (filler.toLowerCase() === 'mm' && /\p{N}/u.test(text[left - 1] ?? '')) continue;
    // Parenthesized sounds are removable; function calls and obvious assignments aren't.
    if (text[left - 1] === '=' || text[right] === '=') continue;
    const open = text[left - 1];
    if (open === '(' || open === '[') {
      if (/[^\s,;:!?…—–]/.test(text[left - 2] ?? '')) continue;
      while (right < text.length && gap.test(text[right])) right++;
      if (text[right] === (open === '(' ? ')' : ']')) {
        start = left - 1;
        to = right + 1;
      }
    }
    let from = start;
    while (from > copied && gap.test(text[from - 1])) from--;
    const capital = /^\p{Lu}/u.test(filler);
    if (capital && !terminal.test(text.slice(from, start)) && from > 0 && !newline.test(text[from - 1]) && name.test(text.slice(to))) continue;
    let end = to;
    while (end < text.length && gap.test(text[end])) end++;
    if (run && start === run.end) run.end = end;
    else {
      if (run) flush();
      run = { from: Math.max(from, copied), end, capital };
    }
  }
  if (!run) return text;
  flush();
  result += text.slice(copied);
  return result.trim() ? result : '';
}
