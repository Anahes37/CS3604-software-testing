import { test, expect, action, field, login, post, region, titleFor } from '../baseline/helpers';
import { body } from '../baseline/fixtures/data';

test('T21 WB01 - A Markdown heading ends at a single newline', async ({ page }, info) => {
  const heading = 'Retry budget';
  const nextLine = 'Stop after three attempts.';
  const title = titleFor(info, 'Where should the retry loop stop?');
  await login(page, 'question_creator');
  await action(region(page, 'Question feed'), 'Ask Question').click();
  await field(page, 'Title').fill(title);
  await field(page, 'Tags').fill('http');
  const editor = field(page, 'Body');
  const previewHeading = region(page, 'Preview').getByRole('heading', { level: 2, name: /^Retry budget/ });

  await editor.fill(`## ${heading}\n\n${nextLine}\n\n${body}`);
  await expect(previewHeading).toHaveText(heading);
  await editor.fill(`## ${heading}\n${nextLine}\n\n${body}`);
  await expect.soft(previewHeading, 'Preview heading').toHaveText(heading);

  await action(page, 'Post Your Question').click();
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await expect(post(page).getByRole('heading', { level: 2, name: /^Retry budget/ }), 'Published heading')
    .toHaveText(heading);
});
