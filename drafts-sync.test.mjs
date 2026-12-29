// reads: public/
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { digest, openAccess, secret } from "./access-store.mjs";
import { createAccess } from "./access.mjs";
import { createHandler } from "./app.mjs";
import { dice, lab } from "./drafts-lab.mjs";
import { openDrafts } from "./drafts.mjs";
import { unite, uniteText } from "./public/hud/unite.js";

const WALKS = Number(process.env.CIV_WALKS) || 100, ONLY = Number(process.env.CIV_SEED) || 0;
function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), "civ-drafts-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const A = "order:keystone", B = "answer:d1";
const textOf = (page, id = A) => page.storage.drafts[id]?.text ?? "";
const type = (page, more, id = A) => page.set(id, { ...page.storage.drafts[id], text: textOf(page, id) + more });

test("begun on the phone, finished on the computer, sent from there", async (t) => {
  const world = lab({ dir: folder(t) }), phone = world.open(), desk = world.open();
  type(phone, "Please look at the");
  await world.pass(3000);
  assert.equal(textOf(desk), "Please look at the");
  type(desk, " north gate");
  await world.pass(3000);
  assert.equal(textOf(phone), "Please look at the north gate");
  desk.set(A, null); // sent
  await world.pass(3000);
  assert.deepEqual([phone.storage.drafts, desk.storage.drafts, world.both], [{}, {}, 0]);
  type(phone, "Please look at the north gate"); // the same words once more are a new draft
  await world.pass(3000);
  assert.equal(textOf(desk), "Please look at the north gate");
});

test("written on both without a line: both stay, on both, and the page is told", async (t) => {
  const world = lab({ dir: folder(t) }), phone = world.open(), desk = world.open();
  type(phone, "Shared start");
  await world.pass(3000);
  phone.online = desk.online = false;
  type(phone, "\nfrom the phone");
  type(desk, "\nfrom the desk");
  await world.pass(3000);
  await world.calm();
  assert.ok(world.agree());
  assert.deepEqual(textOf(phone).split("\n").sort(), ["Shared start", "from the desk", "from the phone"]);
  assert.equal(world.both, 1);
});

test("a grouped answer keeps edits to different questions and keeps both notes on the same question", async (t) => {
  const world = lab({ dir: folder(t) }), phone = world.open(), desk = world.open();
  phone.set(B, { "text:Which towns?": "Riverside", "pick:When?": ["Morning"] });
  await world.pass(3000);
  phone.online = desk.online = false;
  phone.set(B, { ...phone.storage.drafts[B], "text:Which towns?": "Riverside\nHilltop" });
  desk.set(B, { ...desk.storage.drafts[B], "text:Which towns?": "Riverside\nNorthgate", "text:Which model?": "Sol" });
  await world.pass(3000);
  await world.calm();
  for (const page of [phone, desk]) {
    const draft = page.storage.drafts[B];
    assert.deepEqual(draft["text:Which towns?"].split("\n").sort(), ["Hilltop", "Northgate", "Riverside"]);
    assert.equal(draft["text:Which model?"], "Sol");
    assert.deepEqual(draft["pick:When?"], ["Morning"]);
  }
});

test("sent on one while the other had written more: that stays", async (t) => {
  const world = lab({ dir: folder(t) }), phone = world.open(), desk = world.open();
  type(phone, "Fix the bug");
  await world.pass(3000);
  phone.online = false;
  type(phone, " and test it");
  desk.set(A, null);
  await world.pass(3000);
  await world.calm();
  assert.deepEqual([textOf(phone), textOf(desk)], ["Fix the bug and test it", "Fix the bug and test it"]);
});

test("a reply that is lost doubles nothing, whatever is written meanwhile", async (t) => {
  const world = lab({ dir: folder(t), roll: () => 20 }), phone = world.open(); // 20: it gets there, and the answer does not come back
  await world.pass(100);
  world.broken = true;
  type(phone, "One");
  await world.pass(2000);
  type(phone, " two");
  await world.pass(9000);
  type(phone, " three");
  await world.calm();
  const desk = world.open();
  await world.pass(1000);
  assert.deepEqual([textOf(phone), textOf(desk), world.both], ["One two three", "One two three", 0]);
});

test("the reply was lost, and the other device has changed those words since: they do not come back", async (t) => {
  const world = lab({ dir: folder(t), roll: () => 20 }), phone = world.open(), desk = world.open();
  await world.pass(100);
  world.broken = true;
  type(phone, "One");
  await world.pass(1240); // it is there, and nobody told the phone
  phone.online = false;
  world.broken = false;
  await world.pass(3000);
  assert.equal(textOf(desk), "One");
  desk.set(A, { text: "Uno" });
  await world.pass(3000);
  await world.calm();
  assert.deepEqual([textOf(phone), textOf(desk), world.both], ["Uno", "Uno", 0]);
});

