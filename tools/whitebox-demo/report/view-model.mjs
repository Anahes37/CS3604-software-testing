export function sourceCoverage(data, path) {
  return data?.files.find((file) => file.sourcePath === path) ?? null;
}

export function canCompare(model, item) {
  return model.groups.baseline?.status === 'complete' && Boolean(model.groups.baseline?.data) &&
    item?.kind === 'demo' && item.coverageStatus === 'collected' && Boolean(item.coverage);
}

/** Missing evidence is unknown, not an execution count of zero. */
export function classifyLine({ mode, line, current, baseline, partial = false }) {
  const get = (file) => file?.lines.find((entry) => entry.line === line);
  if (mode === 'compare') {
    if (!current || !baseline) return { status: 'unknown', oldHits: null, newHits: null };
    const old = get(baseline);
    const added = get(current);
    if (!old && !added) return { status: 'neutral', oldHits: null, newHits: null };
    if (!old || !added) return { status: 'unknown', oldHits: old?.hits ?? null, newHits: added?.hits ?? null };
    return { status: old.hits > 0 ? 'old' : added.hits > 0 ? 'new' : 'uncovered', oldHits: old.hits, newHits: added.hits };
  }
  if (!current) return { status: 'unknown', hits: null };
  const entry = get(current);
  if (!entry) return { status: 'neutral', hits: null };
  return { status: entry.hits > 0 ? 'covered' : partial ? 'unknown' : 'uncovered', hits: entry.hits };
}

export function lineStatistics(options, lineCount) {
  const counts = { covered: 0, total: 0, added: 0, unknown: 0 };
  for (let line = 1; line <= lineCount; line++) {
    const state = classifyLine({ ...options, line });
    if (state.status === 'unknown') counts.unknown++;
    else if (state.status !== 'neutral') {
      counts.total++;
      if (['covered', 'old', 'new'].includes(state.status)) counts.covered++;
      if (state.status === 'new') counts.added++;
    }
  }
  return counts;
}

