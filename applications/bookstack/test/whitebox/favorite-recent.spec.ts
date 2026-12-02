import { test, expect } from '@playwright/test';
import { identity, enter, login, createBook, home, button, region, entry } from '../baseline/helpers';

// Requirement references: REQ-7.1 (recent visits), REQ-8.2 (opening favorites).
// Oracle interpretation: favoriting does not cancel an existing visit. Revisit
// only this book between the checks, avoiding additional identities or eviction.
test('Whitebox: Favoriting preserves the recently viewed book', async ({ page }, testInfo) => {
  await enter(page);
  await login(page);
  const name = await createBook(page, identity(testInfo), 'Viewed Favorite');
  const targetURL = page.url();
  const recent = () => entry(region(page, 'My Recently Viewed'), name);

  await test.step('收藏前确认目标书籍已出现在最近浏览中', async () => {
    await home(page);
    await expect(recent()).toHaveCount(1);
    await testInfo.attach('before-favorite', {
      body: await page.screenshot({ fullPage: true }), contentType: 'image/png',
    });
  });

  await test.step('收藏目标书籍并确认首页收藏结果', async () => {
    await page.goto(targetURL);
    await button(page, 'Favorite').click();
    await expect(button(page, 'Unfavorite')).toHaveAttribute('aria-pressed', 'true');
    await home(page);
    await expect(entry(region(page, 'My Most Viewed Favorites'), name)).toHaveCount(1);
    await testInfo.attach('after-favorite', {
      body: await page.screenshot({ fullPage: true }), contentType: 'image/png',
    });
  });

  await test.step('验证收藏后原浏览记录仍然保留', async () => {
    await expect(recent(), '收藏不应使已存在的目标浏览记录消失').toHaveCount(1);
  });
});
