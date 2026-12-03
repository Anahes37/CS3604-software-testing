# BB03 · 重用 Newest 筛选器后，问题列表仍标记 Active

**黑盒测试 · REQ-6.4、REQ-6.5**

先手动更改排序，再恢复已经保存的顺序。REQ-6.4 要求按钮反映当前排序，REQ-6.5 要求恢复筛选条件。两条 Python 历史题的提问时间与最后修改时间顺序相反。保留已回答和未回答两类，单看这两条的顺序就能判定实际生效的排序。基线分别覆盖了单击排序按钮与默认 Newest 下的未回答筛选。 [课程需求](../../requirements/requirements.yaml#L1746) · [对应基线](../baseline/REQ-6.5.spec.ts)

另见 [REQ-6.4 的排序要求](../../requirements/requirements.yaml#L1717) 和[排序基线](../baseline/REQ-6.4.spec.ts)。

## 复现

1. 用 `filter_user@example.com` / `Password123!` 登录，打开 **Questions → Filter**。
2. 标签填 `python`，取消 **Unanswered**，排序选 **Newest**。点击 **Save custom filter**，输入唯一名称，点击 **Save filter**。
3. 按 Newest 排序时，**SO Python Unanswered Recent** 在 **SO Python Answered Active** 前。点击列表上方的 **Active**，确认两者顺序颠倒。
4. 在本页的 **Saved filters** 中点击刚保存的名称。对照筛选面板、两条题目的顺序和列表上方选中的按钮。

## 预期与实测

**预期**　面板和列表按钮都显示 **Newest**，未回答的近期问题恢复到另一条之前。

**实测**　面板为 **Newest**，两条题目也已恢复 Newest 顺序。列表按钮仍选中 **Active**，向辅助技术报告的 `aria-pressed` 也仍为真。

[Playwright 用例](bb-03-saved-sort.spec.ts) · [失败截图](evidence/BB03.png)

从仓库根目录运行，环境准备见[团队说明](README.md#运行环境)。

```sh
node tools/whitebox-demo/cli.mjs run --app stackoverflow --source frontend/src/App.tsx --new-test test/team-21/bb-03-saved-sort.spec.ts
```
