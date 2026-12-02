import { test, expect } from '@playwright/test';

// Intentional acceptance fault. Not part of config/cases.json, not an application defect.
test("Rehearsal: fail before main assertion", async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Intentional rehearsal sentinel', exact: true })).toBeVisible({ timeout: 200 });
  // The rest of the test is deliberately never reached.
});
