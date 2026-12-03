import { test, expect, entry, region } from '../baseline/helpers';

test('T21 BB01 - The home blog link opens its article', async ({ page }) => {
  await entry(page);
  const home = page.url();
  const feed = region(page, 'Question feed');
  await expect(feed).toBeVisible();
  const article = region(page, 'The Overflow Blog').getByRole('link', {
    name: 'Search engine bots crawled so AI bots could run', exact: true,
  });
  await article.click();

  // Accept a new tab, same-tab navigation, rendered article, or local anchor.
  await expect.poll(async () => {
    const openedDocument = page.context().pages().some(tab =>
      tab.url() !== 'about:blank' && tab.url().split('#')[0] !== home);
    if (openedDocument || !(await feed.isVisible()) || await page.locator(':target').count()) {
      return 'destination opened';
    }
    return `home feed, no target for ${new URL(page.url()).hash || '(empty fragment)'}`;
  }).toBe('destination opened');
});
