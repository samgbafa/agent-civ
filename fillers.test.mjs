import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withoutFillers } from './public/fillers.js';
import { certain, holds, touches } from './public/words.js';

const examples = [
  ['So, um, I think', 'So, I think'],
  ['advisors, um, um, and the map', 'advisors, and the map'],
  ['a guide, uh. And then', 'a guide. And then'],
  ['Um. And then it works', 'And then it works'],
  ['Um, and then', 'And then'],
  ['Really, uh?', 'Really?'],
  ['Um. uh, er… ah! eh? umm, uhh, err, ahh, ehh, hmm, hm, mm, mmm, erm, urm, ugh.', ''],
  ['Before the next shift checks the shelves, er, move the older notes to the west cupboard, ah, and tell Mira.',
    'Before the next shift checks the shelves, move the older notes to the west cupboard, and tell Mira.'],
  ['Um, put the blue ledger by the door, uh, and leave the lantern lit, hmm.',
    'Put the blue ledger by the door, and leave the lantern lit.'],
  ['The bell, uh?  good, everyone heard it.', 'The bell? Good, everyone heard it.'],
  ['Send it (umm) tomorrow, eh.', 'Send it tomorrow.'],
  ['( um. )', ''],
  ['Um, “turn right at the bridge.”', '“Turn right at the bridge.”'],
  ['Meet Umm Kulthum at the ER; send MM and UH the notes.', 'Meet Umm Kulthum at the ER; send MM and UH the notes.'],
  ['The rail is 35 mm wide, uh, and the gap is 35mm.', 'The rail is 35 mm wide, and the gap is 35mm.'],
  ['Uh-huh, take the uh-huh signal literally; uh, ask Ahmed.', 'Uh-huh, take the uh-huh signal literally; ask Ahmed.'],
  ['He said "um"; she wrote ‘ugh’ and “hm!”.', 'He said "um"; she wrote ‘ugh’ and “hm!”.'],
  ['Email um@atlas.test and open https://uh.example/ah?width=mm, uh, after lunch.',
    'Email um@atlas.test and open https://uh.example/ah?width=mm, after lunch.'],
  ['Try ./um/lib or C:\\maps\\uh, er, but leave config.ah intact.',
    'Try ./um/lib or C:\\maps\\uh, but leave config.ah intact.'],
  ['In the next patch, erm, use `let um = hmm` or check(uh).', 'In the next patch, use `let um = hmm` or check(uh).'],
  ['Set x = uh; leave um = 1 for now.', 'Set x = uh; leave um = 1 for now.'],
  ['Read it:\n```js\n// um, keep the mark\nconst flag = `uh`;\n```\nUh, then run it.',
    'Read it:\n```js\n// um, keep the mark\nconst flag = `uh`;\n```\nThen run it.'],
  ['\tI mean, like,  you know.\r\n\r\n  Not the same spacing!  ', '\tI mean, like,  you know.\r\n\r\n  Not the same spacing!  '],
  ['Check the gate, uh.\r\nUm, take the keys.\r\nuh\r\nLeave the note.',
    'Check the gate.\r\nTake the keys.\r\n\r\nLeave the note.'],
  ['By the dam,uh,watch the water.', 'By the dam, watch the water.'],
  ['Before dusk, eh, uh!', 'Before dusk!'],
  ['No humming, no ahistorical claims, no um’s here.', 'No humming, no ahistorical claims, no um’s here.'],
];

for (const [before, after] of examples) test(JSON.stringify(before), () => {
  assert.equal(withoutFillers(before), after);
  assert.equal(withoutFillers(after), after);
});

test('delivery sees the same words on either side of the change, but a sound alone proves nothing', () => {
  const old = 'Um, move the lantern, uh, to the east gate.', clean = 'Move the lantern, to the east gate.';
  for (const [message, transcript] of [[old, clean], [clean, old]]) {
    assert.equal(certain(message, transcript, 5), true);
    assert.equal(holds(message, transcript), true);
  }
  assert.equal(touches('the lantern to', old), true);
  assert.equal(holds('um, uh', 'um, uh'), false);
  assert.equal(touches('um, uh', 'um, uh'), false);
  assert.equal(certain('Um, uh, er.', 'Um, uh, er.', 2), false);
});
