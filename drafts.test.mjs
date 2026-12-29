// reads: nothing
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

// The page's own modules, with what they need of a browser.
const disk = new Map();
let full = false;
globalThis.location = { search: '' };
globalThis.addEventListener = () => {};
globalThis.document = new EventTarget();
globalThis.window = new EventTarget();
globalThis.localStorage = {
  getItem: (key) => disk.get(key) ?? null,
  removeItem(key) { disk.delete(key); delete this[key]; },
  setItem(key, text) { if (full) throw new Error('QuotaExceededError'); disk.set(key, text); Object.defineProperty(this, key, { value: text, enumerable: true, configurable: true }); },
};
registerHooks({ resolve: (name, context, next) => next(name.startsWith('/') && !name.startsWith('//') && context.parentURL?.includes('/public/') ? new URL('./public' + name, import.meta.url).href : name, context) });

const put = (id, draft) => localStorage.setItem('draft:order:' + id, JSON.stringify(draft));
const before = (id) => JSON.parse(localStorage.getItem('draft:order:' + id));
const { drafts } = await import('./public/hud/drafts.js');

test('a draft from when an order had a care level, a building and a tile keeps its words and files, and nothing else', () => {
  const file = { id: 'f1', name: 'plan.pdf' };
  put('old', { text: 'Fix it', files: [file], kind: 'farm', tile: { q: 3, r: 4 }, level: 'careful', care: 'careful' });
  assert.deepEqual({ ...drafts.get('order:old') }, { text: 'Fix it', files: [file] });
  drafts.get('order:old').files = [];
  drafts.get('order:old').text = '';
  assert.equal(localStorage.getItem('draft:order:old'), null, 'a level alone is no draft');
});

test('what is written for a new town outlives a reload, a mere proposal is not kept, and both are gone once the server has it', async () => {
  let page = 0;
  /** Loads the page anew: everything it held in memory is gone. */
  const reload = async () => (await import('./public/hud/drafts.js?page=' + ++page)).drafts;
  const first = { name: 'Penny Hill', charter: 'Payments', regions: ['field-notes'], fresh: false, model: 'opus' }, here = { q: 4, r: 7 }, near = { q: 5, r: 7 };
  const kept = () => Object.keys(localStorage).filter((key) => key.startsWith('draft:found:'));
  let drafts = await reload();
  assert.equal(drafts.forTown('unit-1', here, first).charter, 'Payments');
  assert.deepEqual(kept(), [], 'nobody has written anything yet');
  drafts.forTown('unit-1', here, first).charter = 'Payments, and nothing about refunds';
  drafts.forTown('unit-1', here, first).regions = ['field-notes', 'reader-desk'];
  assert.equal(drafts.forTown('unit-1', near, first).charter, 'Payments', 'the place next to it is another town');
  drafts.forTown('unit-1', near, first).charter = 'Refunds';

  drafts = await reload();
  const { name, charter, regions, fresh, model } = drafts.forTown('unit-1', here, { ...first, name: 'Another', charter: '' });
  assert.deepEqual({ name, charter, regions, fresh, model }, { ...first, charter: 'Payments, and nothing about refunds', regions: ['field-notes', 'reader-desk'] });
  assert.equal(drafts.forTown('unit-1', near, first).charter, 'Refunds');
  assert.equal(drafts.forTown('unit-12', here, first).charter, 'Payments', 'another settler has its own');
  drafts.forTown('unit-12', here, first).charter = 'Taxes';

  drafts.founded('unit-1');
  for (const page of [drafts, await reload()]) {
    for (const place of [here, near]) assert.equal(page.forTown('unit-1', place, first).charter, 'Payments');
    assert.equal(page.forTown('unit-12', here, first).charter, 'Taxes');
  }
});

test('a draft says when the device has no room for it, until there is some again', async () => {
  const draft = drafts.get('order:full');
  draft.text = 'Fix';
  assert.equal(drafts.lasts(draft), true);
  full = true;
  draft.text = 'Fix the invoices';
  assert.equal(drafts.lasts(draft), false);
  assert.equal(draft.text, 'Fix the invoices');
  assert.equal(before('full').text, 'Fix', 'what a reload would bring');
  full = false;
  assert.equal(drafts.lasts(draft), true, 'without another word from the player');
  assert.equal(before('full').text, 'Fix the invoices');
  full = true;
  draft.text += '!';
  draft.text = '';
  assert.equal(drafts.lasts(draft), true, 'nothing is left to keep');
  full = false;
});

test('an empty draft is not kept', () => {
  const draft = drafts.get('order:gone');
  draft.text = 'Fix it';
  assert.equal(before('gone').text, 'Fix it');
  draft.text = '';
  assert.equal(localStorage.getItem('draft:order:gone'), null);
});
