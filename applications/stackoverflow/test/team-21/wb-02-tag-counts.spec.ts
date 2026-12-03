import { test, expect, action, composeQuestion, login, mainNav, numeric, region, titleFor } from '../baseline/helpers';
import { body } from '../baseline/fixtures/data';

test('T21 WB02 - One new http question increments the initialized catalog once', async ({ page }, info) => {
  await login(page, 'question_creator');
  const catalog = region(page, 'Tags');
  const http = region(catalog, 'Tag http');
  const node = region(catalog, 'Tag node.js');
  async function readCatalog() {
    await action(mainNav(page), 'Tags').click();
    return {
      http: await numeric(http, 'Question count'),
      nodejs: await numeric(node, 'Question count'),
      order: await action(http, 'http').or(action(node, 'node.js')).allTextContents(),
    };
  }

  const before = await readCatalog();
  await action(mainNav(page), 'Home').click();
  await composeQuestion(page, titleFor(info, 'How should I count HTTP retries?'), body, 'http');
  const after = await readCatalog();

  expect(after.http - before.http).toBe(1);
  expect(after.nodejs).toBe(before.nodejs);
  expect({ before, after }).toEqual({
    before: { http: 8, nodejs: 10, order: ['node.js', 'http'] },
    after: { http: 9, nodejs: 10, order: ['node.js', 'http'] },
  });
});
