import { readdir, readFile, realpath } from 'node:fs/promises';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { repositoryPath, repoRoot } from '../lib/config.mjs';
import { applications } from '../lib/applications.mjs';
import { loadWorkbenchResults } from './results-model.mjs';
import { renderReport } from '../report/index.mjs';
import { RunRequestError } from './runs.mjs';

const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value);
const pending = new Set(['planned', 'building', 'running']);

async function confined(root, path) {
  const [base, full] = await Promise.all([realpath(root), realpath(path)]);
  const local = relative(base, full);
  if (isAbsolute(local) || local === '..' || local.startsWith(`..${sep}`)) throw new Error('产物路径超出运行目录。');
  return full;
}

export function createHistoryStore({ runsRoot = repositoryPath('.whitebox-demo/runs'),
  exportsRoot = repositoryPath('.whitebox-demo/exports'), isActive = () => false } = {}) {
  async function record(application, id) {
    if (!Object.hasOwn(applications, application) || !validId(id)) throw new RunRequestError(400, '无效的应用或运行 ID。');
    try {
      const root = await confined(runsRoot, resolve(runsRoot, id));
      const file = await confined(root, resolve(root, 'manifest.json'));
      const manifest = JSON.parse(await readFile(file, 'utf8'));
      const project = manifest.configuration?.project;
      if (manifest.id !== id || manifest.schemaVersion !== 1 || !Array.isArray(manifest.cases) || !Array.isArray(manifest.sources)) throw new Error('运行清单格式或 ID 不一致。');
      if (project?.application !== `applications/${application}`) throw new RunRequestError(404, '此运行不属于当前应用。');
      return { root, manifest, project };
    } catch (error) {
      if (error instanceof RunRequestError) throw error;
      throw new RunRequestError(error.code === 'ENOENT' ? 404 : 422, `历史记录不可读取：${error.message}`);
    }
  }

  async function summary(application, id) {
    const { root, manifest, project } = await record(application, id);
    const busy = isActive(application, id);
    let hasReport = false;
    try { await confined(root, resolve(root, 'report/index.html')); hasReport = true; } catch {}
    return { id, runId: id, application, historical: true, busy,
      status: !busy && pending.has(manifest.status) ? 'unfinished' : manifest.status,
      recordedStatus: manifest.status, createdAt: manifest.createdAt, finishedAt: manifest.finishedAt ?? null,
      directory: `.whitebox-demo/runs/${id}`, sources: (project.selectedSources ?? [project.source]).map(path => path.replace(`applications/${application}/`, '')),
      error: manifest.error?.message ?? null, hasReport,
      cases: manifest.cases.map(item => ({ id: item.id, title: item.title, kind: item.kind,
        status: item.status, duration: item.duration ?? null })) };
  }

  async function readyRecord(application, id) {
    const value = await record(application, id);
    if (isActive(application, id)) throw new RunRequestError(409, '该运行仍在执行或整理产物，请等待结束。');
    return value;
  }

  return {
    async list(application) {
      if (!Object.hasOwn(applications, application)) throw new RunRequestError(400, '请选择有效的应用。');
      let entries;
      try { entries = await readdir(runsRoot, { withFileTypes: true }); }
      catch (error) { if (error.code === 'ENOENT') return { runs: [], issues: [] }; throw error; }
      const issues = [], runs = [];
      await Promise.all(entries.filter(entry => entry.isDirectory() && validId(entry.name)).map(async entry => {
        try { runs.push(await summary(application, entry.name)); }
        catch (error) { if (!(error instanceof RunRequestError && error.status === 404)) issues.push({ id: entry.name, message: error.message }); }
      }));
      runs.sort((a, b) => String(b.createdAt ?? b.id).localeCompare(String(a.createdAt ?? a.id)));
      return { runs, issues };
    },
    async results(application, id) {
      const { root } = await readyRecord(application, id);
      try {
        const result = await loadWorkbenchResults(root, application);
        if (result.model.run.id !== id) throw new Error('运行 ID 不一致。');
        return { ...result, jobId: id, historical: true, summary: await summary(application, id) };
      } catch (error) {
        if (error instanceof RunRequestError) throw error;
        throw new RunRequestError(422, `历史结果校验失败：${error.message}`);
      }
    },
    async report(application, id, exported) {
      const { root } = await readyRecord(application, id);
      if (exported && !/^[a-f0-9-]{36}$/.test(exported)) throw new RunRequestError(400, '无效的导出 ID。');
      const base = exported ? resolve(exportsRoot, id) : root;
      const path = exported ? resolve(base, exported, 'index.html') : resolve(root, 'report/index.html');
      try {
        const safe = await confined(exported ? exportsRoot : root, path);
        return await readFile(safe, 'utf8');
      } catch (error) { throw new RunRequestError(404, `报告不存在或不可读取，可生成独立报告：${error.message}`); }
    },
    async exportReport(application, id) {
      const { root } = await readyRecord(application, id);
      try {
        await loadWorkbenchResults(root, application);
        const exported = randomUUID();
        const outputDirectory = resolve(exportsRoot, id, exported);
        const report = await renderReport(root, { outputDirectory, exclusive: true });
        return { runId: id, exported, path: relative(repoRoot, report.path).split(sep).join('/'), issues: report.issues,
          url: `/api/report?app=${encodeURIComponent(application)}&run=${encodeURIComponent(id)}&export=${exported}` };
      } catch (error) { throw new RunRequestError(422, `报告生成失败：${error.message}`); }
    },
  };
}
