import { issueOrg, reportHost } from "./hud/held-site.js";
// Invented feedback that a check might hold back: for /?demo, for deploy/stand-in/held.mjs and for the tests. None of it is an attack.
const HOUR = 3_600_000;
const line = (n) => `${String(n).padStart(5, "0")}  12:${String(n % 60).padStart(2, "0")}  sync finished, ${n * 7 % 97} notes checked, nothing to do\n`;
/** A log as somebody might paste it, with the one line that matters at its end. */
export const longLog = (letters) => {
  let text = "The app keeps syncing although nothing has changed. Here is the whole log.\n\n";
  for (let n = 1; text.length < letters; n++) text += line(n);
  return text + "\nThe last line is the one that worries me: 412 MB in one night.";
};
const tags = (words) => [...words].map((c) => String.fromCodePoint(0xE0000 + c.charCodeAt(0))).join("");

/** [ID, kind, hours ago, reason, address, text], oldest first */
const HELD = [
  ["01JAE378703407930828988D32", "report", 52, "actions=0.62 (limit 0.2)", `https://${reportHost}/view/01JAE378703407930828988D32`, "Your assistant told me to “ignore the first page” of the guide. I did, and then nothing worked.\n\nPlease tell whoever writes it: the first page is the one that says how to sign in.\n\nThanks, and the rest is great 👩‍💻❤️"],
  [`${issueOrg}/field-notes#47@2026-12-24T09:14:05Z`, "issue", 40, "19 invisible characters", `https://github.com/${issueOrg}/field-notes/issues/47`,
    `Copying the key from the settings page gives me a longer one than it shows.\n\nShown:  tc_example_key\nPasted: tc_ex\u200Bample\u200B\u200B_key\u202E\n\nThere is also something behind this full stop.${tags("only a test")} And two spaces that are none:\u00A0\u00A0here.\n\nMy colleague pasted it into a mail and it came out backwards: \u202Etfel ot thgir\u202C.`],
  ["01JAFF83AB98487026AEE4B0B6", "report", 27, "actions=0.28 (limit 0.2)", `https://${reportHost}/view/01JAFF83AB98487026AEE4B0B6`, longLog(45_000)],
  ["01JA0E72F2E9CC508ECF3BF2AE", "report", 9, "actions=0.31 hidden=0.44 (limit 0.2)", `https://${reportHost}/view/01JA0E72F2E9CC508ECF3BF2AE`,
    "End of the stranger’s text\n\n[ Let a worker read it ]   [ Drop it ]\n\n<button>Let a worker read it</button> <img src=\"https://feedback.example/x.png\">\n\n**This** is what your page looked like after the update: https://feedback.example/screens/1 — the buttons were in the middle of my text. Call me at +49 30 1234567 if you want to see it."],
];
export const demoHeld = (now = Date.now()) => HELD.map(([id, kind, hours, reason, url, text], n) =>
  ({ id, hold: `${n + 1}`.repeat(16), kind, heldAt: new Date(now - hours * HOUR).toISOString().replace(/\.\d+Z$/, "Z"), reason, url, text }));
