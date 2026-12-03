import { test, expect, action, field, login, mainNav, region, titleFor } from '../baseline/helpers';

test('T21 BB03 - Reapplying Newest restores the visible feed selection', async ({ page }, info) => {
  const recent = 'SO Python Unanswered Recent';
  const active = 'SO Python Answered Active';
  await login(page, 'filter_user');
  await action(mainNav(page), 'Questions').click();
  const feed = region(page, 'Question feed');
  const pair = action(feed, recent).or(action(feed, active));
  await action(feed, 'Filter').click();
  const panel = region(page, 'Filter panel');
  await field(panel, 'Tags').fill('python');
  await panel.getByRole('checkbox', { name: 'Unanswered' }).uncheck();
  await field(panel, 'Sort').selectOption({ label: 'Newest' });
  await action(panel, 'Save custom filter').click();
  const dialog = page.getByRole('dialog', { name: 'Save custom filter' });
  const name = titleFor(info, 'T21 Python newest');
  await field(dialog, 'Filter title').fill(name);
  await action(dialog, 'Save filter').click();
  const saved = action(region(page, 'Saved filters'), name);
  await expect(saved).toBeVisible();
  await expect(pair).toHaveText([recent, active]);

  await action(feed, 'Active').click();
  await expect(pair).toHaveText([active, recent]);
  await saved.click();
  await expect(field(panel, 'Sort')).toHaveValue('Newest');
  await expect(pair).toHaveText([recent, active]);
  await expect(feed.getByRole('button', { pressed: true })).toHaveText(['Newest']);
});
