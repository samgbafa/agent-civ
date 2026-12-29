// Attaching files to what is written to an agent: picked, dropped or pasted, and how each one is getting on.
import { bytes, lengthOf } from "/files.js";
import { game } from "./game.js";
import { h, live } from "./dom.js";
import { icon } from "./icons.js";
import { cmd, toast } from "./ui.js";
import { isThin, onProgress, pictureAt, uploads } from "./link.js";
import { onTap } from "./pictures.js";
import { elsewhere } from "./device.js";
import { keptPicture } from "./offline.js";
import { enlarge } from "./viewer.js";
import { isSpeaking, speakable } from "./voice.js";

const PICTURE = /\.(png|jpe?g|gif|webp|avif)$/i;
const HEIC = /\.hei[cf]$/i;
const MAX_PIXELS = 16e6; // what a phone can still draw

// One chooser for the whole page. Without a filter, phones offer the camera, the photo library and files.
const chooser = h("input", { type: "file", hidden: true });
document.body.append(chooser);
function choose(multiple, then) {
  Object.assign(chooser, { multiple, value: "", onchange: () => then([...chooser.files]) });
  chooser.click();
}

/** iPhones photograph in HEIC, which little else can open. Where the browser can, it makes a JPEG of it. */
async function openToAll(file) {
  if (!HEIC.test(file.name) && !/^image\/hei[cf]/.test(file.type)) return file;
  const url = URL.createObjectURL(file);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    const { naturalWidth: w, naturalHeight: t } = picture, scale = Math.min(1, Math.sqrt(MAX_PIXELS / (w * t)));
    const canvas = h("canvas", { width: Math.round(w * scale), height: Math.round(t * scale) });
    canvas.getContext("2d").drawImage(picture, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.9));
    return jpeg ? new File([jpeg], file.name.replace(HEIC, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file; // it goes as it is, and its row says so
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---- One file

const views = new Map(); // id -> address of a picture that is still on this device
function pictureOf(file) {
  const u = uploads.look(file);
  if (u?.blob && !views.has(file.id)) views.set(file.id, URL.createObjectURL(u.blob));
  return views.get(file.id) ?? (!u || u.phase === "there" ? pictureAt(file.id) : null);
}
const isPicture = (file) => PICTURE.test(file.name) || /^image\//.test(file.type);
const shownHere = new Set(); // those that the player tapped on a thin line
function thumb(file) {
  const src = isPicture(file) && pictureOf(file);
  if (!src) return icon("file", 24);
  return h("img", { src, alt: "", loading: "lazy", onerror: async ({ target }) => {
    const kept = !target.src.startsWith("blob:") && await keptPicture(src);
    if (kept) target.src = kept;
    else target.parentElement.replaceWith(h("span", { class: "thumb" }, icon("file", 24)));
  } });
}
/** The sign in front of a file. A picture opens. */
function sign(file) {
  const src = isThin() && isPicture(file) && pictureOf(file);
  if (src && !src.startsWith("blob:") && !shownHere.has(file.id)) {
    const place = h("span", { class: "thumb" });
    onTap(place, src, h("button", { type: "button", class: "thumb", "data-k": "see:" + file.id, "aria-label": "Show " + file.name }, icon("file", 24)), (address) => { if (address !== src) views.set(file.id, address); shownHere.add(file.id); place.replaceWith(sign(file)); });
    return place;
  }
  const it = thumb(file);
  return it.tagName === "IMG" ? h("button", { type: "button", class: "thumb", "data-k": "see:" + file.id, "aria-label": "Enlarge " + file.name, onclick: (e) => enlarge(e.currentTarget) }, it) : h("span", { class: "thumb" }, it);
}

function timeLeft(seconds) {
  if (seconds < 10) return "a few seconds left";
  const [n, unit] = seconds < 55 ? [Math.round(seconds / 10) * 10, "second"]
    : seconds < 3570 ? [Math.round(seconds / 60), "minute"] : [Math.round(seconds / 3600), "hour"];
  return `about ${n} ${unit}${n === 1 ? "" : "s"} left`;
}

/** Whether a file in a draft was attached on another device and has not come from there yet. */
const isAway = (file) => Boolean(elsewhere(file)) && ["new", "elsewhere", "lost"].includes(uploads.look(file)?.phase ?? "new");
function sayOf(file) {
  const u = uploads.look(file), size = bytes(file.size), share = uploads.share(file), there = Math.floor(share * 100) + "%";
  if (u?.trouble) return u.trouble + ".";
  if (isAway(file)) return `On ${elsewhere(file)}. ` + (share ? `${there} of ${size} is here` : size);
  if (u?.phase === "going") {
    const progress = `${there} of ${size}`;
    if (game.line === "down") return `${progress}. Goes on when the app is back`;
    const remaining = file.size - Math.max(0, u.received), rate = uploads.rate(file);
    if (!remaining) return "All bytes received. Waiting to check the file";
    return rate ? `${progress} · ${bytes(Math.round(rate))}/s · ${timeLeft(remaining / rate)}` : progress;
  }
  return {
    new: size,
    elsewhere: `${there} of ${size}, sent from another page`,
    checking: "Comparing it with the file on this device",
    lost: `${there} of ${size} is there`,
    gone: "The browser cannot read it any more",
    changed: "It changed while it was sent",
  }[u?.phase] ?? size + (HEIC.test(file.name) ? ". Few programs open HEIC photos" : "");
}
const stuck = (file) => !isAway(file) && uploads.stuck([file]).length > 0;
const names = (files) => files.map((f) => f.name).join(", ");
const PICK = { // what went wrong with files that have to be picked again
  lost: (it) => `This page no longer has ${it}.`,
  gone: (it) => `The browser cannot read ${it} any more. It may have changed, moved or been deleted.`,
  changed: (it) => `${it} changed on this device while it was sent. An agent never gets a mix of two versions.`,
};
/** What the player has to do before files can go on, or null. */
export function needs(files) {
  const away = files.filter(isAway), said = [], stuck = uploads.stuck(files).filter((f) => !away.includes(f)), of = (phase) => stuck.filter((f) => uploads.look(f).phase === phase), refused = of("refused");
  for (const phase of Object.keys(PICK)) if (of(phase).length) said.push(PICK[phase](names(of(phase))));
  if (said.length) said.push(stuck.length - refused.length > 1 ? "Pick them again to go on." : "Pick it again to go on.");
  if (refused.length) said.push(`Take off ${names(refused)}, which the app refused.`);
  for (const [where, those] of Map.groupBy(away, elsewhere)) {
    const n = those.length, what = those.every((f) => PICTURE.test(f.name) || /^image\//.test(f.type)) ? "picture" : "file";
    said.push(`${n} ${what}${n > 1 ? "s are" : " is"} on ${where}. Open the app there, and ${n > 1 ? "they come" : "it comes"} along.`);
  }
  return said.join(" ") || null;
}

function pickAgain(file) {
  choose(false, async ([picked]) => {
    if (!picked) return;
    try {
      const blob = await openToAll(picked), { size } = game.state.uploads;
      if (blob.size > size) throw Error(`${blob.name} is too big. A file can have ${bytes(size)}`);
      if (!(await uploads.resume(file, blob))) toast(`${file.name} is not the same as before, so it starts from the beginning`);
    } catch (e) {
      toast(e.message, { bad: true });
    }
  });
}

/** @param remove what takes the file off, where that is possible */
function row(file, remove) {
  const u = uploads.look(file), moving = u && !["there", "refused"].includes(u.phase);
  return h("li", { class: "file" + (stuck(file) ? " asks" : ""), "data-file": file.id, vars: { part: uploads.share(file) } },
    sign(file),
    h("div", { class: "grow" }, h("strong", { title: file.name }, file.name), h("small", null, sayOf(file)),
      moving && h("div", { class: "part", role: "progressbar", "aria-label": file.name, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.floor(uploads.share(file) * 100) })),
    PICK[u?.phase] && !isAway(file) && cmd("pick:" + file.id, "Pick again", () => pickAgain(file), { cls: "main" }),
    remove && cmd("off:" + file.id, null, () => remove(file), { symbol: "close", cls: "square plain", title: "Remove " + file.name }));
}
/** The files of a message, as rows. */
export const fileList = (files, remove) => files?.length > 0 && h("ul", { class: "files", "aria-label": "Attached files" }, files.map((f) => row(f, remove)));

// Moves the bars of a file without drawing anything anew.
onProgress((file) => {
  for (const el of document.querySelectorAll(`[data-file="${file.id}"]`)) {
    el.style.setProperty("--part", uploads.share(file));
    el.querySelector("small").textContent = sayOf(file);
    el.querySelector(".part")?.setAttribute("aria-valuenow", Math.floor(uploads.share(file) * 100));
  }
});
/** What the player has to know about files that would not survive a reload. */
export function warning(files) {
  const fragile = uploads.fragile(files);
  return fragile.length > 0 && h("p", { class: "fate" }, icon("hourglass", 15),
    `Keep this page open until ${names(fragile)} ${fragile.length > 1 ? "are" : "is"} there. If it closes, you pick ${fragile.length > 1 ? "them" : "it"} again to go on.`);
}

// ---- The box

const reading = new Map(); // draft -> how many photos are being made ready
const takers = new WeakMap(); // box -> what it does with files

/**
 * A text box that takes speech and files: { box, update, ready }.
 * @param draft the unsent message. Its files are in `files`
 * @param most how long the message can be, with the lines that will name its files
 * @param asks what it answers, see `speakable`
 * @param more whether there is something to send besides these
 */
export function composer(text, draft, update, most, asks, more = () => false) {
  const box = speakable(text, draft, "text", undefined, asks), list = h("div", { class: "attached" });
  const clip = h("button", { type: "button", class: "btn plain clip", title: "Attach files", "aria-label": "Attach files", onclick: () => choose(true, take) }, icon("clip", 20));
  box.firstChild.append(clip);
  box.append(list);

  async function take(files) {
    const { size, count } = game.state.uploads;
    for (const file of files) {
      if (draft.files.length + (reading.get(draft) ?? 0) >= count) {
        toast(`A message can have ${count} files. Put the others in a zip file, or in another message`, { bad: true });
        break;
      }
      if (file.size > size) {
        toast(`${file.name} is too big. A file can have ${bytes(size)}`, { bad: true });
        continue;
      }
      reading.set(draft, (reading.get(draft) ?? 0) + 1);
      update();
      const ready = await openToAll(file);
      reading.set(draft, reading.get(draft) - 1);
      draft.files = [...draft.files, uploads.add(ready)];
      uploads.pump();
    }
    update();
  }
  function remove(file) {
    const at = draft.files.findIndex((f) => f.id === file.id);
    draft.files = draft.files.filter((f) => f.id !== file.id);
    uploads.remove([file]);
    update();
    // The button that had the focus is gone. Go to the file that took its place, the one before it, or the clip.
    const next = draft.files[at] ?? draft.files.at(-1);
    (next ? list.querySelector(`[data-k="off:${next.id}"]`) : clip)?.focus({ preventScroll: true });
  }
  const typed = text.maxLength;
  /** How many letters are left. The lines that name the files count too. */
  const room = () => most - draft.text.trim().length - lengthOf(draft.files, game.state.uploads.dir);
  const extra = () => Math.max(0, draft.files.length - (game.state.uploads.count));
  const tooLong = (left) => `Too long by ${-left} letters.`;
  /** What keeps the message from being sent as it is, or how much more fits. */
  function count() {
    const left = room(), taken = most - draft.text.trim().length - left;
    if (extra()) return h("p", { class: "fate asks" }, icon("flame", 15), `A message can have ${game.state.uploads.count} files. Take off ${extra()} to send it.`);
    if (left < 0) return h("p", { class: "fate asks" }, icon("flame", 15), tooLong(left) + (taken ? ` The files take ${taken} of ${most}.` : ""));
    return left < 500 && h("p", { class: "fate" }, `${left} letters left` + (taken ? `. The files take ${taken} of ${most}` : ""));
  }
  takers.set(box, take);
  text.addEventListener("paste", (e) => {
    const { files } = e.clipboardData, words = e.clipboardData.getData("text/plain").trim();
    // Copied cells come as text and as a picture of it. The text is what was meant.
    if (!files.length || (words && ![...files].some((f) => f.name === words))) return;
    e.preventDefault();
    take([...files]);
  });

  return {
    box,
    update() {
      const busy = reading.get(draft) > 0, need = needs(draft.files), left = room();
      // The browser stops the player at the end. What Edit brings back can still be longer, and is never cut.
      text.maxLength = Math.min(Math.max(typed, draft.text.length), Math.max(0, left + draft.text.trim().length));
      live(list, [draft.files, uploads.signature(draft.files), busy, game.line, left < 500 && left], () => [
        fileList(draft.files, remove), busy && h("p", { class: "muted" }, "Making the photo ready"), warning(draft.files),
        need && h("p", { class: "fate asks" }, icon("flame", 15), need), count(),
      ]);
    },
    /** Whether there is something to send. */
    ready: () => Boolean(draft.text.trim() || draft.files.length || isSpeaking(draft) || more()) && !reading.get(draft) && !extra() && room() >= 0
      && !draft.files.some((f) => uploads.look(f)?.phase === "refused"),
    why() {
      const left = room();
      return left < 0 ? tooLong(left) : extra() ? "There are too many files." : needs(draft.files)
        || (reading.get(draft) ? "A photo is still being made ready." : "There is nothing to send.");
    },
  };
}

// ---- Dropping. Outside a box nothing happens: the browser would open the file in place of the map.

const carries = (e) => e.dataTransfer?.types.includes("Files");
const boxAt = (e) => (game.state && e.target.closest?.("form")?.querySelector(".voiced:has(.clip)")) || null;
let aimed = null;
function aim(box) {
  aimed?.classList.remove("over");
  aimed = box;
  aimed?.classList.add("over");
}
addEventListener("dragover", (e) => {
  if (!carries(e)) return;
  e.preventDefault();
  aim(boxAt(e));
  e.dataTransfer.dropEffect = aimed ? "copy" : "none";
});
addEventListener("dragleave", (e) => e.relatedTarget || aim(null));
addEventListener("drop", (e) => {
  if (!carries(e)) return;
  e.preventDefault();
  const box = boxAt(e), items = [...e.dataTransfer.items].filter((i) => i.kind === "file");
  aim(null);
  if (!box) return;
  if (items.some((i) => i.webkitGetAsEntry?.()?.isDirectory)) toast("Folders cannot be attached. Make a zip file of it first", { bad: true });
  const files = items.filter((i) => !i.webkitGetAsEntry?.()?.isDirectory).map((i) => i.getAsFile()).filter(Boolean);
  if (files.length) takers.get(box)(files);
});

addEventListener("beforeunload", (e) => uploads.anyFragile() && e.preventDefault());
