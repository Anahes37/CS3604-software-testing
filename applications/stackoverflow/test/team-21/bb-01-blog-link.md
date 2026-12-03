# BB01 · 首页博客链接停在不存在的锚点

**黑盒测试 · REQ-1.1**

按用户点击链接的结果设计用例。REQ-1.1 要求首页提供可访问的编辑内容链接。基线只检查博客区域中存在链接，本例实际打开其中一篇文章，并接受当前页、新标签页或有效页内锚点。 [课程需求](../../requirements/requirements.yaml#L29) · [对应基线](../baseline/REQ-1.1.spec.ts)

## 复现

1. 在初始匿名首页确认可以看到问题列表和右侧的 **The Overflow Blog**。
2. 点击 **Search engine bots crawled so AI bots could run**。
3. 检查当前页、新标签页和地址中的片段，判断是否到达了该链接指向的内容。

## 预期与实测

**预期**　点击后能到达文章内容或有效的页内目标。需求允许不同的导航方式。

**实测**　浏览器留在首页，地址只增加 `#overflow-blog`。问题列表仍可见，没有打开其他文档，该片段也没有匹配的目标。

[Playwright 用例](bb-01-blog-link.spec.ts) · [失败截图](evidence/BB01.png)

从仓库根目录运行，环境准备见[团队说明](README.md#运行环境)。

```sh
node tools/whitebox-demo/cli.mjs run --app stackoverflow --source frontend/src/App.tsx --new-test test/team-21/bb-01-blog-link.spec.ts
```
