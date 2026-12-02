import { test, expect } from '@playwright/test';
import { identity, enter, createShelf, openShelf, button, heading, go, region, entry } from '../../../applications/bookstack/test/baseline/helpers';

// Execution-gap control derived from REQ-4.4's existing confirmation scenario.
// It is compared against the five selected recent/favorite baseline tests,
// not claimed as additional coverage beyond the repository's entire baseline.
test("Confirming shelf deletion adds execution coverage", async ({ page }, testInfo) => {
  await enter(page);
  const name = await createShelf(page, identity(testInfo), 'Coverage Shelf');
  await openShelf(page, name);
  await button(page, 'Delete').click();
  await button(page, 'Confirm Delete').click();
  await heading(page, 'Shelves');
  await page.reload();
  await go(page, 'Shelves');
  await expect(entry(region(page, 'Shelf list'), name)).toHaveCount(0);
});
