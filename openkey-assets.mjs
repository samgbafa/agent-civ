// reads: nothing
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import lock from './openkey.lock.json' with { type: 'json' };

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Only these verified bytes are exposed at the two existing SDK URLs. Nothing else in the installation directory is served.
export async function readOpenKey(dir) {
  try {
    if (sha256(await readFile(join(dir, 'LICENSE.md'))) !== lock.licenseSha256) throw Error();
    const assets = new Map();
    for (const { file, sha256: expected } of lock.builds) {
      const bytes = await readFile(join(dir, file));
      if (sha256(bytes) !== expected) throw Error();
      assets.set('/vendor/' + file, bytes);
    }
    return assets;
  } catch {
    throw Error('OpenKey assets are missing or do not match the lock. Run npm run setup:openkey and restart.');
  }
}
