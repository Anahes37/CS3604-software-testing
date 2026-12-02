import { createWorkspace, selectApplication } from './state.mjs';
import { createResultsController } from './results-client.mjs';
import { createHistoryController } from './history-client.mjs';
import { highlightLines } from './highlight.mjs';

const $ = id => document.getElementById(id);
const adapters = { typescript: 'TypeScript 后端', node: 'Node.js 后端', python: 'Python 后端' };
let catalog = [];
let workspace = createWorkspace();
let fileRequest = 0;
let importRequest = 0;
let pollTimer;
let pollRequest = 0;
let submitting = false;
let otherActive = null;
const statusLabels = { idle: '未运行', queued: '排队中', planned: '排队中', building: '准备中', running: '执行中',
  stopping: '正在停止并清理', completed: '全部通过', 'completed-with-failures': '存在未通过用例', error: '运行错误',
  'not-run': '排队中', 'not-executed': '未执行', passed: '通过', failed: '失败', 'timed-out': '超时', 'runner-error': '运行错误',
  interrupted: '已停止', skipped: '已跳过', unfinished: '记录未完成' };
const locked = () => submitting || Boolean(workspace.run.busy);
const results = createResultsController({
  workspace: () => workspace,
  repaint: () => renderEditor({ preservePosition: true }),
  navigate: (path, line) => openFile(path, { snapshot: true, line }),
  refresh: () => openFile(workspace.activeFile, { force: true }),
  ready: async result => {
    if (workspace.historyRun) renderTree();
    renderTests();
    if (!workspace.activeFile) await openFile(result.model.focus);
    else renderEditor();
  },
});
const history = createHistoryController({ workspace: () => workspace, locked,
  view: run => {
    fileRequest++;
    workspace.historyRun = run;
    workspace.openFiles = []; workspace.activeFile = null;
    results.clear(); renderTree(); renderTests(); renderEditor(); results.update();
  },
  back: () => {
    fileRequest++;
    workspace.historyRun = null;
    workspace.openFiles = []; workspace.activeFile = null;
    results.clear(); renderTree(); renderTests(); renderEditor(); results.update();
  },
});

function logicalFile(path) {
  return path?.startsWith('tools/whitebox-demo/tests/') ? path : `${workspace.application?.root}/${path}`;
}

