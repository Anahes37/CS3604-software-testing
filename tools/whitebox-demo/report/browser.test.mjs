import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { createReportFixture } from './fixture.mjs';
import { renderReport } from './index.mjs';
test('offline report separates coverage and automatic outcomes without stale errors',async()=>{
 const f=await createReportFixture();const {path}=await renderReport(f.root);const browser=await chromium.launch({headless:true});
 try {const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(pathToFileURL(path).href);
 assert.match(await page.locator('#test-result').innerText(),/Expected: 1/);
 assert.equal(await page.locator('tr.new').count(),0);
 await page.locator('[data-case="deletion"]').click();assert.equal(await page.locator('tr.new').count(),2);
 assert.doesNotMatch(await page.locator('#test-result').innerText(),/Expected: 1/);
 await page.locator('[data-case="old"]').click();assert.match(await page.locator('#test-result').innerText(),/passed/);
 assert.equal(await page.evaluate(()=>window.__PWNED__),undefined);
 await page.getByRole('button',{name:'打开测试源码'}).click();assert.equal(await page.locator('dialog').isVisible(),true);
 assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
