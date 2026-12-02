import { test, expect } from '@playwright/test';
import {
  identity, named, enter, createBook, createPage, openBook,
  region, entry, button, heading, text, home,
} from '../baseline/helpers';

// Requirement references: REQ-6.4 (edit and save a page), REQ-9.1 (updated pages).
// Baseline REQ-6.4 stops after opening the editor. This case actually saves the
// existing page, targeting PUT /api/pages/:id, then checks durable public output.
test('Whitebox: Saving an edited page persists content and updates the homepage', async ({ page }, testInfo) => {
  const id = identity(testInfo);
  const originalBody = `Original page content [${id}]`;
  const updatedBody = `Edited page content saved through the existing editor [${id}]`;
  const updatedTitle = named(id, 'Edited Page');
  let book: string;
  let originalTitle: string;
  let pageURL: string;

  await test.step('创建并打开独立的已发布页面', async () => {
    await enter(page);
    book = await createBook(page, id, 'Page Edit Book');
    originalTitle = await createPage(page, id, book, 'Original Page', originalBody);
    await entry(region(page, 'Page list'), originalTitle).click();
    await heading(page, originalTitle);
    await text(page, originalBody);
    pageURL = page.url();
    await testInfo.attach('before-edit', {
      body: await page.screenshot({ fullPage: true }), contentType: 'image/png',
    });
  });

  await test.step('修改标题和正文并实际保存已有页面', async () => {
    await button(page, 'Edit').click();
    const title = page.getByPlaceholder('Page title', { exact: true });
    const body = page.getByPlaceholder('Write your page content here...', { exact: true });
    await expect(title).toHaveValue(originalTitle);
    await expect(body).toHaveValue(originalBody);
    await title.fill(updatedTitle);
    await body.fill(updatedBody);
    await button(page, 'Save Page').click();
    await expect(page).toHaveURL(pageURL);
    await heading(page, updatedTitle);
    await text(page, updatedBody);
  });

  await test.step('刷新后确认修改持久化且页面身份未变', async () => {
    await page.reload();
    await expect(page).toHaveURL(pageURL);
    await heading(page, updatedTitle);
    await text(page, updatedBody);
    await expect(page.getByText(originalBody, { exact: true })).toHaveCount(0);
    await testInfo.attach('after-edit-reload', {
      body: await page.screenshot({ fullPage: true }), contentType: 'image/png',
    });
  });

  await test.step('父书籍列表显示更新后的条目而不是旧标题', async () => {
    await openBook(page, book);
    await expect(entry(region(page, 'Page list'), updatedTitle)).toHaveCount(1);
    await expect(entry(region(page, 'Page list'), originalTitle)).toHaveCount(0);
  });

  await test.step('从首页最近更新列表重新打开同一页面', async () => {
    await home(page);
    const updated = region(page, 'Recently Updated Pages');
    await expect(entry(updated, updatedTitle)).toHaveCount(1);
    await expect(entry(updated, originalTitle)).toHaveCount(0);
    await entry(updated, updatedTitle).click();
    await expect(page).toHaveURL(pageURL);
    await heading(page, updatedTitle);
    await text(page, updatedBody);
  });
});
