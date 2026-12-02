import { test, expect } from '@playwright/test';

test("Anonymous homepage takes the early return", async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Login', exact: true })).toBeVisible();
  const response = await page.request.get('/api/home');
  expect(response.ok()).toBeTruthy();
  const state = await response.json();
  expect(state.user).toBeNull();
  expect(state.recentlyViewed).toEqual([]);
  expect(state.favoriteTop).toEqual([]);
});