test("an older copy of the file is put back: what the devices have since then is still there, and they hear of each other again", async (t) => {
  const dir = folder(t), world = lab({ dir }), phone = world.open(), desk = world.open();
  type(phone, "First");
  await world.pass(3000);
  const [name] = readdirSync(dir), kept = readFileSync(join(dir, name));
  for (const more of [" second", " third", " fourth"]) { type(phone, more); await world.pass(3000); }
  writeFileSync(join(dir, name), kept);
  world.restart();
  type(phone, " fifth");
  await world.pass(3000);
  await world.calm();
  assert.deepEqual([textOf(phone), textOf(desk)], ["First second third fourth fifth", "First second third fourth fifth"]);
});

test("while the player speaks or has a form open, nothing changes under their hands. It comes afterwards, also after a reload", async (t) => {
  const world = lab({ dir: folder(t) }), phone = world.open(), desk = world.open();
  desk.busy.add(A);
  type(phone, "From the phone");
  await world.pass(30_000);
  assert.equal(textOf(desk), "");
  world.close(desk);
  const again = world.open(desk.storage);
  await world.pass(3000);
  assert.equal(textOf(again), "From the phone");
});

test("a device that has drafts from before brings them along, and a lost file is made whole again", async (t) => {
  const dir = folder(t), world = lab({ dir }), phone = world.open({ drafts: { [A]: { text: "Old words" }, [B]: { text: "", option: "x" } }, memory: null }), desk = world.open();
  await world.pass(3000);
  assert.equal(textOf(desk), "Old words");
  const [name] = readdirSync(dir), kept = readFileSync(join(dir, name));
  assert.equal(statSync(join(dir, name)).mode & 0o777, 0o600);
  rmSync(join(dir, name));
  world.restart();
  await world.calm();
  assert.ok(world.agree() && textOf(desk) === "Old words" && world.both === 0);
  type(desk, " and new ones");
  await world.pass(3000);
  writeFileSync(join(dir, name), kept); // an older copy
  world.restart();
  type(phone, "!");
  await world.calm();
  assert.ok(world.agree());
  assert.match(textOf(phone), /Old words and new ones!/);
});

test("words are put together by lines, and nothing is dropped because it stands inside something else", () => {
  assert.equal(uniteText("a\nb\nc", "a1\nb\nc", "a\nb\nc1"), "a1\nb\nc1");
  assert.equal(uniteText("a\nb", "a\nb\nmine", "a\nb\ntheirs"), "a\nb\ntheirs\nmine");
  assert.equal(uniteText("a\nb\nc", "a\nc", "a\nb\nc\nd"), "a\nc\nd");
  assert.equal(uniteText("", "no", "not now"), "not now\nno");
  assert.equal(uniteText("", "Hello", "Hello there"), "Hello there");
  const file = (id) => ({ id, name: id });
  assert.deepEqual(unite({ files: [file("a"), file("b")] }, { files: [file("b"), file("c")] }, { files: [file("a"), file("b"), file("d")], way: "hand" }).value, { files: [file("b"), file("d"), file("c")], way: "hand" });
});

test(`${WALKS} times one device after the other, on a bad line: exactly what was written, nothing twice, nothing back from the dead`, { timeout: 60_000 }, async (t) => {
  for (let seed = ONLY || 1; seed <= (ONLY || WALKS); seed++) {
    const roll = dice(seed + 5000), world = lab({ dir: folder(t), roll }), pages = [world.open(), world.open(), world.open()];
    let want = "", n = 0;
    for (let turn = 0; turn < 5; turn++) {
      const i = roll(3);
      world.broken = true;
      for (let step = 0; step < 8; step++) {
        if (!roll(8)) { world.close(pages[i]); pages[i] = world.open(pages[i].storage); }
        const lines = want.split("\n"), at = roll(lines.length);
        want = !roll(9) ? "" : !roll(5) ? lines.toSpliced(at, 1).join("\n") : !roll(4) ? lines.with(at, (lines[at] + " x" + n++).trim()).join("\n") : want + (want && (roll(2) ? "\n" : " ")) + "w" + n++;
        pages[i].set(A, want ? { text: want } : null);
        await world.pass(roll(5000));
      }
      await world.calm();
      for (const page of pages) assert.equal(textOf(page), want, `seed ${seed}, turn ${turn}`);
    }
    assert.equal(world.both, 0);
  }
});

