# WB02 · 标签目录重复计入历史问题，颠倒了 http 与 node.js 的名次

**白盒测试 · REQ-6.1**

`publicTag` 对所有带该标签的未删除问题计数，再加到目录的初始数上。这条路径也会把历史样本加进去。REQ-6.1 的 Given 指定初始 `http=8`、`node.js=10`，并说明目录数已包含历史索引。基线只检查各计数达到下限且按显示值递减。本例从干净数据开始，核对绝对数、一条新题的增量及两标签的相对名次。[对应源码](../../backend/src/api/state.ts#L273) [课程需求](../../requirements/requirements.yaml#L1611) · [对应基线](../baseline/REQ-6.1.spec.ts)

## 复现

1. 使用工作台新建的独立初始实例，用 `question_creator@example.com` / `Password123!` 登录。进入 **Tags**，记录 `http`、`node.js` 的题数和相对顺序。
2. 返回 **Home → Ask Question**，标题填 `How should I count HTTP retries?` 加本轮唯一后缀。正文使用[基线数据](../baseline/fixtures/data.ts)中的 `body`，标签仅填 `http`，发布。
3. 再次进入 **Tags**，读取同两个标签。测试先核对 `http` 确实增加 1 且 `node.js` 的数值相同，再核对初始值与排序。

## 预期与实测

**预期**　`http` 从 **8** 增至 **9**，`node.js` 为 **10**，两次都是 `node.js` 排在前面。

**实测**　`http` 从 **15** 增至 **16**，`node.js` 为 **11**，两次都是 `http` 排在前面。单看新增一题产生的差值会漏掉错误。

[Playwright 用例](wb-02-tag-counts.spec.ts) · [失败截图](evidence/WB02.png)

从仓库根目录运行，环境准备见[团队说明](README.md#运行环境)。

```sh
node tools/whitebox-demo/cli.mjs run --app stackoverflow --source backend/src/api/state.ts --new-test test/team-21/wb-02-tag-counts.spec.ts
```
