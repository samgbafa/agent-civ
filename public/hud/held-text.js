// What of a stranger's text is drawn as it is, and whether the player can really read it. Only what is known to be ordinary is drawn.
// Everything else stands there as its code, one by one, ⟨like this⟩, so there is nothing to recognize and nothing to get past.
// The server and the page both go by this. It touches no page.
export const PAGE = 10_000; // letters that are drawn at a time, with the codes. So no text can hold a phone up
const TURN = 10, POINT = 4; // letters that a change between right-to-left and left-to-right counts for, and a mark in the scripts that spell with them: browsers can take seconds to lay out thousands of them
const LINE = 40; // letters that a line break counts for, or one part of nearly empty lines would be a hundred screens long
const MOST_LINES = 4, MOST_SPACES = 80; // in a row. More would push what follows out of sight, so they are codes too
// What an honest text can have in codes: so many, or one for so many letters, with the spaces or without them, and never more than so many in a row.
const FEW = 3, SHARE = 20, SPACED = 5, ROW = 2;
const MOST_MARKS = 4; // on a letter, in the scripts that need them

const oneOf = (names, what = "") => new RegExp(`^(?=[${what || "^"}])[${names.map((name) => `\\p{scx=${name}}`).join("")}]$`, "u");
/** Scripts that every phone can draw, and those among them whose marks are a part of the spelling. The first two run from right to left. */
const MARKED = ["Arabic", "Hebrew", "Devanagari", "Bengali", "Gurmukhi", "Gujarati", "Oriya", "Tamil", "Telugu", "Kannada", "Malayalam", "Sinhala", "Thai", "Lao", "Khmer", "Myanmar"].map((name) => new RegExp(`\\p{scx=${name}}`, "u"));
const SCRIPTS = oneOf(["Latin", "Greek", "Cyrillic", "Armenian", "Georgian", "Ethiopic", "Han", "Hiragana", "Katakana", "Hangul", "Bopomofo"], "\\p{L}\\p{N}\\p{P}");
const SIGNS = /[!-~¡-¬®-ÿ\u2010-\u2027\u2030-\u205E\u20A0-\u20C0№℃℉™\u2190-\u23FF\u2460-\u27BF\u3001-\u3020\uFF01-\uFF60\uFFE0-\uFFE6]/u;
const UNSEEN = /[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]/u;
const FORMS = /[\u1160-\u11FF\uA960-\uA97F\uD7B0-\uD7FF\uFB00-\uFDFF\uFE70-\uFEFF]/; // several letters in one, and parts of one
const RARE = /[\u0591-\u05AF\u0610-\u061A\u06D6-\u06ED\u08CA-\u08FF\u1CD0-\u1CFF\uA8E0-\uA8FF]/; // marks for singing and reciting, and small letters among them
const FACE = "(?!\\p{C})\\p{Extended_Pictographic}[\\uFE0E\\uFE0F\\u{1F3FB}-\\u{1F3FF}]?";
const EMOJI = new RegExp(`${FACE}(?:\\u200D${FACE}){0,3}|[0-9#*]\\uFE0F?\\u20E3`, "uy");
const ASCII = /[!-~]{1,100}(?![^\n -~])/y; // the last one can belong to what follows

