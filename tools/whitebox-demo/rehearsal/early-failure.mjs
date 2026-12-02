import { loadConfiguration } from '../lib/config.mjs';
import { execute } from '../runner/execute.mjs';

// Separate diagnostic configuration; the normal eight-case configuration is unchanged.
const config = await loadConfiguration();
config.cases = [{ id: 'rehearsal-early-failure', kind: 'demo', file: 'rehearsal-early-failure.spec.ts',
  title: 'Rehearsal: fail before main assertion' }];
const plan = await execute(config);
process.exitCode = plan.manifest.status === 'completed-with-failures' ? 1 : 2;
