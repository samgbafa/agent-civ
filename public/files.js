// Files the player attaches are named in the text of the message that brings them. The server, the page and the demo
// share this form. A version from before attachments passes the text on as it is, so no message arrives without its files.
export const MAX_FILES = 10; // for one message
/** How long a message can be, with the lines that name its files. */
export const MAX_LENGTH = { prompt: 48_000, question: 4000 }; // half an hour of fast speech has 36,000 letters
export const MAX_NAME = 120; // bytes that the server keeps of the name of a file
const TITLE = "[Map] Attached files, on this machine:";
const LINE = /^- (\/.*\/([a-z\d]{16,40})\/([^/\s]+)) \(([^\s()]+), (\d+) bytes\)$/;

/** Adds files to what the player wrote: [{ path, type, size }]. */
export const withFiles = (words, files) =>
  [words, files.length && [TITLE, ...files.map((f) => `- ${f.path} (${f.type}, ${f.size} bytes)`)].join("\n")].filter(Boolean).join("\n\n");
/** How much of the length of a message its files take, as long as the server keeps them in `dir`. */
export const lengthOf = (files, dir) =>
  files.length && withFiles("x", files.map((f) => ({ ...f, path: `${dir}/${f.id}/${f.name.slice(0, MAX_NAME)}` }))).length - 1;

/**
 * Tells the words of a message from its files: { words, files: [{ id, name, path, type, size }] }.
 * @param holds which files to believe in. Anybody can write such a line, and what is not a file stays text.
 */
export function apart(text, holds = () => true) {
  if (!text.includes(TITLE)) return { words: text, files: [] };
  const files = [], words = [], lines = text.split("\n");
  for (let n = 0; n < lines.length; n++) {
    if (lines[n] !== TITLE) {
      words.push(lines[n]);
      continue;
    }
    const others = [];
    let found = 0;
    for (let line; (line = LINE.exec(lines[n + 1] ?? "")); n++) {
      const [, path, id, name, type, size] = line, file = { id, name, path, type, size: Number(size) };
      if (holds(file)) found = files.push(file);
      else others.push(line[0]);
    }
    if (!found || others.length) words.push(TITLE, ...others);
    else while (words.at(-1) === "") words.pop();
  }
  return files.length ? { words: words.join("\n").trim(), files } : { words: text, files };
}
/** What to call a message where its files cannot be shown. */
export function gist(text) {
  const { words, files } = apart(text);
  return words || files.map((f) => f.name).join(", ");
}

/** 2516582 -> "2.5 MB" */
export function bytes(n) {
  if (n < 1000) return n + (n === 1 ? " byte" : " bytes");
  const step = n < 1e6 ? 1 : n < 1e9 ? 2 : 3, value = n / 1000 ** step;
  return (value < 9.95 && step > 1 ? value.toFixed(1) : Math.round(value)) + " " + ["", "KB", "MB", "GB"][step];
}
