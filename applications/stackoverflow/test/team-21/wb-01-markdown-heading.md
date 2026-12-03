# WB01 · Markdown 二级标题吞入下一行正文

**白盒测试 · REQ-3.3**

REQ-3.3 要求实时预览并发布渲染后的 Markdown。`markdownToHtml` 先按连续两个换行切块，然后将以 `## ` 开头的整块放进一个二级标题。因此分别输入一个、两个换行，只改变标题后的分隔。基线使用粗体和空行并检查文本存在，本例比较标题自身的内容。[对应源码](../../frontend/src/App.tsx#L24) [课程需求](../../requirements/requirements.yaml#L526) · [对应基线](../baseline/REQ-3.3.spec.ts)

以 `##` 开头的 ATX 标题在该行结束，下一行的普通正文可直接开始。在官方示例 78 中，标题与随后的普通段落之间同样只有一个换行。[CommonMark 示例 78](https://spec.commonmark.org/0.31.2/#example-78)

## 复现

1. 用 `question_creator@example.com` / `Password123!` 登录，点击 **Ask Question**。标题填 `Where should the retry loop stop?` 加本轮唯一后缀，标签填 `http`。
2. 正文首行填 `## Retry budget`，空一行，再填 `Stop after three attempts.`。再空一行并追加[基线数据](../baseline/fixtures/data.ts)中的 `body` 全文，以满足 220 字符下限。确认预览中的二级标题只有 `Retry budget`。
3. 只删去标题与 `Stop after three attempts.` 之间的空白行，保留一个换行。检查 **Preview**，点击 **Post Your Question**，再检查已发布问题的正文标题。

## 预期与实测

**预期**　两个页面的二级标题都是 `Retry budget`，`Stop after three attempts.` 另起普通段落。

**实测**　预览和发布页的二级标题均包含 `Retry budget Stop after three attempts.`，去掉一个空行就把普通句子并入了标题。

[Playwright 用例](wb-01-markdown-heading.spec.ts) · [失败截图](evidence/WB01.png)

从仓库根目录运行，环境准备见[团队说明](README.md#运行环境)。

```sh
node tools/whitebox-demo/cli.mjs run --app stackoverflow --source frontend/src/App.tsx --new-test test/team-21/wb-01-markdown-heading.spec.ts
```
