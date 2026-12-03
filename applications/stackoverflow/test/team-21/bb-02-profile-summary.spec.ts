import { test, expect, action, activityNav, login, ownProfile, profileNav, region } from '../baseline/helpers';

test('T21 BB02 - Reopening my profile returns to Activity Summary', async ({ page }) => {
  await login(page, 'activity_user');
  await ownProfile(page);
  await expect(action(activityNav(page), 'Summary')).toHaveAttribute('aria-current', 'page');

  await action(profileNav(page), 'Reputation').click();
  await expect(region(page, 'Reputation history')).toBeVisible();
  await action(page.getByRole('banner'), 'Stack User').click();

  await expect(profileNav(page).locator('[aria-current="page"]')).toHaveText('Activity');
  await expect(action(activityNav(page), 'Summary')).toHaveAttribute('aria-current', 'page');
  await expect(region(page, 'Recent activity')).toBeVisible();
});
