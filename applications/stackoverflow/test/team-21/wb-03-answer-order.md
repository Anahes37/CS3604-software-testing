# WB03 · 个人回答活动按 Score 排序仍把零分回答放在五分回答前

**白盒测试 · REQ-7.4**

`ActivityContent` 的 Answers 分支直接遍历按问题收集的回答，排序按钮没有更新顺序的处理。REQ-7.4 给出个人回答列表的 Newest 和 Score 排序控件。用年龄、分数严格反向的两条回答区分两种排序。基线只检查这些按钮可见以及一条历史回答的内容。[对应源码](../../frontend/src/App.tsx#L540) [课程需求](../../requirements/requirements.yaml#L1989) · [对应基线](../baseline/REQ-7.4.spec.ts)

## 复现

1. 在独立浏览器会话以 `question_creator@example.com` / `Password123!` 提问。标题填 `How should I measure render time?` 加本轮唯一后缀，正文使用[基线数据](../baseline/fixtures/data.ts)中的 `body`，标签填 `node.js,http,retry`。
2. 以 `activity_user@example.com` / `Password123!` 登录，打开 **How does React state update?**，确认自己的历史回答为 **5** 分。通过搜索打开刚创建的问题，提交 `Compare the next render with the previous commit.`，确认新回答为 **0** 分。
3. 点击顶栏 **Stack User → Activity → Answers**。点 **Newest**，确认新问题在前。再点 **Score**，读取这两个父问题的顺序。

## 预期与实测

**预期**　切换到 **Score** 后，React 问题下的 5 分回答排在本次创建的 0 分回答前。

**实测**　点击 **Score** 后，新回答仍在前，列表顺序仍为 **0 分、5 分**。

[Playwright 用例](wb-03-answer-order.spec.ts) · [失败截图](evidence/WB03.png)

从仓库根目录运行，环境准备见[团队说明](README.md#运行环境)。

```sh
node tools/whitebox-demo/cli.mjs run --app stackoverflow --source frontend/src/App.tsx --new-test test/team-21/wb-03-answer-order.spec.ts
```
