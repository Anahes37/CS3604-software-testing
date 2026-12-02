const $ = id => document.getElementById(id);
const labels = { completed: '全部通过', 'completed-with-failures': '存在未通过用例', interrupted: '已停止', error: '运行错误', unfinished: '记录未完成', running: '执行中', building: '准备中', planned: '未执行' };

export function createHistoryController({ workspace, locked, view, back }) {
  let request = 0;
  let exporting = null;
  let shownKey = null;
  const exported = new Map();
  const selected = () => workspace().historyRun ?? workspace().run;
  const key = run => `${workspace().application?.id}:${run?.runId}`;

  async function load() {
    const target = workspace();
    const serial = ++request;
    $('history-list').replaceChildren();
    $('history-status').textContent = '正在读取历史运行…';
    try {
      const response = await fetch(`/api/history?app=${encodeURIComponent(target.application.id)}`);
      if (!response.ok) throw new Error(await response.text());
      const data = await response.json();
      if (workspace() !== target || request !== serial || !$('history-dialog').open) return;
      $('history-status').textContent = `${data.runs.length ? `${data.runs.length} 条运行记录` : '当前应用尚无历史运行。导入测试后执行一次评测即可创建。'}${data.issues.length ? `\n${data.issues.length} 条异常记录已跳过：\n${data.issues.map(issue => `${issue.id}：${issue.message}`).join('\n')}` : ''}`;
      for (const run of data.runs) {
        const item = document.createElement('article');
        item.className = 'history-item';
        item.dataset.history = run.runId;
        const title = document.createElement('strong');
        title.textContent = `${labels[run.status] ?? run.status} · ${run.cases.length} 个用例`;
        const id = document.createElement('p');
        id.textContent = run.runId;
        const time = document.createElement('p');
        time.textContent = `${run.createdAt ?? '时间未知'} · ${run.sources.length} 个采集文件${run.hasReport ? ' · 已有离线报告' : ' · 暂无离线报告'}`;
        const button = document.createElement('button');
        button.textContent = run.busy ? '运行结束后可查看' : '查看运行快照';
        button.disabled = run.busy;
        button.onclick = () => {
          if (locked()) return;
          view(run);
          $('history-dialog').close();
        };
        item.append(title, id, time, button);
        $('history-list').append(item);
      }
    } catch (error) {
      if (workspace() !== target || request !== serial || !$('history-dialog').open) return;
      $('history-status').textContent = `历史列表加载失败：${error.message}。可点击“刷新历史列表”重试。`;
    }
  }

  function render() {
    const target = workspace();
    const run = selected();
    $('open-history').disabled = locked();
    $('history-banner').hidden = !target.historyRun;
    $('history-description').textContent = target.historyRun ? `历史运行 ${run.runId}${run.status === 'unfinished' ? '（记录未完成，不会自动继续执行）' : ''}。正在查看保存的快照；待执行列表保持不变。` : '';
    $('return-current').disabled = locked();
    $('report-actions').hidden = !run.runId || run.busy;
    const reportKey = key(run);
    if (shownKey !== reportKey) { $('report-message').textContent = ''; shownKey = reportKey; }
    const generated = exported.get(reportKey);
    const url = generated ?? `/api/report?app=${encodeURIComponent(target.application?.id)}&run=${encodeURIComponent(run.runId)}`;
    const exists = Boolean(generated || (target.historyRun ? run.hasReport : run.report?.status === 'ready'));
    $('open-report').hidden = !exists;
    $('download-report').hidden = !exists;
    $('open-report').href = url;
    $('download-report').href = url + '&download=1';
    $('export-report').disabled = locked() || exporting === reportKey;
    $('export-report').textContent = exporting === reportKey ? '正在生成…' : '生成独立报告';
  }

  $('open-history').onclick = () => { if (!locked()) { $('history-dialog').showModal(); load(); } };
  $('close-history').onclick = () => $('history-dialog').close();
  $('reload-history').onclick = load;
  $('return-current').onclick = () => { if (!locked()) back(); };
  $('export-report').onclick = async () => {
    const target = workspace();
    const run = selected();
    const reportKey = key(run);
    if (!run.runId || locked() || exporting === reportKey) return;
    exporting = reportKey;
    $('report-message').textContent = '正在根据保存的快照和产物生成新的报告…';
    render();
    try {
      const response = await fetch('/api/report', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ application: target.application.id, runId: run.runId }) });
      if (!response.ok) throw new Error(await response.text());
      const data = await response.json();
      exported.set(reportKey, data.url);
      if (workspace() === target && key(selected()) === reportKey) $('report-message').textContent = `已生成独立报告：${data.path}。原报告保留。${data.issues.length ? ` 有 ${data.issues.length} 项数据不足，见报告提示。` : ''}`;
    } catch (error) {
      if (workspace() === target && key(selected()) === reportKey) $('report-message').textContent = `报告生成失败：${error.message}`;
    } finally {
      exporting = null;
      if (workspace() === target) render();
    }
  };
  return { render, clear() { request++; shownKey = null; if ($('history-dialog').open) $('history-dialog').close(); render(); } };
}
