import { test, expect } from '@playwright/test';
import {
  identity, named, enter, beginBook, metadata, button, heading,
  text, expectMetadata, go, entry, region,
} from '../baseline/helpers';

// REQ-5.3: derive inputs from the public requirement, without inspecting
// business implementation or using backend APIs. Keep four books in one case
// because the workbench isolates the database of every individual test.
test('Blackbox: Four book descriptions expose missing rich-text editing', async ({ page }, testInfo) => {
  const id = identity(testInfo);
  const examples = [
    { category: 'A', description: 'Testing handbook' },
    { category: 'B', description: 'Testing objectives\nTesting methods' },
    { category: 'C', description: 'Testing café résumé 📚 & < > " \'' },
    { category: 'D', description: 'Testing handbook' },
  ];
  const created: string[] = [];
  let plainTextOnly = false;
  await enter(page);

  for (const example of examples) {
    const name = named(id, `Description-${example.category}`);
    await test.step(`${example.category}：创建书籍并保存描述`, async () => {
      await beginBook(page);
      await metadata(page, name, example.description, 'testing');

      if (example.category === 'D') {
        const description = page.getByLabel('Description', { exact: true });
        await description.focus();
        // Select "Testing" just as in the classroom's manual scenario.
        await description.press('Home');
        await description.press('ControlOrMeta+Home');
        await description.press('Shift+ArrowRight');
        for (let index = 1; index < 'Testing'.length; index++) await description.press('Shift+ArrowRight');

        const field = await description.evaluate(element => ({
          tag: element.tagName,
          editable: (element as HTMLElement).isContentEditable,
          role: element.getAttribute('role'),
        }));
        const formatButtons = page.getByRole('button', {
          name: /bold|italic|underline|format|rich.?text|粗体|加粗|斜体|下划线|格式|富文本/i,
        });
        const formatMenus = page.getByRole('menuitem', {
          name: /bold|italic|underline|format|粗体|加粗|斜体|下划线|格式/i,
        });
        const visibleButtons = await formatButtons.all().then(async items => {
          const visible: string[] = [];
          for (const item of items) if (await item.isVisible()) visible.push(await item.innerText());
          return visible;
        });
        let visibleMenus = 0;
        for (const item of await formatMenus.all()) if (await item.isVisible()) visibleMenus++;
        const form = description.locator('xpath=ancestor::form');
        const visibleFormText = await form.innerText();
        const formatInstructions = /markdown|rich.?text|formatting|富文本|格式编辑/i.test(visibleFormText);
        plainTextOnly = field.tag === 'TEXTAREA' && !field.editable &&
          visibleButtons.length === 0 && visibleMenus === 0 && !formatInstructions;
        await testInfo.attach('D-rich-text-form', {
          body: await page.screenshot({ fullPage: true }), contentType: 'image/png',
        });
        await testInfo.attach('D-rich-text-observation', {
          body: Buffer.from(JSON.stringify({
            requirement: 'REQ-5.3: Description supports rich text',
            selectedText: 'Testing', field, visibleButtons, visibleMenus, formatInstructions,
            visibleFormText, plainTextOnly,
            conclusion: plainTextOnly ? '只有普通多行输入框，未提供可见格式控件、菜单或编辑说明；无法完成富文本操作。' : '未命中当前缺陷特征；仍需实际应用格式并验证持久化，不能据此证明完整支持富文本。',
          }, null, 2)), contentType: 'application/json',
        });
      }

      // Even when D cannot be formatted, save its plain-text fallback first.
      await button(page, 'Save Book').click();
      await heading(page, name);
      await text(page, example.description);
      created.push(name);
    });

    await test.step(`${example.category}：刷新并重新编辑，核对描述原文、名称与标签`, async () => {
      await page.reload();
      await heading(page, name);
      await text(page, example.description);
      await button(page, 'Edit').click();
      await expectMetadata(page, name, example.description, 'testing');
      await testInfo.attach(`${example.category}-persisted-description`, {
        body: await page.screenshot({ fullPage: true }), contentType: 'image/png',
      });
      await button(page, 'Cancel').click();
    });
  }

  await test.step('确认四本书均已创建，保留课堂后续操作所需的数据', async () => {
    await go(page, 'Books');
    for (const name of created) await expect(entry(region(page, 'Book list'), name)).toHaveCount(1);
    expect(created).toHaveLength(4);
    await testInfo.attach('four-created-books', {
      body: await page.screenshot({ fullPage: true }), contentType: 'image/png',
    });
  });

  await test.step('REQ-5.3：描述不能只有普通多行输入，而缺少富文本编辑入口', async () => {
    expect(plainTextOnly,
      'REQ-5.3 要求 Description 支持富文本；选中 Testing 后，界面仅提供普通 textarea，未发现格式控件、菜单或编辑说明。四本书已保存，详见 D-rich-text-form 和 D-rich-text-observation。',
    ).toBe(false);
  });
});
