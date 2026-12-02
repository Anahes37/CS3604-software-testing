import { readFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { walk } from './applications.mjs';
export async function discoverCustomTests(app) {
  const tests = [];
  for (const path of await walk(resolve(app.root, app.custom.testDirectory))) {
    if (!/\.spec\.[cm]?[jt]s$/.test(path)) continue;
    const content = await readFile(path, 'utf8');
    for (const match of content.matchAll(/\btest(?:\.(?:only|skip|fixme))?\s*\(\s*(['"])((?:\\.|(?!\1)[^\\])*)\1\s*,/g)) {
      const title = match[2].replace(/\\(['"\\])/g, '$1');
      const file = relative(app.root, path).replaceAll('\\','/');
      tests.push({ id: createHash('sha256').update(file+'\0'+title).digest('hex').slice(0,12), file, title });
    }
  }
  return tests;
}
