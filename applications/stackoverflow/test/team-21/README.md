# 第 21 组 · Stack Overflow 测试提交

本组成员为王梓睿、温子洋、肖惟肖，课程分组账号为 `Anahes37`。

| 用例 | 方法 | 需求 | 实测现象 |
| --- | --- | --- | --- |
| [BB01](bb-01-blog-link.md) | 黑盒 | REQ-1.1 | 点击博客文章后仍在首页，片段没有目标。 |
| [BB02](bb-02-profile-summary.md) | 黑盒 | REQ-2.3 | 顶栏个人入口从声望页重入时仍显示 Reputation。 |
| [BB03](bb-03-saved-sort.md) | 黑盒 | REQ-6.4、REQ-6.5 | 恢复 Newest 后列表确已重排，但高亮仍是 Active。 |
| [WB01](wb-01-markdown-heading.md) | 白盒 | REQ-3.3 | 标题后的普通正文在预览和发布页均被渲染成标题。 |
| [WB02](wb-02-tag-counts.md) | 白盒 | REQ-6.1 | 发布一条 http 问题前后，计数为 15→16，需求规定为 8→9。 |
| [WB03](wb-03-answer-order.md) | 白盒 | REQ-7.4 | 旧回答 5 分、新回答 0 分，从 Newest 切到 Score 后顺序没有改变。 |

每份用例包含人工复现步骤、需求依据、基线差异、可执行脚本和失败截图。测试针对课程应用版本 `cfacdb1`，预期结果取自仓库需求与其中列出的初始数据。[Playwright 实测断言](evidence/assertions.txt)

## 运行环境

在仓库根目录执行以下命令。需要 Node.js 22.12 或更高版本、npm 和 Chromium。Playwright 版本由工作台锁定为 1.58.2。Windows PowerShell 可将 `npm` 写成 `npm.cmd`。

```sh
npm --prefix applications/stackoverflow ci --include=dev --include=optional
npm --prefix tools/whitebox-demo ci --include=dev --include=optional
node tools/whitebox-demo/node_modules/playwright/cli.js install chromium --only-shell
```

每份用例末尾是单项运行命令。以下命令运行六条用例和一条原有标签基线。课程工作台会为每条用例启动独立服务并初始化数据库。

```sh
node tools/whitebox-demo/cli.mjs run --app stackoverflow --source frontend/src/App.tsx --source backend/src/api/state.ts --test test/baseline/REQ-6.1.spec.ts --new-test test/team-21/bb-01-blog-link.spec.ts --new-test test/team-21/bb-02-profile-summary.spec.ts --new-test test/team-21/bb-03-saved-sort.spec.ts --new-test test/team-21/wb-01-markdown-heading.spec.ts --new-test test/team-21/wb-02-tag-counts.spec.ts --new-test test/team-21/wb-03-answer-order.spec.ts
```

在本版应用上，标签基线应通过，六条新增用例应在文档所述业务断言处失败。工作台以退出码 1 结束并打印报告路径，可在报告中查看断言和截图。手工复现时，使用白盒工作台的独立手动会话，以便重复得到初始数据。[课程工作台说明](../../../../tools/whitebox-demo/README.md)
