// The real inbox, routes, outbox and transcript, with a stand-in Paseo and made-up requests.
import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { KINDS } from "../approval-links.mjs";
import { createHandler } from "../app.mjs";
import { inlinePaseo, openStage, until } from "../testing.mjs";
import { withFiles } from "../public/files.js";

const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots } = process.env;
const owner = "0x7e5f455209" + "1a69125d5dfcb7b8c2659029395bdf";
inlinePaseo();

test("request comments on a phone: private input, stable focus, Undo, reconnect, reply and History", { timeout: 55_000 }, async (t) => {
  const stage = await openStage({ requests: { owner: () => owner, fetch: async () => Response.json({}) } });
  t.after(() => stage.close());
  const by = await stage.town(), other = await stage.town("Fernhollow");
  const ask = async (kind, agent = by) => (await stage.game.hands({ action: "ask/" + kind, agent, why: "To try the sample release.", body: KINDS[kind].example })).id;
  const [secret, access, courier, npm] = [await ask("secret"), await ask("access"), await ask("courier", other), await ask("npm", other)];
  // The card is gone, but the server still has an undelivered comment. Its player text is not the delivery prompt.
  const [{ id: town, governor }] = (await stage.game.state()).towns, orphanText = "Could you explain the account choice?", reportText = "Can you check the totals?";
  await stage.stop();
  const messagesFile = join(stage.home, "messages.json");
  const saved = await readFile(messagesFile, "utf8").then(JSON.parse, (e) => {
    if (e.code !== "ENOENT") throw e;
    return { version: 1, messages: [] };
  });
  for (const [kind, text, prompt] of [["approval", orphanText, ""], ["report", reportText, "About the earlier report."]]) {
    saved.messages.push({ id: kind + "comment000000000001", to: by, name: governor.name, town, path: "send", state: "refused", at: stage.clock,
      reason: "That card is no longer here", body: { agentId: by, comment: { kind, id: "removed-" + kind, text }, prompt } });
  }
  await writeFile(messagesFile, JSON.stringify(saved));
  stage.open();
  let handle;
  const server = http.createServer((...args) => handle(...args));
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`;
  const lines = [], posts = [], errors = [];
  handle = createHandler({ game: stage.game, port, log: (...args) => lines.push(args.join(" ")) });
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { webkit } = createRequire(tools + "/")("playwright-core"), browser = await webkit.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  await context.route(/^https?:/, (route) => route.request().url().startsWith(origin + "/") ? route.continue() : route.abort());
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (r) => { if (r.method() === "POST") posts.push(r.postData() ?? ""); });
  const card = (id) => page.locator(`article.approval[data-id="approval:${id}"]`);
  const first = card(secret), textarea = first.getByRole("textbox", { name: "Comment, not an answer" });
  const send = first.getByRole("button", { name: "Send", exact: true });
  const capture = async (name) => { if (shots) await page.screenshot({ path: join(shots, name + ".png") }); };
  await page.goto(origin + "/#governors/decisions");
  for (const id of [secret, access, courier, npm]) await card(id).getByRole("button", { name: "Comment or ask" }).waitFor();
  await first.getByRole("button", { name: "Comment or ask" }).tap();
  await first.getByText("Don’t paste the secret here.").waitFor();
  await first.getByRole("button", { name: "Speak instead of typing" }).waitFor();
  const values = ["ghp_" + "0123456789".repeat(4), "Tr0ub4dor&3", "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b"];
  const problem = "This looks like a secret, so it was not saved or sent. If it isn't one, add a few words or describe it instead.";
  for (const value of values) for (const text of [value, `Here:\n${value}`]) {
    await textarea.fill(text);
    await first.getByText(problem).waitFor();
    assert.equal(await textarea.inputValue(), text);
    assert.ok(await send.isDisabled());
    await textarea.press("Enter");
  }
  assert.ok(!posts.some((text) => values.some((value) => text.includes(value))));
  const stored = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  assert.ok(!values.some((value) => stored.includes(value)));
  const refused = await page.request.post(origin + "/api/decision/comment", { data: { id: secret, text: values[1], request: true }, headers: { origin, "X-Civ-Map": "huge" } });
  assert.equal(refused.status(), 400);
  assert.equal(await refused.json(), problem);
  assert.ok(!lines.some((text) => values.some((value) => text.includes(value))));
  const marker = withFiles("Please read the report.", [{ path: `/example/${"1".repeat(20)}/e42-9f27e01f-f09b-4a17-ab31-d4b6ce72cd73.pdf`, type: "application/pdf", size: 13 }]);
  await textarea.fill(marker);
  assert.ok(await send.isEnabled());
  assert.ok((await page.evaluate(() => Object.values(localStorage).join("\n"))).includes("e42-9f27e01f"));

  const text = "Where do I find this key?", reply = "In developer settings, under API keys.";
  await textarea.fill(text);
  await page.evaluate(() => { document.activeElement.setSelectionRange(6, 6); });
  await stage.game.hands({ action: "ask/secret", agent: by, why: "To try the sample release.", body: { ...KINDS.secret.example, steps: ["Open Settings and tap API keys."] } });
  // A new server state must not replace the textarea, despite changing the request above it.
  await stage.game.approvals.deny(access);
  await card(access).waitFor({ state: "detached" });
  assert.deepEqual(await textarea.evaluate((el) => [el === document.activeElement, el.selectionStart, el.value]), [true, 6, text]);
  await first.scrollIntoViewIfNeeded();
  await capture("01-request-composer");
  await page.reload();
  await textarea.waitFor();
  assert.equal(await textarea.inputValue(), text);
  await context.setOffline(true);
  await send.tap();
  await first.getByRole("button", { name: "Undo", exact: true }).tap();
  assert.equal(await textarea.inputValue(), text);
  await send.tap();
  await first.getByText("Sends when you reconnect").waitFor({ timeout: 15_000 });
  await context.setOffline(false);
  await until(async () => (await stage.said(by)).some((m) => m.includes(text)));
  await stage.say(by, reply);
  await first.getByText(reply, { exact: true }).waitFor();
  await page.reload();
  await first.getByText(reply, { exact: true }).waitFor();
  await first.getByRole("button", { name: "Reply", exact: true }).waitFor();
  await first.scrollIntoViewIfNeeded();
  await capture("02-request-reply");
  await stage.game.approvals.deny(secret);
  await page.getByRole("link", { name: "History", exact: true }).tap();
  await page.getByRole("region", { name: "Said on this card" }).getByText(reply, { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Reply", exact: true }).count(), 0);
  await capture("03-request-history");
  await page.goto(origin + "/#governors/messages");
  const orphan = page.locator(".note").filter({ hasText: orphanText });
  await orphan.getByText(orphanText, { exact: true }).waitFor({ timeout: 5000 });
  assert.equal(await orphan.getByRole("button", { name: "Edit", exact: true }).count(), 0, "a missing request must not open an unchecked box");
  const report = page.locator(".note").filter({ hasText: reportText });
  await report.getByRole("button", { name: "Edit", exact: true }).tap({ timeout: 5000 });
  const returned = page.locator(`textarea[data-draft="order:${town}"]`);
  await returned.waitFor({ timeout: 5000 });
  assert.equal(await returned.inputValue(), reportText);
  assert.deepEqual(errors, []);
  await context.close();
  await stage.stop();
  for (const file of await readdir(stage.root, { recursive: true, withFileTypes: true })) if (file.isFile()) {
    const bytes = await readFile(join(file.parentPath, file.name));
    assert.ok(!values.some((value) => bytes.includes(value)), file.name);
  }
});
