import { requireNode } from './lib/platform.mjs';
import { access, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { loadConfiguration, repositoryPath, toolRoot } from './lib/config.mjs';
import { createPlan } from './runner/plan.mjs';
import { renderPlanPreview } from './report/preview.mjs';

async function main() {
  requireNode();
  const { applications: registered } = await import('./lib/applications.mjs');
  const { loadCustomApplications, createCustomImporter } = await import('./lib/custom-applications.mjs');
  await loadCustomApplications(registered);
  const command = process.argv[2] ?? 'help';
  const args=process.argv.slice(3);
  if (command === 'import-app') {
    if(args.length!==2 || args[0]!=='--config') throw new Error('Usage: import-app --config <JSON file>');
    const input=JSON.parse(await readFile(resolve(args[1]),'utf8'));
    console.log(JSON.stringify(await createCustomImporter(registered)(input),null,2));return;
  }
  if (command === 'serve') {
    const { serveWorkbench } = await import('./workbench/server.mjs');
    await serveWorkbench(args);
    return;
  }
  if(command==='apps') {const {applications}=await import('./lib/applications.mjs');for(const [name,app] of Object.entries(applications))console.log(`${name} (${app.adapter})`);return;}
  if(args.includes('--app') || ['list','inspect'].includes(command)) {
    const options={sources:[],tests:[],newTests:[]};let name;
    for(let i=0;i<args.length;i+=2){const key=args[i],value=args[i+1];if(!value)throw new Error('Missing value for '+key);
      if(key==='--app')name=value;else if(key==='--source')options.sources.push(value.replaceAll('\\','/'));else if(key==='--test')options.tests.push(value);else if(key==='--new-test')options.newTests.push(value);else throw new Error('Unknown selection option: '+key);
    }
    const {discover,selectedConfiguration}=await import('./lib/applications.mjs');
    if(command==='list'||command==='inspect') {
      const catalog=await discover(name);
      if(command==='inspect') {for(const file of options.sources){if(!catalog.sources.includes(file))throw new Error('Unknown code file: '+file);console.log('SOURCE '+file);console.log((await readFile(resolve(catalog.app.root,file),'utf8')).split(/\r?\n/).map((line,i)=>`${i+1}  ${line}`).join('\n'));}if(!options.sources.length)throw new Error('inspect requires --source');}
      else {console.log('SOURCES');for(const file of catalog.sources)console.log(file);console.log('TESTS (ID | application-relative file | title)');for(const test of catalog.tests)console.log(`${test.id} | ${test.file} | ${test.title}`);}
      return;
    }
    if(!['run','plan','preview','doctor'].includes(command))throw new Error('Unsupported application command: '+command);
    const config=await selectedConfiguration(name,options);
    if(command==='doctor'){console.log(`Selection OK: ${name}, ${config.cases.length} tests, ${config.project.selectedSources.length} sources`);return;}
    if(command==='run'){const {runApplication}=await import('./runner/application-run.mjs');const plan=await runApplication(config);if(plan.manifest.status!=='completed')process.exitCode=plan.manifest.status==='interrupted'?130:1;return;}
    const plan=await createPlan(config);console.log('Unexecuted plan: '+plan.relativeRoot);if(command==='preview')console.log('HTML preview: '+await renderPlanPreview(config,plan));return;
  }

  if (command === 'help' || command === '--help') {
    console.log('Usage: node tools/whitebox-demo/cli.mjs <serve|import-app|apps|list|inspect|doctor|plan|preview|run|report>');
    console.log('import-app --config <JSON file> checks and imports a local Node/Python application.');
    console.log('serve [--port <port>] starts the local workbench (default: an available port).');
    console.log('Selection: list --app <name>; run --app <name> --source <file> --test <id|file> [--new-test <id|file>]. Repeat selectors for multiple files/tests.');
    console.log('doctor validates sources; plan snapshots inputs; preview renders an unexecuted plan.');
    console.log('run executes all cases serially; optional: run --case <case-id>.');
    console.log('report --run <run-id> rebuilds a self-contained report from recorded snapshots and artifacts.');
    return;
  }
  if (!['doctor', 'plan', 'preview', 'run', 'report'].includes(command)) throw new Error(`Unknown command: ${command}`);
  if (command === 'report') {
    const args = process.argv.slice(3);
    if (args.length !== 2 || args[0] !== '--run' || !/^[A-Za-z0-9_-]+$/.test(args[1])) throw new Error('Usage: report --run <run-id>');
    // Do not validate the current checkout's sources when rebuilding historical evidence.
    const project = JSON.parse(await readFile(resolve(toolRoot, 'config/project.json'), 'utf8'));
    const { renderReport } = await import('./report/index.mjs');
    const report = await renderReport(repositoryPath(`${project.output}/${args[1]}`), {
      outputDirectory: repositoryPath(`.whitebox-demo/exports/${args[1]}/${randomUUID()}`), exclusive: true,
    });
    console.log(`Unified report: ${report.path}`);
    if (report.issues.length) console.log(`Unavailable artifacts: ${report.issues.length}; see the report's data warning.`);
    return;
  }
  const config = await loadConfiguration();
  if (command === 'run') {
    const args = process.argv.slice(3);
    if (args.length && (args.length !== 2 || args[0] !== '--case')) throw new Error('Usage: run [--case <case-id>]');
    const { execute } = await import('./runner/execute.mjs');
    const plan = await execute(config, { caseId: args[1] });
    if (plan.manifest.status !== 'completed') process.exitCode = plan.manifest.status === 'interrupted' ? 130 : 1;
    return;
  }
  if (command === 'doctor') {
    if (Number(process.versions.node.split('.')[0]) < 22 ||
        (Number(process.versions.node.split('.')[0]) === 22 && Number(process.versions.node.split('.')[1]) < 12)) {
      throw new Error('Node.js 22.12+ is required.');
    }
    console.log(`Configuration OK: ${config.cases.length} cases; source=${config.project.source}`);
    for (const dependency of ['esbuild', 'better-sqlite3']) {
      try {
        await access(repositoryPath(`${config.project.application}/node_modules/${dependency}/package.json`));
        console.log(`Available application dependency: ${dependency}`);
      } catch {
        console.log(`Not installed: ${dependency} (required for BookStack execution; not needed for plan/preview).`);
      }
    }
    console.log('Automatic test results, V8 coverage and the unified HTML report are available.');
    return;
  }
  const plan = await createPlan(config);
  console.log(`Unexecuted plan: ${plan.relativeRoot}/manifest.json`);
  if (command === 'preview') console.log(`HTML preview: ${await renderPlanPreview(config, plan)}`);
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
