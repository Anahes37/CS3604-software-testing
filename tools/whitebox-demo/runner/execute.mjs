import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createRequire } from 'node:module';
import { createPlan } from './plan.mjs';
import { buildApplication, buildCase } from './build.mjs';
import { launch, waitForReady, stopServer } from './process.mjs';
import { repoRoot, toolRoot } from '../lib/config.mjs';
import { createCoverageContext, flushCoverage, collectCaseCoverage, aggregateCoverage } from './coverage.mjs';
import { renderReport } from '../report/index.mjs';

const save = (plan) => writeFile(resolve(plan.root, 'manifest.json'), JSON.stringify(plan.manifest, null, 2) + '\n');
const relativeArtifact = (plan, path) => relative(plan.root, path).replaceAll('\\', '/');

function reportedTests(report) {
  const found = [];
  function visit(suites) {
    for (const suite of suites ?? []) {
      for (const spec of suite.specs ?? []) for (const test of spec.tests ?? []) found.push({ spec, test });
      visit(suite.suites);
    }
  }
  visit(report.suites);
  return found;
}

function cleanEnvironment() {
  const env = { ...process.env };
  // Do not inherit another application's database/coverage/debug settings.
  for (const key of ['DATABASE_URL', 'NODE_V8_COVERAGE', 'NODE_OPTIONS', 'PORT', 'HOST']) delete env[key];
  for (const key of Object.keys(env)) if (key.startsWith('WHITEBOX_')) delete env[key];
  return env;
}

