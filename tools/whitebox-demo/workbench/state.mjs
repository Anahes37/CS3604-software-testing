export function createWorkspace(application = null) {
  return { application, openFiles: [], activeFile: null, sourceFiles: [], coverableSources: [], selectedSources: application?.source ? [application.source] : [], fileContents: {}, testCatalog: [], tests: [], selectedTestIds: [],
    run: { status: 'idle', id: null }, historyRun: null, coverage: null, resultCaseId: null, coverageMode: 'case', sourceVersion: 'current' };
}

// A fresh workspace prevents files, tests and coverage from leaking between apps.
export function selectApplication(catalog, id) {
  const application = catalog.find(app => app.id === id);
  if (!application) throw new Error('请选择有效的应用。');
  return createWorkspace(application);
}
