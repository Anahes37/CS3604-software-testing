import { readFile, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { buildReportModel } from '../report/model.mjs';
import { appDefinition } from '../lib/applications.mjs';
import { toolRoot } from '../lib/config.mjs';

/** Reuse offline-report validation; never rebuild or modify recorded artifacts. */
export async function loadWorkbenchResults(root, application) {
  const app = appDefinition(application);
  const model = await buildReportModel(root);
  const prefix = `applications/${application}/`;
  const legacyPrefix = 'tools/whitebox-demo/tests/';
  if (!model.focus.startsWith(prefix) || Object.keys(model.sources).some(path => !path.startsWith(prefix) && !path.startsWith(legacyPrefix))) {
    throw new Error('运行快照不属于当前应用。');
  }
  const sourceVersions = {};
  await Promise.all(Object.entries(model.sources).map(async ([path, snapshot]) => {
    try {
      const legacy = path.startsWith(legacyPrefix);
      const directory = legacy ? resolve(toolRoot, 'tests') : app.root;
      const canonicalRoot = await realpath(directory);
      const full = await realpath(resolve(directory, path.slice(legacy ? legacyPrefix.length : prefix.length)));
      const local = relative(canonicalRoot, full);
      if (isAbsolute(local) || local === '..' || local.startsWith(`..${sep}`)) throw new Error('路径不属于当前应用');
      const content = await readFile(full, 'utf8');
      sourceVersions[path] = createHash('sha256').update(content).digest('hex') === snapshot.hash ? 'same' : 'changed';
    } catch { sourceVersions[path] = 'unavailable'; }
  }));
  return { application, model, sourceVersions };
}