const known = new Map(); // what is known about each character, because a long text asks for the same ones again and again
function lookUp(char) {
  const at = char.codePointAt(0), own = MARKED.find((script) => script.test(char)) ?? null;
  const letter = /[\p{L}\p{N}\p{P}]/u.test(char) && (SCRIPTS.test(char) || own) && (at < 0x10000 || /\p{scx=Han}/u.test(char));
  return {
    plain: !UNSEEN.test(char) && !FORMS.test(char) && Boolean(letter || SIGNS.test(char)),
    own, // the script whose marks it takes
    joins: /[\p{M}\u1160-\u11FF]/u.test(char) && !UNSEEN.test(char), // can belong to the letter before it
    leftward: own !== null && MARKED.indexOf(own) < 2, face: /[\p{Extended_Pictographic}\d#*]/u.test(char), space: /[\p{Z}\t\n]/u.test(char), secret: SECRET.test(char),
  };
}
const kindOf = (char) => known.get(char) ?? known.set(char, lookUp(char)).get(char);
/** The end of a letter with its marks: those that make one known letter with it, like é, and a few of its own script. */
function letterEnd(text, from, letter) {
  let to = from + letter.length, whole = letter;
  for (const marks = []; to < text.length; to += marks.at(-1).length) {
    const mark = String.fromCodePoint(text.codePointAt(to));
    if (mark < "\u0300" || !kindOf(mark).joins) break;
    if (!kindOf(letter).own?.test(mark) || RARE.test(mark) || marks.length >= MOST_MARKS || marks.includes(mark)) {
      const made = (whole + mark).normalize("NFC");
      if (made.length !== String.fromCodePoint(made.codePointAt(0)).length) break;
      whole = made;
    }
    marks.push(mark);
  }
  return to;
}

const small = new Map(); // letters that are written as marks above others
for (const [from, letters] of [[0x363, "a e i o u c d h m r t v x"], [0x1DD4, "æ ꜵ ꜹ ç ꝺ ð g ɢ k l ʟ ᴍ n ɴ ʀ ꝛ s ſ z ɑ b β ə f ɫ o p ʃ u w ä ö ü"], [0x2DE0, "б в г д ж з к л м н о п р с т х ц ч ш щ ѳ ст а е ꙉ ꙋ ѣ ю ꙗ ѧ ѫ ѭ"]])
  letters.split(" ").forEach((letter, n) => small.set(from + n, letter));
/** One of these is enough: they stand for letters that nobody sees, or can carry any at all. */
const SECRET = /[\u0363-\u036F\u1ABF-\u1ACE\u1DCA\u1DD3-\u1DF4\u2DE0-\u2DFF\uA674-\uA67B\uA69E\uA69F\uA8E0-\uA8F1\uFE00-\uFE0D\u{E0000}-\u{E0FFF}\p{Co}\p{Cs}]/u;
function meaning(char) {
  const at = char.codePointAt(0), like = char.normalize("NFKC");
  if (at > 0xE001F && at < 0xE007F) return "hidden " + (at === 0xE0020 ? "space" : String.fromCharCode(at - 0xE0000));
  if (small.has(at)) return "combining " + small.get(at);
  if (at >= 0x1F1E6 && at <= 0x1F1FF) return "flag " + String.fromCharCode(at - 0x1F1E6 + 65);
  if (/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/.test(char)) return "direction";
  if (char === "\n") return "line break";
  if (/[\p{Z}\t]/u.test(char)) return "space";
  if (/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u.test(char)) return "invisible";
  if (/\p{M}/u.test(char)) return "mark";
  return like !== char && like.length < 10 && [...like].every((c) => kindOf(c).plain) ? "like " + like : "";
}
const codeOf = (char) => (kindOf(char).code ??= `⟨${["U+" + char.codePointAt(0).toString(16).toUpperCase().padStart(4, "0"), meaning(char)].filter(Boolean).join(" ")}⟩`);

/**
 * Goes through a text and hands over what is drawn at a time, no sooner than it is asked for: { page, to }. page: a list of { text, code },
 * code: whether it is codes. Put together they are all of the text. to: how far it is by then. In the end it returns { codes, why },
 * how many codes, and what keeps a player from really reading it, in words, or null.
 */
export function* read(text) {
  let page = [], size = 0, full = false, begun = false, letters = 0, codes = 0, blanks = 0, row = 0, longest = 0, lines = 0, spaces = 0, secret = false, leftward = false;
  function put(words, code) {
    if (page.at(-1)?.code === code) page.at(-1).text += words;
    else page.push({ text: words, code });
    size += words.length;
    full = size >= PAGE && (code || /\s/.test(words) || size > PAGE + 100); // rather not in the middle of a word
  }
  for (let i = 0; i < text.length;) {
    if (full) {
      yield { page, to: i };
      [page, size, full, begun] = [[], 0, false, true];
    }
    ASCII.lastIndex = i;
    if (ASCII.test(text)) {
      if (leftward) { leftward = false; size += TURN; }
      put(text.slice(i, ASCII.lastIndex), false);
      letters += ASCII.lastIndex - i;
      i = ASCII.lastIndex;
      lines = spaces = row = 0;
      continue;
    }
    const char = String.fromCodePoint(text.codePointAt(i)), from = i;
    i += char.length;
    if (char === "\r" && text[i] === "\n") continue;
    if (char === "\n" || char === " " || char === "\t") {
      const fits = char === "\n" ? ++lines <= MOST_LINES : (spaces += char === "\t" ? 4 : 1) <= MOST_SPACES;
      if (fits) {
        if (char === "\n") { spaces = 0; size += LINE; }
        put(char, false);
        continue;
      }
    } else lines = spaces = 0;
    const kind = kindOf(char);
    EMOJI.lastIndex = from;
    if (kind.face && EMOJI.test(text)) i = EMOJI.lastIndex;
    else if (kind.plain) i = letterEnd(text, from, char);
    else {
      codes++;
      if (kind.space) blanks++;
      else longest = Math.max(longest, ++row);
      secret ||= kind.secret;
      put(codeOf(char), true);
      continue;
    }
    letters++;
    row = 0;
    if (kind.leftward !== leftward) { leftward = kind.leftward; size += TURN; }
    if (kind.own) size += 1 + (i - from - char.length) * POINT;
    put(text.slice(from, i), false);
  }
  if (page.length || !begun) yield { page, to: text.length };
  const why = secret ? "Letters are hidden in it." : longest > ROW ? "Several signs in a row are no ordinary letters, and that can be a message."
    : codes - blanks > Math.max(FEW, letters / SHARE) || codes > Math.max(FEW, letters / SPACED) ? "Too much of it is no ordinary letters." : null;
  return { codes, why };
}
/** All of it at once: { pages, codes, why }. */
export function reveal(text) {
  const pages = [], reading = read(text);
  for (;;) {
    const { done, value } = reading.next();
    if (done) return { pages, ...value };
    pages.push(value.page);
  }
}
