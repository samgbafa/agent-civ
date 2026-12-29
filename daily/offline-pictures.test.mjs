// An offline picture must not outlive the text that let it be kept. Use made-up messages, reports and picture bytes in both browsers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BROWSERS, openMap } from './offline-stage.mjs';

for (const name of BROWSERS) test(`${name}: picture eligibility follows redaction through a merge and a rules upgrade`, { timeout: 90_000 }, async (t) => {
  const { phone, faults } = await openMap(t, name), { open } = await phone(), page = await open();
  await page.ready();
  // Keep the background saver out of this fixture: it would naturally prune made-up chat IDs.
  await page.evaluate(async () => {
    const { game } = await import('/hud/game.js'), { saving } = await import('/hud/saving.js');
    game.line = 'down';
    while (saving.running) await new Promise((go) => setTimeout(go, 50));
  });
  const got = await page.evaluate(async () => {
    const o = await import('/hud/offline.js'), { texts } = await import('/hud/copy-store.js'), { cleanTalk } = await import('/hud/withheld.js'), owner = (await import('/copy.js')).whose();
    const id = 'fixture-chat', report = 'research/fixture', wanted = () => [id];
    const names = ['file/code', 'file/ordinary', 'small/nested', 'whole/nested', 'small/ordinary', 'whole/card'];
    const message = (key, text, file) => ({ key, text, ...(file && { files: [{ id: file, name: file + '.png' }] }) });
    const door = message('door', 'Go to https://example.net/login/device'), code = message('code', 'BXTM-FQPR', 'code'), ordinary = message('ordinary', 'This is the quay.', 'ordinary');
    const paper = { text: 'Field report', remarks: [{ text: 'DB_PASSWORD=' + 'fixture' + '3182' }], pictures: [{ id: 'nested' }] };
    const chat = () => o.chatIs(id).then((it) => it.files.map((file) => file.id).sort());
    const write = async (said, mark) => {
      if (!await o.keepChat(id, { said, more: true, mark, owner }, wanted)) throw Error('Could not keep fixture chat ' + mark);
    };
    await write([door, code, ordinary], 'a');
    const stored = await o.keptChat(id), first = await chat();
    await o.keepOlder(id, [message('old', 'We built the harbour.')], false, { owner });
    const older = await chat();
    await write([ordinary, message('new', 'The tide is out.')], 'b');
    const joined = await chat();
    // Page-back can introduce the link for a code that looked ordinary on the first page.
    await write([code, ordinary], 'c');
    await o.keepOlder(id, [door], false, { owner });
    const newContext = await chat();
    await write([code, ordinary, message('more', 'We are done.')], 'd');
    const cachedDoor = await chat();
    await o.keepPage(report, paper, { owner });
    const nested = (await o.pageIs(report)).pictures;

    // What version 3 actually left: redacted chat text, but a stale list that permitted downloading its picture.
    await texts.put('chat:' + id, { said: cleanTalk([door, code, ordinary]), more: false }, owner);
    (await o.chatIs(id)).files = [{ id: 'ordinary' }, { id: 'code' }];
    await o.keepPage(report, { ...paper, remarks: [] }, { owner });
    await texts.put('page:' + report, paper, owner); // a newly recognised secret below the main text
    await o.keepPage('research/ordinary', { text: 'Quay plan', pictures: [{ id: 'ordinary' }] }, { owner });
    const kept = await o.keptState();
    await texts.put('state', { ...kept, state: { ...kept.state, reports: [{ ...paper, pictures: [{ id: 'card' }] }] } }, owner);
    await texts.put('rules', 3, owner);
    for (const name of names) await o.keepPicture(name, Uint8Array.of(0, 1, 2), 'image/png', owner);
    await o.cleanAgain();
    const [chats, pages, pictures, fresh] = await Promise.all(['chats', 'pages', 'pictures', 'page:' + report].map((k) => texts.get(k)));
    const bytesLeft = (await Promise.all(names.map(async (n) => (await texts.getBytes('picture:' + n)) ? n : null))).filter(Boolean);
    return { text: stored.said[1].text, first, older, joined, newContext, cachedDoor, nested, chatAfter: chats[id].files.map((f) => f.id), pageAfter: pages[report].pictures,
      remaining: Object.keys(pictures).sort(), bytesLeft, remark: fresh.remarks[0].text };
  });
  assert.deepEqual(got, { text: '(a code)', first: ['ordinary'], older: ['ordinary'], joined: ['ordinary'], newContext: ['ordinary'], cachedDoor: ['ordinary'], nested: [],
    chatAfter: ['ordinary'], pageAfter: [], remaining: ['file/ordinary', 'small/ordinary'], bytesLeft: ['file/ordinary', 'small/ordinary'],
    remark: '(Not kept on this device: it looks like a password or a key.)' });
  assert.deepEqual(faults, []);
});