test(`${WALKS} times at random: all devices agree in the end, and no word is lost`, { timeout: 60_000 }, async (t) => {
  let doubled = 0, words = 0;
  for (let seed = ONLY || 1; seed <= (ONLY || WALKS); seed++) {
    const roll = dice(seed), world = lab({ dir: folder(t), roll }), gone = new Set(), typed = new Set(); // gone: taken out or sent by the player, wherever
    let n = 0;
    world.broken = true;
    const pages = [world.open(), world.open(), world.open()];
    if (roll(2)) pages.push(world.open(pages[0].storage)); // a second tab
    for (let step = 0; step < 30; step++) {
      const i = roll(pages.length), page = pages[i], id = roll(4) ? A : B, now = textOf(page, id), word = `w${seed}x${n++}`;
      switch (roll(12)) {
        case 0: page.online = !page.online; break;
        case 1: world.close(page); pages[i] = world.open(page.storage); break; // reloaded
        case 2: for (const w of now.match(/w\d+x\d+/g) ?? []) gone.add(w); page.set(id, null); break; // sent
        case 3: { const out = now.split("\n"), line = out.splice(roll(out.length), 1)[0]; for (const w of line.match(/w\d+x\d+/g) ?? []) gone.add(w); page.set(id, out.join("\n") ? { text: out.join("\n") } : null); break; }
        case 4: page.busy.has(id) ? page.busy.delete(id) : page.busy.add(id); break;
        case 5: world.restart(); break;
        case 6: case 7: typed.add(word); page.set(id, { text: word + (now && "\n" + now) }); break;
        case 8: { const out = now.split("\n"), at = roll(out.length); typed.add(word); out[at] = (out[at] + " " + word).trim(); page.set(id, { text: out.join("\n") }); break; }
        default: typed.add(word); page.set(id, { text: now + (now && (roll(2) ? "\n" : " ")) + word });
      }
      await world.pass(roll(4) ? roll(2500) : roll(15_000));
    }
    await world.calm();
    assert.ok(world.agree(), "they do not agree, seed " + seed + ": " + JSON.stringify(world.devices.map((d) => d.storage.drafts)));
    const all = [textOf(world.devices[0], A), textOf(world.devices[0], B)].join("\n").match(/w\d+x\d+/g) ?? [];
    for (const w of typed) assert.ok(gone.has(w) || all.includes(w), `${w} is lost, seed ${seed}`);
    doubled += all.length - new Set(all).size;
    words += all.length;
  }
  t.diagnostic(`${words} words in the end, ${doubled} of them twice`);
});

test("only the signed-in owner of a protected map gets to them, and nothing else carries a word of them", async (t) => {
  const dir = folder(t), world = join(dir, "world"), logged = [], access = createAccess(world), drafts = openDrafts({ dir: join(dir, "drafts") });
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = "http://127.0.0.1:" + server.address().port;
  const game = { state: async () => ({ towns: [], units: [], explored: [], now: 1 }) };
  handle = createHandler({ game, port: server.address().port, access, drafts, log: (...words) => logged.push(words.join(" ")) });
  const ledger = openAccess(world);
  t.after(() => { server.closeAllConnections(); server.close(); ledger.close(); access.close(); });
  const words = "a private thought", body = { store: null, since: 0, changes: [{ id: "order:t1", base: 0, op: "op-00000001", after: [], value: { text: words } }] };
  const ask = (cookie, what = body, more = {}) => fetch(origin + "/api/drafts", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, ...(cookie && { Cookie: cookie }), ...more }, body: JSON.stringify(what) });
  const state = async (cookie) => (await fetch(origin + "/api/state", { headers: cookie ? { Cookie: cookie } : {} })).json();
  assert.equal((await ask()).status, 403, "nobody knows whose they would be");
  assert.equal((await state()).drafts, null);
  const signIn = (owner, first) => {
    const token = secret();
    assert.ok(ledger.issue({ hash: digest(token), id: secret(), origin, device: "test", now: Date.now(), owner, generation: ledger.current().generation }, first));
    return "civ-session=" + token;
  };
  const one = "0x" + "a1".repeat(20), two = "0x" + "b2".repeat(20), cookie = signIn(one, true);
  assert.equal((await ask()).status, 401);
  assert.equal((await ask("civ-session=" + secret())).status, 401);
  assert.equal((await ask(cookie, body, { Origin: "http://elsewhere.test" })).status, 403);
  const kept = await (await ask(cookie)).json();
  assert.deepEqual(kept.drafts, [{ id: "order:t1", rev: 1, yours: true }]);
  assert.equal((await state(cookie)).drafts, kept.store + ".1");
  assert.ok(!JSON.stringify(await state(cookie)).includes(words));
  const all = { store: null, since: 0, changes: [] };
  assert.equal((await (await ask(cookie, all)).json()).drafts[0].value.text, words);
  for (const bad of [{ ...body, since: -1 }, { ...body, changes: [{ ...body.changes[0], id: "../../x" }] }, { ...body, changes: [{ ...body.changes[0], value: "text" }] }]) assert.equal((await ask(cookie, bad)).status, 400);
  ledger.reset(two);
  assert.equal((await ask(cookie)).status, 401);
  const other = signIn(two);
  assert.deepEqual((await (await ask(other, all)).json()).drafts, [], "a new owner does not see those of the one before");
  assert.deepEqual([statSync(join(dir, "drafts")).mode & 0o777, readdirSync(join(dir, "drafts")).length, readdirSync(dir).sort()], [0o700, 1, ["drafts", "world.access"]], "beside the world, not in it");
  assert.ok(!logged.join().includes(words));
});
