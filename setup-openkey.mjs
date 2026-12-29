// reads: public/vendor/OpenKey.LICENSE
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sha256 } from './openkey-assets.mjs';
import lock from './openkey.lock.json' with { type: 'json' };

async function official(name, version, integrity) {
  const response = await fetch(`https://registry.npmjs.org/@openkey/${name}/-/${name}-${version}.tgz`, {
    redirect: 'error', signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw Error(`Official @openkey/${name}@${version} returned ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const actual = 'sha512-' + createHash('sha512').update(bytes).digest('base64');
  if (actual !== integrity) throw Error(`Integrity mismatch for @openkey/${name}@${version}`);
  return bytes;
}
const extract = (tar, file) => execFileSync('tar', ['-xzOf', '-', 'package/' + file], { input: tar, maxBuffer: 8 << 20 });

const dir = join(import.meta.dirname, '.openkey');
const license = await readFile(join(import.meta.dirname, 'public/vendor/OpenKey.LICENSE'));
if (sha256(license) !== lock.licenseSha256) throw Error('OpenKey license does not match the lock');
const files = await Promise.all(lock.builds.map(async ({ file, sdk, core, sdkIntegrity, coreIntegrity, sha256: expected }) => {
  const [packageTar, coreTar] = await Promise.all([official('sdk', sdk, sdkIntegrity), official('core', core, coreIntegrity)]);
  if (JSON.parse(extract(packageTar, 'package.json')).version !== sdk || JSON.parse(extract(coreTar, 'package.json')).version !== core)
    throw Error('OpenKey package versions do not match the lock');
  const bytes = extract(packageTar, 'dist/index.mjs'); // Official browser build; already bundles its matching Core.
  if (sha256(bytes) !== expected) throw Error(`Official browser build for ${file} does not match the lock`);
  return [file, bytes];
}));
await mkdir(dir, { recursive: true, mode: 0o700 });
for (const [file, bytes] of [...files, ['LICENSE.md', license]]) {
  const target = join(dir, file), temp = target + `.${process.pid}.tmp`;
  try { await writeFile(temp, bytes, { flag: 'wx', mode: 0o600 }); await rename(temp, target); }
  finally { await rm(temp, { force: true }); }
}
console.log('Installed both verified OpenKey browser builds locally.');
