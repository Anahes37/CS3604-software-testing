import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

/** Record actual Playwright outcomes and steps without domain-specific registration. */
export default class ExecutionReporter {
  constructor() { this.results = []; }
  onTestEnd(test, result) {
    const assertionFailures = [];
    const steps = (entries) => entries.flatMap((step) => {
      const children = steps(step.steps ?? []);
      if (step.category === 'expect' && step.error) assertionFailures.push({ title: step.title, location: step.location, error: step.error });
      if (!['expect', 'test.step'].includes(step.category)) return children;
      return [{ title: step.title, category: step.category, duration: step.duration, location: step.location, error: step.error, steps: children }];
    });
    const recorded = steps(result.steps);
    this.results.push({ title: test.title, status: result.status, duration: result.duration, retry: result.retry,
      errors: result.errors, assertionFailures, steps: recorded });
  }
  async onEnd() {
    await writeFile(resolve(process.env.WHITEBOX_CASE_DIR, 'execution.json'), JSON.stringify(this.results, null, 2));
  }
}
