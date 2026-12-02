import { test as base, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
export { expect };
export const test=base.extend({
  page: async ({page},use)=>{
    await page.coverage.startJSCoverage({resetOnNavigation:false,reportAnonymousScripts:false});
    try { await use(page); }
    finally {
      const entries=await page.coverage.stopJSCoverage();
      await writeFile(resolve(process.env.WHITEBOX_CASE_DIR,'browser-v8.json'),JSON.stringify(entries));
    }
  },
});