function renderRun() {
  const run = workspace.run;
  const display = workspace.historyRun ?? run;
  const busy = locked();
  $('run-status').textContent = submitting ? '正在提交' : `${run.headed ? '有头 · ' : ''}${statusLabels[run.status] ?? run.status}${run.busy && ['completed', 'completed-with-failures', 'error', 'interrupted'].includes(run.status) ? ' · 整理产物中' : ''}`;
  if (workspace.historyRun && !busy) $('run-status').textContent = '历史浏览';
  $('switch-application').disabled = busy;
  $('open-import').disabled = busy;
  $('remove-selected').disabled = busy || !workspace.selectedTestIds.length;
  $('select-all-tests').disabled = busy || !workspace.tests.length;
  $('run-selected').disabled = busy || Boolean(otherActive) || !workspace.selectedTestIds.length || !workspace.selectedSources.length;
  $('stop-run').disabled = !run.busy || run.stopping || submitting;
  $('coverage-selection').textContent = workspace.historyRun ? '历史快照目录 · 采集范围以运行记录为准' : `勾选采集覆盖 · 已选 ${workspace.selectedSources.length} 个文件`;
  for (const checkbox of $('source-tree').querySelectorAll('input')) {
    checkbox.checked = workspace.selectedSources.includes(checkbox.value);
    checkbox.disabled = busy;
  }
  for (const input of $('test-list').querySelectorAll('input, select, [data-remove]')) input.disabled = busy;
  for (const button of $('test-list').querySelectorAll('[data-run]')) button.disabled = busy || Boolean(otherActive) || !workspace.selectedSources.length;
  $('run-panel').hidden = !display.id && !otherActive;
  $('run-progress').textContent = display.id ? `${statusLabels[display.status] ?? display.status} · ${(display.cases ?? []).filter(item => !['not-run', 'not-executed', 'running'].includes(item.status)).length}/${display.cases?.length ?? 0} 项已处理${display.busy ? '（运行或清理中）' : ''}` : `${otherActive} 正在评测，请等待完成。`;
  $('run-directory').textContent = display.directory ? `产物：${display.directory}` : '';
  $('run-error').textContent = String(display.error ?? (display.cases ?? []).filter(item => item.error).map(item => `${item.title}：${item.error}`).join('\n')).replace(/\u001b\[[0-9;]*m/g, '');
  history.render();
}

async function postJson(url, body) {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

async function pollRun(target) {
  clearTimeout(pollTimer);
  const request = ++pollRequest;
  if (workspace !== target || !target.application) return;
  try {
    const data = await getJson(`/api/run?app=${encodeURIComponent(target.application.id)}`);
    if (workspace !== target || request !== pollRequest) return;
    const nextOther = data.activeApplication && data.activeApplication !== target.application.id ? data.activeApplication : null;
    const changed = JSON.stringify(data.run) !== JSON.stringify(target.run) || nextOther !== otherActive;
    otherActive = nextOther;
    const run = data.run;
    if (run) {
      const wasBusy = target.run.busy;
      if (target.run.id !== run.id && (!target.historyRun || run.busy)) {
        fileRequest++;
        if (target.historyRun) { target.openFiles = []; target.activeFile = null; }
        target.historyRun = null;
        results.clear(); renderTree(); renderEditor();
      }
      if (run.busy && target.run.id !== run.id) {
        target.tests = run.cases.map(item => ({ id: item.id, title: item.title, file: item.file, kind: item.kind }));
        target.selectedTestIds = target.tests.map(test => test.id);
        target.selectedSources = run.sources;
      }
      target.run = run;
      if (wasBusy && !run.busy) $('test-message').textContent = `本批次评测已结束：${statusLabels[run.status] ?? run.status}。可查看结果或继续评测。`;
    }
    $('run-connection').textContent = '';
    if (changed && run) renderTests(); else renderRun();
    results.update();
  } catch (error) {
    if (workspace !== target || request !== pollRequest) return;
    $('run-connection').textContent = `状态连接中断，正在重试：${error.message}。服务中的评测不会因关闭页面停止。`;
    $('run-panel').hidden = false;
  }
  if (workspace === target && request === pollRequest) pollTimer = setTimeout(() => pollRun(target), 750);
}

async function startRun(ids, headed = false) {
  const target = workspace;
  if (locked() || !ids.length || !target.selectedSources.length) return;
  submitting = true;
  renderTests();
  $('test-message').textContent = '正在创建独立评测…';
  try {
    const run = await postJson('/api/runs', { headed, application: target.application.id, sources: target.selectedSources,
      tests: target.tests.filter(test => ids.includes(test.id)).map(test => ({ id: test.id, kind: test.kind })) });
    if (workspace !== target) return;
    target.run = run;
    fileRequest++;
    if (target.historyRun) { target.openFiles = []; target.activeFile = null; }
    target.historyRun = null;
    results.clear();
    renderTree();
    renderEditor();
    $('test-message').textContent = '评测已开始；运行期间仍可阅读源码。';
  } catch (error) {
    if (workspace === target) $('test-message').textContent = `提交失败：${error.message}`;
  } finally {
    submitting = false;
    if (workspace === target) { renderTests(); pollRun(target); }
  }
}

function renderTests() {
  $('test-count').textContent = `${workspace.tests.length} 个用例`;
  $('selected-test-count').textContent = `已选 ${workspace.selectedTestIds.length} 个`;
  $('remove-selected').disabled = !workspace.selectedTestIds.length;
  $('select-all-tests').disabled = !workspace.tests.length;
  $('select-all-tests').checked = Boolean(workspace.tests.length) && workspace.selectedTestIds.length === workspace.tests.length;
  $('select-all-tests').indeterminate = workspace.selectedTestIds.length > 0 && workspace.selectedTestIds.length < workspace.tests.length;
  $('tests-empty').hidden = Boolean(workspace.tests.length);
  $('test-list').replaceChildren(...workspace.tests.map(test => {
    const item = document.createElement('li');
    item.dataset.test = test.id;
    const label = document.createElement('label');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = workspace.selectedTestIds.includes(test.id);
    check.onchange = () => {
      workspace.selectedTestIds = check.checked ? [...workspace.selectedTestIds, test.id] : workspace.selectedTestIds.filter(id => id !== test.id);
      renderTests();
    };
    const title = document.createElement('span');
    title.textContent = test.title;
    label.append(check, title);
    const path = document.createElement('p');
    path.className = 'test-path';
    path.textContent = test.file;
    const actions = document.createElement('div');
    actions.className = 'test-row-actions';
    const kind = document.createElement('select');
    kind.setAttribute('aria-label', `测试分组：${test.title}`);
    for (const [value, text] of [['baseline', '已有测试'], ['demo', '新增测试']]) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      kind.append(option);
    }
    kind.value = test.kind;
    kind.onchange = () => { test.kind = kind.value; };
    const view = document.createElement('button');
    view.textContent = '查看源码';
    view.onclick = () => openFile(test.file);
    const remove = document.createElement('button');
    remove.dataset.remove = test.id;
    remove.textContent = '移除';
    remove.onclick = () => removeTests([test.id]);
    const execute = document.createElement('button');
    execute.textContent = '评测';
    execute.dataset.run = test.id;
    execute.onclick = () => startRun([test.id]);
    const result = workspace.run.cases?.find(item => item.id === test.id);
    const badge = document.createElement('p');
    badge.className = 'test-status';
    badge.dataset.status = result?.status ?? 'idle';
    badge.textContent = result ? `${statusLabels[result.status] ?? result.status}${result.duration != null ? ` · ${result.duration} ms` : ''}` : '未评测';
    if (result?.error) { badge.title = result.error; }
    const headed = document.createElement('button');
    headed.textContent = '有头评测';
    headed.dataset.run = test.id;
    headed.onclick = () => startRun([test.id], true);
    actions.append(kind, view, execute, headed, remove);
    if (workspace.coverage?.model.cases.some(item => item.id === test.id)) {
      const detail = document.createElement('button');
      detail.textContent = '查看结果';
      detail.onclick = () => results.select(test.id);
      actions.append(detail);
    }
    item.append(label, path, actions);
    item.append(badge);
    return item;
  }));
  renderRun();
}

function removeTests(ids) {
  workspace.tests = workspace.tests.filter(test => !ids.includes(test.id));
  workspace.selectedTestIds = workspace.selectedTestIds.filter(id => !ids.includes(id));
  $('test-message').textContent = `已从列表移除 ${ids.length} 个用例，原文件保留。`;
  renderTests();
}

async function loadTests() {
  const target = workspace;
  const request = ++importRequest;
  $('import-files').replaceChildren();
  $('confirm-import').disabled = true;
  $('retry-tests').hidden = true;
  $('import-status').textContent = '正在加载测试目录…';
  try {
    const data = await getJson(`/api/tests?app=${encodeURIComponent(target.application.id)}`);
    if (workspace !== target || request !== importRequest || !$('import-dialog').open) return;
    target.testCatalog = data.files;
    for (const file of data.files) {
      const label = document.createElement('label');
      label.className = 'import-file';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = file.path;
      checkbox.disabled = Boolean(file.error);
      checkbox.onchange = () => { $('confirm-import').disabled = !$('import-files').querySelector('input:checked'); };
      const text = document.createElement('span');
      const path = document.createElement('strong');
      path.textContent = file.path;
      const detail = document.createElement('span');
      detail.textContent = file.error ?? `${file.tests.length} 个用例 · ${file.tests.map(test => test.title).join('；')}`;
      if (file.error) label.classList.add('invalid-file');
      text.append(path, detail);
      label.append(checkbox, text);
      $('import-files').append(label);
    }
    const invalid = data.files.filter(file => file.error).length;
    $('import-status').textContent = data.files.length ? `${data.files.length} 个测试文件${invalid ? `，其中 ${invalid} 个无法导入（见下方原因）` : ''}` : '当前应用的 test/ 目录没有 .spec.ts / .spec.js 等测试文件。';
  } catch (error) {
    if (workspace !== target || request !== importRequest || !$('import-dialog').open) return;
    $('import-status').textContent = `测试目录加载失败：${error.message}`;
    $('retry-tests').hidden = false;
  }
}

function importSelectedTests() {
  const files = [...$('import-files').querySelectorAll('input:checked')].map(input => input.value);
  const candidates = workspace.testCatalog.filter(file => files.includes(file.path) && !file.error).flatMap(file => file.tests);
  let added = 0;
  for (const test of candidates) {
    if (workspace.tests.some(existing => existing.id === test.id)) continue;
    workspace.tests.push({ ...test, kind: $('import-kind').value });
    added++;
  }
  $('test-message').textContent = `已导入 ${added} 个用例${candidates.length > added ? `，跳过 ${candidates.length - added} 个重复用例（保留原分组和勾选）` : ''}。`;
  renderTests();
  $('import-dialog').close();
}

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

function renderTree() {
  const root = new Map();
  const historical = workspace.historyRun && workspace.coverage;
  const files = historical ? Object.keys(workspace.coverage.model.sources)
    .filter(path => path.startsWith(workspace.application.root + '/backend/') || path.startsWith(workspace.application.root + '/frontend/'))
    .map(path => path.slice(workspace.application.root.length + 1)) : workspace.sourceFiles;
  $('source-count').textContent = `${files.length} 个文件`;
  for (const path of files) {
    let directory = root;
    const parts = path.split('/');
    parts.forEach((name, index) => {
      if (!directory.has(name)) directory.set(name, index === parts.length - 1 ? path : new Map());
      directory = directory.get(name);
    });
  }
  function nodes(directory, depth = 0, prefix = '') {
    const list = document.createElement('ul');
    const entries = [...directory].sort(([a, av], [b, bv]) =>
      Number(bv instanceof Map) - Number(av instanceof Map) || a.localeCompare(b));
    for (const [name, value] of entries) {
      const item = document.createElement('li');
      if (value instanceof Map) {
        const details = document.createElement('details');
        details.dataset.directory = prefix + name;
        details.open = depth === 0;
        const summary = document.createElement('summary');
        summary.textContent = name;
        details.append(summary, nodes(value, depth + 1, prefix + name + '/'));
        item.append(details);
      } else {
        const button = document.createElement('button');
        button.textContent = name;
        button.title = value;
        button.dataset.source = value;
        button.onclick = () => openFile(value);
        const row = document.createElement('div');
        row.className = 'source-file-row';
        if (!workspace.historyRun && workspace.coverableSources.includes(value)) {
          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.value = value;
          checkbox.setAttribute('aria-label', `采集覆盖：${value}`);
          checkbox.onchange = () => {
            workspace.selectedSources = checkbox.checked ? [...workspace.selectedSources, value] : workspace.selectedSources.filter(path => path !== value);
            renderRun();
          };
          row.append(checkbox);
        }
        row.append(button);
        item.append(row);
      }
      list.append(item);
    }
    return list;
  }
  $('source-tree').replaceChildren(nodes(root));
  renderRun();
}

async function loadSources() {
  const target = workspace;
  if (!target.application) return;
  $('source-status').textContent = '正在加载源码目录…';
  $('retry-sources').hidden = true;
  try {
    const data = await getJson(`/api/sources?app=${encodeURIComponent(target.application.id)}`);
    if (workspace !== target) return;
    target.sourceFiles = data.sources;
    target.coverableSources = data.coverableSources;
    renderTree();
    $('source-status').textContent = data.sources.length ? '' : '当前应用没有可浏览的源文件。';
  } catch (error) {
    if (workspace !== target) return;
    $('source-status').textContent = `源码目录加载失败：${error.message}`;
    $('retry-sources').hidden = false;
  }
}

function closeFile(path) {
  fileRequest++;
  const index = workspace.openFiles.indexOf(path);
  if (index < 0) return;
  workspace.openFiles.splice(index, 1);
  if (workspace.activeFile === path) {
    workspace.activeFile = null;
    const next = workspace.openFiles[Math.min(index, workspace.openFiles.length - 1)];
    if (next) { void openFile(next); return; }
  }
  renderEditor({ preservePosition: true });
}

function renderEditor({ preservePosition = false } = {}) {
  const top = $('code-scroll').scrollTop, left = $('code-scroll').scrollLeft;
  const located = preservePosition ? $('code-lines').querySelector('.located')?.dataset.line : null;
  const path = workspace.activeFile;
  const snapshot = workspace.coverage?.model.sources[logicalFile(path)];
  const content = workspace.sourceVersion === 'snapshot' && snapshot ? snapshot.content : path ? workspace.fileContents[path] : undefined;
  const loaded = typeof content === 'string';
  $('active-file').textContent = path ?? '未打开文件';
  $('active-file').title = path ?? '';
  $('editor-empty').hidden = loaded;
  $('code-scroll').hidden = !loaded;
  $('line-number').disabled = !loaded;
  $('jump-line').disabled = !loaded;
  $('line-number').value = '';
  $('editor-status').textContent = '';
  $('code-lines').replaceChildren();
  $('file-tabs').replaceChildren(...workspace.openFiles.map(file => {
    const wrapper = document.createElement('div');
    wrapper.className = 'file-tab';
    const tab = document.createElement('button');
    tab.textContent = file.split('/').at(-1);
    tab.title = file;
    tab.dataset.file = file;
    tab.setAttribute('aria-current', String(file === path));
    tab.onclick = () => openFile(file);
    tab.onauxclick = event => { if (event.button === 1) { event.preventDefault(); closeFile(file); } };
    const close = document.createElement('button');
    close.className = 'close-tab';
    close.textContent = '×';
    close.setAttribute('aria-label', `关闭 ${file}`);
    close.title = `关闭 ${file}`;
    close.onclick = () => closeFile(file);
    wrapper.append(tab, close);
    return wrapper;
  }));
  for (const button of $('source-tree').querySelectorAll('[data-source]')) {
    if (button.dataset.source === path) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }
  if (!loaded) {
    $('file-info').textContent = '';
    results.decorate(path, content);
    return;
  }
  const lines = content.split(/\r?\n/);
  const highlighted = highlightLines(content, path);
  const fragment = document.createDocumentFragment();
  lines.forEach((text, index) => {
    const row = document.createElement('tr');
    row.dataset.line = index + 1;
    const number = document.createElement('td');
    number.className = 'line-number';
    number.textContent = index + 1;
    const code = document.createElement('td');
    code.className = 'code-text';
    for (const token of highlighted[index]) {
      if (!token.type) code.append(document.createTextNode(token.text));
      else {
        const span = document.createElement('span');
        span.className = `syntax-${token.type}`;
        span.textContent = token.text;
        code.append(span);
      }
    }
    if (!text) code.textContent = ' ';
    row.append(number, code);
    fragment.append(row);
  });
  $('code-lines').append(fragment);
  $('line-number').max = lines.length;
  $('file-info').textContent = `${lines.length} 行 · UTF-8`;
  $('code-scroll').scrollTop = 0;
  $('code-scroll').scrollLeft = 0;
  results.decorate(path, content);
  if (preservePosition) {
    if (located) locateLine(Number(located), { scroll: false });
    $('code-scroll').scrollTop = top; $('code-scroll').scrollLeft = left;
  }
}

async function openFile(path, { force = false, snapshot = false, line } = {}) {
  const target = workspace;
  if (!path || !target.application) return false;
  if (path.startsWith(target.application.root + '/')) path = path.slice(target.application.root.length + 1);
  const request = ++fileRequest;
  const isTest = path.startsWith((target.application.testDirectory ?? 'test') + '/');
  const saved = target.coverage?.model.sources[logicalFile(path)];
  const version = force ? 'current' : saved && (snapshot || target.sourceVersion === 'snapshot') ? 'snapshot' : 'current';
  if (!saved && !target.sourceFiles.includes(path) && !(isTest && (target.tests.some(test => test.file === path) || target.openFiles.includes(path)))) return false;
  $('editor-status').textContent = `正在加载 ${path}…`;
  try {
    if (version !== 'snapshot' && (force || !Object.hasOwn(target.fileContents, path))) {
      const data = await getJson(`/api/${isTest ? 'test-source' : 'source'}?app=${encodeURIComponent(target.application.id)}&path=${encodeURIComponent(path)}`);
      if (workspace !== target || request !== fileRequest) return;
      target.fileContents[path] = data.content;
      if (saved) target.coverage.sourceVersions[logicalFile(path)] = data.content === saved.content ? 'same' : 'changed';
    }
    if (workspace !== target || request !== fileRequest) return;
    if (!target.openFiles.includes(path)) target.openFiles.push(path);
    target.activeFile = path;
    target.sourceVersion = version;
    renderEditor();
    if (line) locateLine(line);
    return true;
  } catch (error) {
    if (workspace === target && request === fileRequest) $('editor-status').textContent = `文件加载失败：${error.message}。可点击文件重试。`;
    return false;
  }
}

function renderWorkspace() {
  history.clear();
  results.clear();
  const app = workspace.application;
  document.body.classList.toggle('workbench-open', Boolean(app));
  $('picker').hidden = Boolean(app);
  $('workspace').hidden = !app;
  document.title = app ? `${app.name} · 白盒测试工作台` : '白盒测试工作台';
  $('workspace-title').textContent = app?.name ?? '';
  $('application-root').textContent = app?.root ?? '';
  $('workspace-description').textContent = app ? `当前应用：${app.name} · ${adapters[app.adapter]}` : '';
  $('active-file').textContent = workspace.activeFile ?? '未打开文件';
  $('test-message').textContent = '';
  if ($('import-dialog').open) $('import-dialog').close();
  renderTests();
  $('run-connection').textContent = '';
  $('source-tree').replaceChildren();
  $('source-count').textContent = '';
  $('source-status').textContent = '';
  $('retry-sources').hidden = true;
  renderEditor();
}

async function loadApplications() {
  $('catalog-status').textContent = '正在加载应用…';
  $('retry').hidden = true;
  $('applications').replaceChildren();
  try {
    const response = await fetch('/api/applications');
    if (!response.ok) throw new Error('无法获取应用目录');
    const data = await response.json();
    if (!Array.isArray(data.applications) || !data.applications.length) throw new Error('应用目录为空');
    catalog = data.applications;
    for (const app of catalog) {
      const button = document.createElement('button');
      button.className = 'application-card';
      button.dataset.app = app.id;
      const title = document.createElement('strong');
      title.textContent = app.name;
      const language = document.createElement('span');
      language.textContent = adapters[app.adapter];
      const path = document.createElement('span');
      path.className = 'application-path';
      path.textContent = app.root;
      button.append(title, language, path);
      button.onclick = () => {
        workspace = selectApplication(catalog, app.id);
        renderWorkspace();
        $('workspace-title').focus();
        loadSources();
        pollRun(workspace);
      };
      $('applications').append(button);
    }
    $('catalog-status').textContent = `${catalog.length} 个应用可选`;
  } catch (error) {
    $('catalog-status').textContent = `应用加载失败：${error.message}。请确认本地服务仍在运行。`;
    $('retry').hidden = false;
  }
}

$('switch-application').onclick = () => {
  if (locked()) return;
  clearTimeout(pollTimer);
  otherActive = null;
  const previous = workspace.application?.id;
  workspace = createWorkspace();
  renderWorkspace();
  [...$('applications').children].find(button => button.dataset.app === previous)?.focus();
};
$('retry').onclick = loadApplications;
$('add-application').onclick = () => { $('application-import-status').textContent = ''; $('application-dialog').showModal(); };
$('close-application-dialog').onclick = () => $('application-dialog').close();
$('application-form').onsubmit = async event => {
  event.preventDefault();
  const fields = new FormData(event.currentTarget);
  const input = Object.fromEntries(fields);
  input.sourceDirectories = input.sourceDirectories.split(',').map(value => value.trim()).filter(Boolean);
  input.isolatedData = fields.has('isolatedData');
  $('check-application').disabled = true;
  $('close-application-dialog').disabled = true;
  $('application-import-status').textContent = '正在复制项目并实际启动检查，请等待…';
  try {
    const result = await postJson('/api/applications/import', input);
    await loadApplications();
    $('application-import-status').textContent = `${result.message}\n发现 ${result.tests} 个用例，可关闭窗口后选择新应用。\n副本：${result.directory}`;
  } catch (error) { $('application-import-status').textContent = `接入失败：${error.message}`; }
  finally { $('check-application').disabled = false; $('close-application-dialog').disabled = false; }
};
$('retry-sources').onclick = loadSources;
$('open-import').onclick = () => {
  $('import-description').textContent = `选择 ${workspace.application.testDirectory ?? 'test'}/ 目录中的测试文件。只将用例加入待评测列表，不修改文件；动态或参数化标题暂不支持。`;
  $('import-kind').value = 'baseline';
  $('import-dialog').showModal();
  loadTests();
};
$('close-import').onclick = () => $('import-dialog').close();
$('retry-tests').onclick = loadTests;
$('confirm-import').onclick = importSelectedTests;
$('remove-selected').onclick = () => removeTests([...workspace.selectedTestIds]);
$('run-selected').onclick = () => startRun([...workspace.selectedTestIds]);
$('stop-run').onclick = async () => {
  const target = workspace;
  $('stop-run').disabled = true;
  try {
    const run = await postJson('/api/stop', { id: target.run.id });
    if (workspace === target) target.run = run;
  } catch (error) {
    if (workspace === target) $('test-message').textContent = `停止请求失败：${error.message}`;
  }
  if (workspace === target) { renderTests(); pollRun(target); }
};
$('select-all-tests').onchange = event => {
  workspace.selectedTestIds = event.target.checked ? workspace.tests.map(test => test.id) : [];
  renderTests();
};
function locateLine(line, { scroll = true } = {}) {
  const row = $('code-lines').querySelector(`[data-line="${line}"]`);
  if (!row) return;
  $('code-lines').querySelector('.located')?.classList.remove('located');
  row.classList.add('located');
  if (scroll) {
    const first = $('code-lines').firstElementChild;
    $('code-scroll').scrollTop = row.offsetTop - first.offsetTop - $('code-scroll').clientHeight / 2;
  }
  $('editor-status').textContent = `${scroll ? '已定位' : '已选中'}第 ${line} 行`;
  $('line-number').value = line;
}
$('code-lines').onclick = event => {
  if (window.getSelection()?.isCollapsed === false) return;
  const row = event.target.closest('tr[data-line]');
  if (row) locateLine(Number(row.dataset.line), { scroll: false });
};
$('jump-form').onsubmit = event => {
  event.preventDefault();
  locateLine(Number($('line-number').value));
};
renderWorkspace();

let manualSession = null;
let manualPending = false;
let manualError = '';
function renderManual() {
  const active = manualSession && ['starting', 'ready', 'stopping'].includes(manualSession.status);
  $('start-manual').disabled = manualPending || Boolean(active) || !workspace.application;
  $('stop-manual').disabled = manualPending || !active || manualSession.status === 'stopping';
  const link = $('open-manual');
  link.hidden = manualSession?.status !== 'ready';
  if (manualSession?.status === 'ready') link.href = manualSession.url;
  else link.removeAttribute('href');
  const labels = { starting: '正在构建并启动', ready: '已启动，请点击“打开应用页面”', stopping: '正在停止', stopped: '已停止，数据和日志已保留', error: '启动或运行失败' };
  $('manual-status').textContent = manualError || (manualSession ? `${manualSession.application}：${labels[manualSession.status]}${manualSession.error ? ' · ' + manualSession.error : ''} · ${manualSession.directory}` : '尚未启动手动应用。');
}
async function pollManual() {
  try {
    manualSession = (await getJson('/api/manual')).session;
    renderManual();
  } catch (error) { $('manual-status').textContent = `手动会话状态连接失败：${error.message}`; }
  setTimeout(pollManual, 1000);
}
$('start-manual').onclick = async () => {
  if (!workspace.application || manualPending) return;
  const application = workspace.application.id;
  manualPending = true; manualError = ''; renderManual();
  try { manualSession = await postJson('/api/manual/start', { application }); }
  catch (error) { manualError = error.message; }
  finally { manualPending = false; renderManual(); }
};
$('stop-manual').onclick = async () => {
  if (!manualSession || manualPending) return;
  manualPending = true; manualError = ''; renderManual();
  try { manualSession = await postJson('/api/manual/stop', { id: manualSession.id }); }
  catch (error) { manualError = error.message; }
  finally { manualPending = false; renderManual(); }
};
void pollManual();
loadApplications();