export async function execute(config, { caseId } = {}) {
  if (caseId && !config.cases.some((item) => item.id === caseId)) throw new Error(`Unknown case: ${caseId}`);
  const plan = await createPlan(config);
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  // Trusted parent-process control for automated interruption acceptance tests.
  // This enters exactly the same controller as SIGINT/SIGTERM; no HTTP endpoint.
  const parentControl = (message) => { if (message?.type === 'whitebox-interrupt') interrupt(); };
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  if (process.connected) process.on('message', parentControl);
  plan.manifest.status = 'building';
  plan.manifest.startedAt = new Date().toISOString();
  if (caseId) for (const item of plan.manifest.cases) if (item.id !== caseId) item.status = 'not-selected';
  await save(plan);
  console.log(`Run: ${plan.relativeRoot}`);
  try {
    const build = await buildApplication(config, plan, controller.signal);
    const coverageContext = await createCoverageContext(config, plan, build);
    const collected = new Map();
    plan.manifest.status = 'running';
    await save(plan);
    const toolRequire = createRequire(resolve(toolRoot, 'package.json'));
    const playwrightCLI = toolRequire.resolve('@playwright/test/cli');
    plan.manifest.runtime = {
      playwright: toolRequire('@playwright/test/package.json').version,
      esbuild: toolRequire('esbuild/package.json').version,
      v8: process.versions.v8,
      v8ToIstanbul: toolRequire('v8-to-istanbul/package.json').version,
      platform: process.platform, arch: process.arch,
    };
    for (const item of plan.manifest.cases) {
      if (item.status === 'not-selected') continue;
      if (controller.signal.aborted) break;
      const directory = resolve(plan.root, 'cases', item.id);
      await mkdir(directory, { recursive: true });
      const rawCoverageDirectory = resolve(directory, 'coverage/raw');
      await mkdir(rawCoverageDirectory, { recursive: true });
      item.coverage = { status: 'collecting' };
      item.status = 'running';
      item.startedAt = new Date().toISOString();
      item.database = relativeArtifact(plan, resolve(directory, 'app.db'));
      await save(plan);
      let server;
      let testProcess;
      try {
        await buildCase(config, item, directory);
        server = launch(process.execPath, ['--enable-source-maps', build.server], {
          cwd: repoRoot, env: { ...cleanEnvironment(), DATABASE_URL: resolve(directory, 'app.db'), NODE_V8_COVERAGE: rawCoverageDirectory },
          // The runner owns shutdown so an interrupt can still flush backend coverage.
          logFile: resolve(directory, 'server.log'), ipc: true, timeoutMs: 0,
        });
        const ready = await waitForReady(server, { signal: controller.signal });
        item.backend = { pid: ready.pid, port: ready.port, baseURL: ready.baseURL };
        await save(plan);
        console.log(`Case ready: ${item.id}; backend=${ready.baseURL}; pid=${ready.pid}`);
        testProcess = launch(process.execPath, [playwrightCLI, 'test', '--config', resolve(toolRoot, 'playwright.config.mjs')], {
          cwd: toolRoot,
          env: {
            ...cleanEnvironment(), WHITEBOX_CASE_DIR: directory, WHITEBOX_BASE_URL: ready.baseURL,
            WHITEBOX_TEST_TITLE: item.title,
          },
          logFile: resolve(directory, 'playwright.log'), signal: controller.signal, timeoutMs: 90_000,
        });
        const processResult = await testProcess.completion;
        item.process = processResult;
        if (processResult.reason || processResult.error) {
          item.status = processResult.reason === 'interrupted' ? 'interrupted' : 'runner-error';
          item.error = { kind: processResult.reason ?? 'spawn-error', message: processResult.error ?? processResult.reason };
        } else {
          const report = JSON.parse(await readFile(resolve(directory, 'playwright.json'), 'utf8'));
          item.artifacts.testResult = relativeArtifact(plan, resolve(directory, 'playwright.json'));
          const tests = reportedTests(report);
          if (tests.length !== 1 || tests[0].spec.title !== item.title) throw new Error(`Expected exactly one matching test, got ${tests.length}`);
          const result = tests[0].test.results.at(-1);
          if (!result) throw new Error('Playwright produced no test result');
          const execution = JSON.parse(await readFile(resolve(directory, 'execution.json'), 'utf8'));
          item.artifacts.execution = relativeArtifact(plan, resolve(directory, 'execution.json'));
          item.assertionFailures = execution[0]?.assertionFailures ?? [];
          item.duration = result.duration ?? null;
          item.testStatus = result.status;
          item.status = result.status === 'passed' && processResult.code === 0 ? 'passed'
            : result.status === 'failed' ? 'failed'
            : result.status === 'interrupted' ? 'interrupted'
            : result.status === 'timedOut' ? 'timed-out' : 'runner-error';
          item.errors = result.errors ?? [];
          item.attachments = result.attachments ?? [];
          if (item.status === 'runner-error') item.error = { kind: 'test-execution-error', message: result.error?.message ?? 'Test did not reach a failing assertion.' };
          if (report.errors?.length) { item.status = 'runner-error'; item.reportErrors = report.errors; }
        }
      } catch (error) {
        item.status = controller.signal.aborted ? 'interrupted' : 'runner-error';
        item.error = { kind: error.kind ?? 'case-error', message: error.message };
      } finally {
        if (testProcess) {
          await testProcess.forceStop();
          const testStopped = await testProcess.completion;
          item.cleanup = { testProcessTreeStopped: !testStopped.cleanupError };
          if (testStopped.cleanupError) {
            item.cleanup.testProcessError = testStopped.cleanupError;
            item.status = 'runner-error'; item.error = { kind: 'cleanup-error', message: testStopped.cleanupError };
          }
        }
        if (server) {
          let acknowledgement;
          try { acknowledgement = await flushCoverage(server); }
          catch (error) { item.coverage = { status: 'error', error: error.message }; }
          const stopped = await stopServer(server);
          item.cleanup = { ...item.cleanup, backendStopped: !stopped.cleanupError, ...stopped };
          if (stopped.cleanupError) { item.status = 'runner-error'; item.error = { kind: 'cleanup-error', message: stopped.cleanupError }; }
          if (stopped.reason && item.status !== 'interrupted') {
            item.status = 'runner-error'; item.error = { kind: 'backend-exit', message: stopped.reason };
          }
          if (stopped.code !== 0 && item.status !== 'interrupted') {
            item.status = 'runner-error'; item.error ??= { kind: 'backend-exit', message: `Backend exited ${stopped.code}` };
          }
          if (acknowledgement) {
            try { collected.set(item.id, await collectCaseCoverage(coverageContext, plan, item, directory, acknowledgement)); }
            catch (error) { item.coverage = { status: 'error', error: error.message }; }
          }
        } else {
          item.coverage = { status: 'unavailable', error: 'Backend did not start.' };
        }
        item.finishedAt = new Date().toISOString();
        await writeFile(resolve(directory, 'test-result.json'), JSON.stringify(item, null, 2) + '\n');
        await save(plan);
      }
      console.log(`${item.id}: ${item.status}; coverage=${item.coverage.status}`);
    }
    if (controller.signal.aborted) {
      for (const item of plan.manifest.cases) if (item.status === 'not-run') item.status = 'interrupted';
    }
    await aggregateCoverage(coverageContext, plan, collected);
    plan.manifest.status = controller.signal.aborted ? 'interrupted'
      : plan.manifest.cases.some((item) => ['runner-error', 'timed-out'].includes(item.status) || item.coverage?.status === 'error') ? 'error'
      : plan.manifest.cases.some((item) => item.status === 'failed') ? 'completed-with-failures' : 'completed';
  } catch (error) {
    const phase = plan.manifest.status;
    plan.manifest.status = controller.signal.aborted ? 'interrupted' : 'error';
    plan.manifest.error = { kind: error.kind ?? (phase === 'building' ? 'build-error' : 'runner-error'), message: error.message };
  } finally {
    if (controller.signal.aborted) {
      for (const item of plan.manifest.cases) if (item.status === 'not-run') item.status = 'interrupted';
    }
    plan.manifest.finishedAt = new Date().toISOString();
    await save(plan);
    try {
      const report = await renderReport(plan.root);
      plan.manifest.report = { status: 'ready', html: 'report/index.html', issues: report.issues };
    } catch (error) {
      plan.manifest.report = { status: 'error', error: error.message };
      if (plan.manifest.status !== 'interrupted') plan.manifest.status = 'error';
    }
    await save(plan);
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
    process.off('message', parentControl);
  }
  console.log(`Result: ${plan.manifest.status}; ${plan.relativeRoot}/manifest.json`);
  if (plan.manifest.report?.html) console.log(`Unified report: ${resolve(plan.root, plan.manifest.report.html)}`);
  if (plan.manifest.coverage?.html) console.log(`Coverage HTML: ${resolve(plan.root, plan.manifest.coverage.html)}`);
  return plan;
}
