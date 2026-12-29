// reads: public/, loose-names.cjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const loose = (folder) => execFileSync(process.execPath, ['--expose-internals', join(import.meta.dirname, 'loose-names.cjs'), folder], { encoding: 'utf8' }).split('\n').filter(Boolean);

test('every name that the page uses is defined or imported, and every import exists', () => {
  assert.deepEqual(loose(join(import.meta.dirname, 'public')), []);
});

test('it finds a call that was left behind, wherever it stands, and takes nothing else for one', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'civ-names-'));
  t.after(() => rmSync(folder, { recursive: true }));
  writeFileSync(join(folder, 'town.js'), 'export const rows = 1;\nexport function towns() {}\nexport { rows as lines };\n');
  writeFileSync(join(folder, 'panel.js'), `import { rows, gone, lines as l } from "./town.js";
import { x } from "./nowhere.js";
const later = () => decisionRows(rows);
function a({ one, two: [three] = [], ...rest }) { var kept = 1; { const inner = one; } return inner + three + rest + kept + l; }
const o = { free: 1, rows, [missing]: 2, get it() { return this.free; } };
outer: for (const i of []) { try { break outer; } catch (error) { console.log(error, i, o?.free, typeof perhaps); } }
class B { static #p = 1; m() { return B.#p + new.target + arguments.length; } }
export default \`\${absent}\`;
`);
  assert.deepEqual(loose(folder).map((line) => line.replace(/, which.*/, '')).sort(), [
    'panel.js:1 imports gone', 'panel.js:2 imports ./nowhere.js', 'panel.js:3 uses decisionRows', 'panel.js:4 uses inner', 'panel.js:5 uses missing', 'panel.js:8 uses absent',
  ]);
});
