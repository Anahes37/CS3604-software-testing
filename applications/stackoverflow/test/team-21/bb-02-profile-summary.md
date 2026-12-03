# BB02 · 从声望页再次点击个人入口，未回到活动摘要

**黑盒测试 · REQ-2.3**

按状态转换选择入口的起点。REQ-2.3 规定点击顶栏个人入口进入 Activity Summary。基线只从首页第一次进入，本例先验证这个起点，再从个人资料的另一个视图再次进入。 [课程需求](../../requirements/requirements.yaml#L310) · [对应基线](../baseline/REQ-2.3.spec.ts)

## 复现

1. 用 `activity_user@example.com` 和课程口令 `Password123!` 登录。点击顶栏 **Stack User**，确认 **Activity → Summary** 已选中。
2. 在 **Profile navigation** 点击 **Reputation**，确认出现 **Reputation history**。
3. 再次点击顶栏 **Stack User**。观察当前选项和 **Recent activity** 区域。

## 预期与实测

**预期**　个人入口重新打开 **Activity → Summary**，并显示 **Recent activity**。

**实测**　当前选项仍是 **Reputation**，页面继续显示声望历史。

[Playwright 用例](bb-02-profile-summary.spec.ts) · [失败截图](evidence/BB02.png)

从仓库根目录运行，环境准备见[团队说明](README.md#运行环境)。

```sh
node tools/whitebox-demo/cli.mjs run --app stackoverflow --source frontend/src/App.tsx --new-test test/team-21/bb-02-profile-summary.spec.ts
```
