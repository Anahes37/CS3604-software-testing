import { test, expect } from '@playwright/test';
import { identity, enter, login, createBook, home, button, region, entry } from '../../../applications/bookstack/test/baseline/helpers';

// Requirement references: REQ-7.1, REQ-8.2.
test("Favoriting retains the viewed target", async ({ page }, testInfo) => {
  await enter(page);
  await login(page);
  const name = await createBook(page, identity(testInfo), 'Viewed Favorite');
  const targetURL = page.url();
  const recent = () => entry(region(page, 'My Recently Viewed'), name);
  await home(page);
  await expect(recent()).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath('before-favorite.png'), fullPage: true });
  await page.goto(targetURL);
  await button(page, 'Favorite').click();
  await expect(button(page, 'Unfavorite')).toHaveAttribute('aria-pressed', 'true');
  await home(page);
  await expect(entry(region(page, 'My Most Viewed Favorites'), name)).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath('after-favorite.png'), fullPage: true });
  await expect(recent(), 'A favorited viewed target must remain in My Recently Viewed').toHaveCount(1);
});
