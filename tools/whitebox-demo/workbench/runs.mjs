import { randomUUID } from 'node:crypto';
import { selectedConfiguration } from '../lib/applications.mjs';
import { runApplication } from '../runner/application-run.mjs';
import { repositoryPath } from '../lib/config.mjs';
import { loadWorkbenchResults } from './results-model.mjs';

export class RunRequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/** One local execution queue; each accepted request owns an immutable selection. */
export function createRunManager() {
  let active = null;
  let closing = false;
  const latest = new Map();

  const summary = job => job ? {
    id: job.id, application: job.application, headed: job.headed, busy: job.busy, stopping: job.stopping,
    status: job.stopping && job.busy ? 'stopping' : job.manifest?.status ?? job.status,
    runId: job.manifest?.id ?? null,
    directory: job.manifest ? `.whitebox-demo/runs/${job.manifest.id}` : null,
    sources: job.sources, error: job.error ?? job.manifest?.error?.message ?? null,
    report: job.manifest?.report ?? null,
    cases: job.manifest?.cases.map(item => ({
      id: item.id, title: item.title, file: item.sourcePath?.replace(`applications/${job.application}/`, ''),
      kind: item.kind, status: item.status === 'not-run' && !job.busy ? 'not-executed' : item.status, duration: item.duration ?? null,
      error: item.error?.message ?? item.coverage?.error ?? item.errors?.[0]?.message ?? null,
      coverageStatus: item.coverage?.status ?? 'unavailable',
    })) ?? job.tests.map(test => ({ ...test, status: job.busy ? 'not-run' : 'not-executed' })),
  } : null;

  return {
    current(application) {
      return { run: summary(latest.get(application)), activeApplication: active?.application ?? null };
    },
    async results(application, id) {
      const job = latest.get(application);
      if (!job || job.id !== id) throw new RunRequestError(404, '本次评测不在当前服务中，请从“历史运行”选择记录。');
      if (job.busy) throw new RunRequestError(409, '评测或产物整理尚未结束，请稍后查看。');
      if (!job.manifest) throw new RunRequestError(409, job.error ?? '运行尚未生成可读取的产物。');
      try {
        const result = await loadWorkbenchResults(repositoryPath(`.whitebox-demo/runs/${job.manifest.id}`), application);
        if (result.model.run.id !== job.manifest.id) throw new Error('运行产物 ID 不一致。');
        return { ...result, jobId: job.id };
      } catch (error) { throw new RunRequestError(422, `结果校验失败：${error.message}`); }
    },
    async start(input) {
      if (closing) throw new RunRequestError(503, '工作台正在停止。');
      if (active) throw new RunRequestError(409, '已有评测正在执行或清理，请等待完成。');
      if (!input || typeof input.application !== 'string' || !Array.isArray(input.sources) || !input.sources.length ||
          !input.sources.every(source => typeof source === 'string') || !Array.isArray(input.tests) || !input.tests.length ||
          !input.tests.every(test => test && typeof test.id === 'string' && ['baseline', 'demo'].includes(test.kind))) {
        throw new RunRequestError(400, '请选择至少一个可采集源码文件和一个有效测试。');
      }
      if (input.headed !== undefined && typeof input.headed !== 'boolean') throw new RunRequestError(400, '有头评测参数必须为布尔值。');
      if (new Set(input.tests.map(test => test.id)).size !== input.tests.length) throw new RunRequestError(400, '同一测试不能重复执行或同时属于两个分组。');
      const job = { id: randomUUID(), application: input.application, sources: [...new Set(input.sources)], headed: input.headed === true,
        tests: input.tests.map(test => ({ id: test.id, kind: test.kind })),
        controller: new AbortController(), busy: true, stopping: false, status: 'queued' };
      let prepared;
      job.prepared = new Promise(resolve => { prepared = resolve; });
      active = job;
      let config;
      try {
        config = await selectedConfiguration(job.application, { sources: job.sources,
          tests: job.tests.filter(test => test.kind === 'baseline').map(test => test.id),
          newTests: job.tests.filter(test => test.kind === 'demo').map(test => test.id) });
        // The UI refuses ambiguous files; enforce this again for direct API callers.
        for (const item of config.cases) {
          if (config.catalog.tests.filter(test => test.id === item.id).length !== 1) throw new Error('测试标题重复，无法唯一执行。');
        }
        job.tests = config.cases.map(item => ({ id: item.id, title: item.title, file: item.sourcePath.replace(`applications/${job.application}/`, ''), kind: item.kind }));
        if (closing) throw new Error('工作台正在停止。');
      } catch (error) {
        active = null;
        prepared();
        throw new RunRequestError(400, error.message);
      }
      latest.set(job.application, job);
      job.done = runApplication(config, { signal: job.controller.signal, manageSignals: false, headed: job.headed,
        onUpdate: manifest => { job.manifest = manifest; },
      }).catch(error => { job.error = error.message; job.status = 'error'; if (job.manifest) job.manifest.status = 'error'; })
        .finally(() => { job.busy = false; if (active === job) active = null; });
      prepared();
      return summary(job);
    },
    stop(id) {
      if (!active || active.id !== id) throw new RunRequestError(409, '此评测已结束或不是当前运行。');
      active.stopping = true;
      active.controller.abort();
      return summary(active);
    },
    async close() {
      closing = true;
      if (active) {
        const job = active;
        job.stopping = true;
        job.controller.abort();
        await job.prepared;
        await job.done;
      }
    },
  };
}
