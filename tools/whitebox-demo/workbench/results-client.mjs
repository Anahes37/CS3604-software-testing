import { sourceCoverage, canCompare, classifyLine, lineStatistics } from './coverage-view.mjs';

const $ = id => document.getElementById(id);
const node = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (className) element.className = className;
  return element;
};
const clean = value => String(value ?? '').replace(/\u001b\[[0-9;]*m/g, '');
const statuses = { passed: '通过', failed: '失败', interrupted: '已停止', skipped: '已跳过',
  'timed-out': '超时', 'runner-error': '运行错误', 'not-run': '未执行', running: '执行中' };

export function createResultsController({ workspace, repaint, navigate, refresh, ready }) {
  let request = 0;
  let attempted = null;
  const logical = path => path?.startsWith('tools/whitebox-demo/tests/') ? path : `${workspace().application?.root}/${path}`;
  const viewed = () => workspace().historyRun ?? workspace().run;
  const attemptKey = run => `${workspace().application.id}:${run.historical ? 'history' : 'current'}:${run.id}`;
  const selectedCase = () => workspace().coverage?.model.cases.find(item => item.id === workspace().resultCaseId);

  function snapshotLink(path, line = 1, text = `${path}:${line}`) {
    const button = node('button', text, 'snapshot-link');
    button.onclick = () => navigate(path, line);
    return button;
  }

  function location(loc) {
    if (!loc?.file) return null;
    const sources = workspace().coverage.model.sources;
    const file = loc.file.replaceAll('\\', '/');
    const path = Object.keys(sources).find(path => file === path || file.endsWith('/' + path));
    return path ? snapshotLink(path, loc.line ?? 1) : node('span', `${loc.file}:${loc.line ?? 1}`, 'unavailable-location');
  }

  function renderResults() {
    const target = workspace();
    const data = target.coverage;
    $('coverage-panel').hidden = !data;
    $('test-result').replaceChildren();
    $('result-case').replaceChildren();
    if (!data) return;
    $('results-status').textContent = `${data.historical ? '历史运行' : '本次运行'} ${data.model.run.id}。覆盖不代表断言通过；分组以运行时记录为准。${workspace().historyRun?.status === 'unfinished' ? ' 记录未完成，下方状态来自保存的清单，不代表当前仍在执行。' : ''}`;
    for (const item of data.model.cases) {
      const option = node('option', `${item.kind === 'baseline' ? '已有' : '新增'} · ${statuses[item.status] ?? item.status} · ${item.title}`);
      option.value = item.id;
      $('result-case').append(option);
    }
    $('result-case').value = target.resultCaseId;
    $('coverage-mode').value = target.coverageMode;
    const item = selectedCase();
    const compareOption = $('coverage-mode').querySelector('[value=compare]');
    compareOption.disabled = !canCompare(data.model, item);
    compareOption.title = compareOption.disabled ? '需选择有有效覆盖的新增用例，且已有测试组完整。' : '';
    const result = $('test-result');
    const requirements = data.model.requirements;
    if (requirements && data.model.sources[requirements]) {
      const link = snapshotLink(requirements, 1, '查看本次需求快照');
      link.title = requirements;
      result.append(link);
    } else {
      const unavailable = node('button', '需求快照不可用', 'snapshot-link');
      unavailable.disabled = true;
      result.append(unavailable, node('p', '此运行没有保存可用的需求快照，不会读取当前需求代替。', 'muted'));
    }
    if (!item) { result.append(node('p', '本次运行没有测试结果。')); return; }
    result.append(node('h3', item.title), node('strong', statuses[item.status] ?? item.status),
      node('p', `耗时 ${item.duration ?? '—'} ms · ${item.kind === 'baseline' ? '已有测试' : '新增测试'}`));
    if (item.testSource) result.append(snapshotLink(item.testSource.path, item.testSource.line, '查看本次测试快照'));
    if (item.error) result.append(node('pre', clean(item.error)));
    for (const error of item.errors ?? []) {
      result.append(node('pre', clean(error.message ?? error.stack ?? error)));
      const link = location(error.location);
      if (link) result.append(link);
    }
    const heading = node('h3', '断言与执行步骤');
    result.append(heading);
    if (!item.steps?.length) result.append(node('p', '没有可用的断言步骤记录。', 'muted'));
    const steps = (entries, parent) => {
      for (const step of entries) {
        const details = node('details');
        if (step.error) details.open = true;
        details.append(node('summary', `${step.title} (${step.duration ?? 0} ms)`));
        const link = location(step.location);
        if (link) details.append(link);
        if (step.error) details.append(node('pre', clean(step.error.message ?? step.error.stack)));
        steps(step.steps ?? [], details);
        parent.append(details);
      }
    };
    steps(item.steps ?? [], result);
    for (const image of item.images ?? []) {
      const figure = node('figure');
      const img = node('img');
      img.src = image.data;
      img.alt = image.name;
      figure.append(node('figcaption', image.name), img);
      result.append(figure);
    }
  }

  function decorate(path, content) {
    const target = workspace();
    const data = target.coverage;
    const rows = [...$('code-lines').children];
    for (const row of rows) {
      delete row.dataset.coverage;
      row.querySelectorAll('[data-coverage-cell]').forEach(cell => cell.remove());
    }
    $('source-version-label').textContent = target.sourceVersion === 'snapshot' && data?.model.sources[logical(path)] ? '只读 · 本次运行快照' : '只读 · 当前源码（读取时）';
    if (!data) {
      $('source-version-label').textContent = '只读 · 暂无覆盖数据';
      return;
    }
    const key = logical(path);
    const snapshot = data.model.sources[key];
    const item = selectedCase();
    const mode = target.coverageMode;
    const inScope = Boolean(data.model.selectedSources?.includes(key) || key === data.model.focus);
    const isSnapshot = target.sourceVersion === 'snapshot' && Boolean(snapshot);
    const matches = Boolean(snapshot && (isSnapshot || content === snapshot.content && data.sourceVersions[key] === 'same'));
    const group = mode === 'baseline' ? data.model.groups.baseline : mode === 'all' ? data.model.groups.all : null;
    const options = { mode, current: matches ? sourceCoverage(group ? group.data : item?.coverage, key) : null,
      baseline: matches ? sourceCoverage(data.model.groups.baseline?.data, key) : null,
      partial: group?.status === 'partial' };
    const comparable = mode !== 'compare' || canCompare(data.model, item);
    if (!comparable) { options.current = null; options.baseline = null; }
    $('source-version').value = target.sourceVersion;
    const currentReadable = !path?.startsWith('tools/') && (target.sourceFiles.includes(path) || /\/[^/]+\.spec\.[cm]?[jt]s$/.test(path ?? ''));
    $('source-version').querySelector('[value=current]').disabled = !currentReadable;
    $('source-version').querySelector('[value=snapshot]').disabled = !snapshot;
    $('refresh-source').disabled = !path || !currentReadable;
    const warnings = data.model.issues.map(issue => `${issue.label}：${issue.message}`);
    if (snapshot && data.sourceVersions[key] !== 'same') warnings.unshift('磁盘文件已变化或不可读取。运行快照保留当时内容；当前源码不匹配时停用覆盖叠加。');
    if (snapshot && !matches) warnings.unshift('当前显示内容与运行快照不一致，已停用覆盖叠加。请选择“本次运行快照”查看。');
    if (group?.status === 'partial') warnings.unshift('合并覆盖不完整：未命中不能确定为零覆盖。');
    if (mode === 'compare' && !comparable) warnings.unshift('已有测试组不完整，或所选用例不是已采集的新增测试，无法进行有效对比。');
    $('coverage-warning').textContent = warnings.join('\n');
    $('coverage-message').textContent = !path ? '选择一个源文件查看覆盖。' : !inScope ? '当前文件不在本次覆盖采集范围内。' :
      !matches ? '数据不足：源码版本无法对应。' : !options.current ? '数据不足：本视图没有该文件的有效覆盖数据。' :
        `展示${isSnapshot ? '运行快照' : '读取时源码'}的覆盖；${mode === 'compare' ? '命中列为已有／新增用例次数。' : '命中列为执行次数。'}`;
    $('coverage-note').textContent = !inScope ? '当前文件只读展示，不显示覆盖计数。' : path?.endsWith('.py') ? 'Python 仅提供行覆盖，不提供范围、分支或条件覆盖。' : 'JS/TS 的“范围未全命中”来自 V8 范围计数，不等同于完整条件或分支覆盖。';
    if (data.model.groups.baseline?.status !== 'complete') $('coverage-note').textContent += ' 已有测试组不完整，新增对比不可用。';
    if (inScope) {
      const stats = lineStatistics(options, rows.length);
      $('coverage-summary').textContent = `覆盖 ${stats.covered}/${stats.total} 行${mode === 'compare' ? ` · 新增 ${stats.added} 行` : ''} · 数据不足 ${stats.unknown} 行`;
    } else $('coverage-summary').textContent = '';
    const branches = new Map();
    for (const branch of options.current?.branches ?? []) {
      if (!branches.has(branch.line)) branches.set(branch.line, []);
      branches.get(branch.line).push(branch);
    }
    for (const row of rows) {
      const line = Number(row.dataset.line);
      const state = inScope ? classifyLine({ ...options, line }) : { status: 'neutral' };
      row.dataset.coverage = state.status;
      if (!inScope) continue;
      const hits = node('td', mode === 'compare' ? `${state.oldHits ?? '—'} / ${state.newHits ?? '—'}` : state.hits ?? '—', 'coverage-hits');
      hits.dataset.coverageCell = 'hits';
      hits.title = mode === 'compare' ? '已有测试命中次数 / 新增用例命中次数' : '执行次数';
      row.insertBefore(hits, row.querySelector('.code-text'));
      const ranges = branches.get(line) ?? [];
      const badge = node('td', ranges.some(range => range.hits === 0) ? options.partial ? '范围数据不完整' : '范围未全命中' : '', 'coverage-ranges');
      badge.dataset.coverageCell = 'ranges';
      badge.title = ranges.map(range => `${range.id}: ${range.hits}`).join('\n');
      row.append(badge);
    }
    $('next-uncovered').disabled = !rows.some(row => row.dataset.coverage === 'uncovered');
    $('next-added').disabled = !rows.some(row => row.dataset.coverage === 'new');
  }

  function clear() {
    request++;
    attempted = null;
    workspace().coverage = null;
    workspace().resultCaseId = null;
    workspace().coverageMode = 'case';
    workspace().sourceVersion = 'current';
    $('results-status').textContent = '运行完成后展示测试结果、断言步骤与失败截图。';
    $('retry-results').hidden = true;
    renderResults();
  }

  async function load() {
    const target = workspace();
    const run = viewed();
    if (!run.id || run.busy) return;
    attempted = attemptKey(run);
    const serial = ++request;
    $('results-status').textContent = '正在加载并校验本次覆盖和测试结果…';
    $('retry-results').hidden = true;
    try {
      const response = await fetch(run.historical ? `/api/history-results?app=${encodeURIComponent(target.application.id)}&run=${encodeURIComponent(run.runId)}` : `/api/results?app=${encodeURIComponent(target.application.id)}&id=${encodeURIComponent(run.id)}`);
      if (!response.ok) throw new Error(await response.text());
      const result = await response.json();
      if (workspace() !== target || serial !== request || viewed().id !== run.id || viewed().busy) return;
      if (result.jobId !== run.id || result.application !== target.application.id || result.model.run.id !== run.runId) throw new Error('结果不属于当前运行。');
      const previous = target.coverage?.jobId === run.id;
      target.coverage = result;
      if (run.historical) target.sourceVersion = 'snapshot';
      const selected = result.model.cases.find(item => item.id === target.resultCaseId) ?? result.model.cases.find(item => item.status === 'failed') ?? result.model.cases.find(item => item.kind === 'demo') ?? result.model.cases[0];
      target.resultCaseId = selected?.id ?? null;
      if (!previous) target.coverageMode = result.model.cases.length > 1 ? 'all' : 'case';
      if (target.coverageMode === 'compare' && !canCompare(result.model, selected)) target.coverageMode = 'case';
      renderResults();
      await ready(result);
    } catch (error) {
      if (workspace() !== target || serial !== request || viewed().id !== run.id) return;
      target.coverage = null;
      renderResults();
      repaint();
      $('results-status').textContent = `结果加载失败：${error.message}`;
      $('retry-results').hidden = false;
    }
  }

  function nextLine(status) {
    const rows = [...$('code-lines').querySelectorAll(`[data-coverage="${status}"]`)];
    const current = Number($('code-lines').querySelector('.located')?.dataset.line ?? 0);
    const row = rows.find(row => Number(row.dataset.line) > current) ?? rows[0];
    if (!row) return;
    $('line-number').value = row.dataset.line;
    $('jump-form').requestSubmit();
  }
  $('coverage-mode').onchange = event => { workspace().coverageMode = event.target.value; repaint(); };
  $('result-case').onchange = event => {
    workspace().resultCaseId = event.target.value;
    if (workspace().coverageMode === 'compare' && !canCompare(workspace().coverage.model, selectedCase())) workspace().coverageMode = 'case';
    renderResults();
    repaint();
  };
  $('source-version').onchange = async event => {
    if (event.target.value === 'snapshot') { workspace().sourceVersion = 'snapshot'; repaint(); }
    else await refresh();
    $('source-version').value = workspace().sourceVersion;
  };
  $('refresh-source').onclick = refresh;
  $('next-uncovered').onclick = () => nextLine('uncovered');
  $('next-added').onclick = () => nextLine('new');
  $('retry-results').onclick = load;
  $('reload-results').onclick = load;
  return { clear, decorate, load, select(id) {
    if (!workspace().coverage?.model.cases.some(item => item.id === id)) return;
    workspace().resultCaseId = id;
    if (workspace().coverageMode === 'compare' && !canCompare(workspace().coverage.model, selectedCase())) workspace().coverageMode = 'case';
    renderResults(); repaint();
  }, update() {
    const run = viewed();
    if (!run.id || run.busy || attempted === attemptKey(run)) return;
    void load();
  } };
}
