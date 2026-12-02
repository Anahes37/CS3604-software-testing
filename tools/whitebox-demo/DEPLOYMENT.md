# 安装与部署指南

本文说明白盒测试工作台的环境要求、安装方法、启动验证、数据管理和故障排查。日常操作及自有应用接入要求见 [使用说明](README.md)。

## 1. 部署方式与目录

工作台采用本地部署：**每位使用者在自己的电脑上运行服务，并在同一电脑的浏览器中操作**。也可部署在带桌面的教学演示电脑上，通过投屏演示。

工作台只监听 `127.0.0.1`，会校验 Host 和请求来源，不提供 `--host` 参数或多人账号隔离。完整工作流依赖本机动态端口和桌面，不能仅通过反向代理、端口转发或静态托管提供远程访问。远程教学可使用远程桌面访问服务所在电脑；离线结果可直接分享 HTML。

保留完整仓库结构，不要只复制 `tools/whitebox-demo`：

```text
CS3604-software-testing/                 ← 下文的“仓库根目录”
├── applications/
│   ├── bookstack/                       ← 独立 npm 工作区
│   ├── prestashop/                      ← 独立 npm 工作区
│   ├── stackoverflow/                   ← 独立 npm 工作区
│   ├── keep/                           ← Node，无第三方运行依赖
│   ├── 12306/                          ← Python 标准库应用
│   └── ctrip/                          ← Python 标准库应用
├── tools/whitebox-demo/                 ← 工具自己的 npm 项目
└── .whitebox-demo/                      ← 首次运行后自动生成的产物
```

仓库根目录没有 `package.json`。工具会读取六应用的源码、需求和 `test/`，自动构建并启动隔离实例；**不需要事先分别运行六个应用的开发服务器，也不需要手动初始化数据库**。

## 2. 准备环境

Windows、macOS 和 Linux 使用统一的 Node 安装与环境检查入口。安装前准备以下运行时；平台兼容性检查方法见第 9 节。

| 项目 | 要求与用途 |
| --- | --- |
| 仓库 | 克隆或解压完整仓库到可写的本地目录，保留现有修改 |
| Node.js 和 npm | Node.js 至少 22.12；工具及 TS 应用均需要 npm。CI 配置使用 Node 24 |
| Python | 完整 Python 3.8+，包含 `sqlite3`；课堂环境可统一使用 Python 3.12+。用于 12306、Ctrip；自动发现规则见下文 |
| Chromium | 安装工具锁定版本的 Playwright Chromium，不以系统 Chrome 代替 |
| 桌面会话 | 有头评测需要可显示窗口的桌面。仅无头评测不需要可见窗口 |
| 网络与磁盘 | 首次安装需要下载 npm 包及浏览器；仓库内需有构建和保存运行产物的写权限 |

先在终端检查：

```powershell
node --version
npm.cmd --version
python --version
python -c "import sys, sqlite3; print(sys.executable); print(sqlite3.sqlite_version)"
```

Windows 若 `npm` 被 PowerShell 执行策略拦截，使用 `npm.cmd` 和 `npx.cmd`，不必修改系统执行策略。不要跨操作系统或 Node 版本复制 `node_modules`；SQLite 原生模块和 esbuild 需要适配当前机器。若安装错误要求本地编译，请根据错误准备 Python 和 C/C++ 构建工具后重试。

工具在 Windows 依次探测 `python`、`py -3`、`python3`，在 macOS/Linux 依次探测 `python3`、`python`，校验版本与 SQLite 后使用解释器绝对路径。一般不必手动配置。需要固定解释器时，可在 Windows 用 `py -3 -c "import sys; print(sys.executable)"` 查找路径，再在**启动工作台的同一终端**设置：

```powershell
# 替换成你机器上实际存在的 python.exe 路径
$env:WHITEBOX_PYTHON = 'C:\Path\To\Python\python.exe'
```

该值必须是一个可执行文件路径，不能写成 `py -3`。设置只影响当前终端及其子进程。

## 3. 推荐：三平台统一安装入口

在仓库根目录执行（Windows PowerShell、macOS Terminal、Linux shell 相同）：

```text
node tools/whitebox-demo/setup.mjs
node tools/whitebox-demo/cli.mjs serve --port 4100
```

安装脚本先检查 Node 和 Python，然后在工具及三个 TS 应用中逐项执行锁文件安装，下载 Playwright Chromium，最后实际加载三个应用的原生 SQLite 模块并启动一次无头 Chromium。适配当前操作系统的 npm 启动方式；路径通过 Node 的 cwd／参数传递，支持仓库路径含空格。Keep 和两个 Python 应用无需额外第三方应用依赖。

Linux 首次安装需要浏览器系统库时执行下面的安装命令代替普通安装，可能请求系统管理权限：

```sh
node tools/whitebox-demo/setup.mjs --with-deps
```

已有环境只检查、不重装依赖时，三平台统一执行：

```text
node tools/whitebox-demo/setup.mjs --check
```

检查包含解释器、依赖、原生 SQLite 和无头浏览器实际启动；不会改写应用源码、原测试或历史运行。安装模式会重新创建对应项目的 `node_modules`，应先停止工作台；不要在运行中重装。需要手动分步排错时，使用下一节。

## 4. 手动安装：Windows 完整步骤

打开仓库根目录的 PowerShell。以下安装命令使用 lock 文件，不需要改写 `package.json` 或原始测试。`npm ci` 会重建对应目录的 `node_modules`；不要在评测运行期间安装或升级依赖。

### 4.1 安装工具依赖和 Chromium

```powershell
npm.cmd --prefix tools/whitebox-demo ci --include=dev --include=optional

Push-Location tools/whitebox-demo
npx.cmd playwright install chromium
Pop-Location
```

确认每条命令成功再继续。构建、测试和覆盖依赖位于 `devDependencies`，因此不能只做生产依赖安装或省略开发依赖。

### 4.2 安装三个 TypeScript 应用的依赖

回到仓库根目录后执行：

```powershell
npm.cmd --prefix applications/bookstack ci --include=dev --include=optional
npm.cmd --prefix applications/prestashop ci --include=dev --include=optional
npm.cmd --prefix applications/stackoverflow ci --include=dev --include=optional
```

在各 application 的根目录安装，由它的 workspaces 配置处理 frontend 和 backend。不要改为只在 `frontend/` 中安装。工作台在评测或启动手动应用时会执行 Vite／esbuild 构建，构建结果写入新的隔离运行目录，不需要提前运行 `npm run build`。

Keep 不需要额外安装应用 npm 包；12306、Ctrip 不需要 `pip install`。但六应用自动评测都需要前面安装的工具依赖与 Chromium。

只使用部分应用时，可跳过其他 TS 应用的依赖；若要保证六应用均可用，应完成全部步骤。

## 5. 启动、访问与停止

在仓库根目录执行，推荐课堂使用固定端口：

```powershell
node tools/whitebox-demo/cli.mjs serve --port 4100
```

在**同一电脑**打开终端打印的地址，通常是 `http://127.0.0.1:4100`。使用打印的 `127.0.0.1` 地址，不替换成 `localhost`、主机名或局域网 IP；服务有 Host 校验。

保持该终端运行。选择应用后可阅读源码、导入测试、评测或启动手动应用。启动命令不自动打开浏览器。

也可省略端口参数：

```powershell
node tools/whitebox-demo/cli.mjs serve
```

此时每次启动会选空闲端口，重启后应重新打开当次打印的 URL。另一个等价入口是在工具目录执行 `npm.cmd start`；传固定端口时使用 `npm.cmd start -- --port 4100`。

结束使用时在服务终端按 **Ctrl+C**，等待运行器停止测试、清理后台进程后退出。关闭浏览器页面不会停止服务；关闭手动应用标签页也不会停止手动后台，需点“停止手动应用”或结束工作台服务。重启服务后可从“历史运行”读取已完成产物，未完成运行不会自动续跑。

单个服务一次支持一批自动评测和一个手动应用会话。多个浏览器标签共享服务中的运行状态，不提供按学生／账号隔离的多人会话。

## 6. 安装后验证

### 6.1 快速检查目录与测试选择

在仓库根目录执行：

```powershell
node tools/whitebox-demo/cli.mjs apps
node tools/whitebox-demo/cli.mjs list --app keep
node tools/whitebox-demo/cli.mjs doctor --app keep --source frontend/app.js --test c48eed851faf
```

`apps` 应列出六应用，`list` 应列出源码及测试。**带 `--app` 的 doctor 仅校验选择，不会检查所有应用依赖、Python 或 Chromium 是否能启动**，不能替代以下实际评测。

### 6.2 执行一个真实用例

```powershell
node tools/whitebox-demo/cli.mjs run --app keep --source frontend/app.js --source backend/server.cjs --test c48eed851faf
```

预期打印 `Result: completed` 和报告路径，运行目录包含 `manifest.json`、覆盖 JSON 和 `report/index.html`。再启动工作台，确认能查看 Keep 历史结果。用例 ID 对应仓库当前固定标题；如自行改了标题，先用 `list` 重新获取 ID。

### 6.3 工具回归与应用兼容性检查

在工具目录执行：

```powershell
Push-Location tools/whitebox-demo
npm.cmd test
node rehearsal/compatibility.mjs
# 可选：需桌面，会依次弹出六应用自动化窗口
node rehearsal/compatibility.mjs --headed
Pop-Location
```

`npm test` 检查覆盖采集、映射、报告、历史、进程生命周期和自有应用接入。兼容性脚本启动六个内置应用，执行代表性用例并检查前后端覆盖、手动页面、历史报告和清理；记录及截图保存在 `.whitebox-demo/compatibility/`。这些命令会创建运行产物，不等同于执行全部业务测试。

业务测试可能揭露应用缺陷。普通 `run` 遇到用例失败时返回退出码 1，工作台保留断言错误、截图和可采集的覆盖。应通过报告区分业务断言失败与缺少依赖、覆盖采集错误等部署问题。

## 7. 数据、离线使用与更新

### 自有应用接入

统一安装脚本只准备工具和六个内置应用，不安装用户项目依赖。用户项目按 [使用说明中的接入约定](README.md#添加自有应用) 准备，通过首页“添加自有应用”或 CLI `import-app --config <JSON>` 登记。支持本机 Node JS／预构建 TS 加 source map、Python 脚本入口、同源静态前端和固定标题 Playwright 测试；不启动额外的构建服务器、数据库或多进程服务。

项目按原有相对路径复制到 `applications/.whitebox-imports/<ID>/`；普通链接、node_modules、虚拟环境、环境文件和常见运行数据目录不直接复制。根目录 node_modules 使用指向原依赖目录的链接；Python 使用工作台选定的解释器。每次运行再创建新的项目副本与数据目录，原项目不会被测试直接使用或改写。

登记信息在 `.whitebox-demo/custom-applications.json`，启动检查日志在 `.whitebox-demo/import-checks/`。这两处与导入副本应一起备份。跨机器／操作系统迁移时，应在新机器安装项目依赖并重新接入，创建适合当前平台的依赖链接和登记；原运行目录保留用于历史分析。不要复制旧机器的 node_modules 或依赖链接。

接入检查会实际运行用户代码，仅接入可信项目。检查健康接口成功不证明应用完全遵守数据目录约定；应用需自行保证通过配置的目录变量保存状态、不连接原项目数据库，Python 框架要关闭自动重载。失败会保留日志且不登记，原目录文件不覆盖。

| 位置 | 内容与保留方式 |
| --- | --- |
| `.whitebox-demo/runs/<运行 ID>/` | 自动测试数据库、源码／需求／测试快照、原始和规范化覆盖、日志、截图、trace、HTML；每次新建 |
| `.whitebox-demo/manual/<会话 ID>/` | 手动应用的独立数据和日志；停止后保留，新会话不自动恢复旧数据 |
| `.whitebox-demo/exports/` | 依据历史产物新生成的独立报告，不覆盖原报告 |
| `.whitebox-demo/compatibility/` | 六应用兼容性审计摘要与页面截图 |

工作台本身没有生产环境构建／发布步骤；安装依赖后由 Node 直接提供页面和 API。隔离实例在每次运行时构建并使用随机本机端口。

先完成依赖和浏览器下载，再进行离线授课。普通运行不需要访问 npm，但个别测试若依赖外部网络仍受网络条件影响。离线 HTML 报告可单独复制并直接打开；若希望在新机器的工作台查看完整历史，需要同时保留整个运行目录和完整仓库结构。不要在授课前清空 `.whitebox-demo`。

Playwright 浏览器通常位于当前操作系统用户的缓存中，不一定在仓库内。换系统用户、机器、操作系统或更换 Playwright 版本后，需要为实际运行服务的用户重新安装匹配版本的 Chromium。可用 `PLAYWRIGHT_BROWSERS_PATH` 自定义浏览器目录，但安装与启动时必须使用同一设置。

更新代码前先停止服务，保存本地源码、测试修改和历史产物，再合并更新。锁文件变化或 Node／平台变化后，在相应项目重新执行安装步骤；Playwright 版本变化后重新安装 Chromium。更新时保留现有数据库、测试和运行记录。

## 8. 常见部署问题

| 现象 | 检查与处理 |
| --- | --- |
| `ENOENT ... package.json` | 检查当前目录；根目录没有 npm 项目，按上文使用 `--prefix` 或进入工具／应用目录 |
| `Failed to fetch`，源码或测试目录加载失败 | 检查服务终端是否仍在运行、当前 URL 是否与终端打印一致；默认随机端口在重启后可能变化。服务恢复后点击重试；刷新会清空页面中未保存的标签和导入列表 |
| `EADDRINUSE` | 固定端口已被占用；使用已运行的工作台，或改为 `--port 4101` 并打开对应 URL |
| 403／“仅允许本地工作台地址” | 使用 `http://127.0.0.1:<终端打印端口>`，不替换 Host、不通过任意代理地址访问 |
| 缺少 `express`、`vite`、`better-sqlite3` | 在对应 TS 应用根目录安装完整依赖，包含 dev 和 optional；仅安装工具依赖不够 |
| SQLite 原生模块加载失败／Node ABI 不匹配 | 不使用其他机器或 Node 版本的 `node_modules`；在当前环境重新安装。若需编译，按安装错误补齐构建工具 |
| Playwright 提示找不到浏览器 | 在工具目录运行 `npx.cmd playwright install chromium`；确认与服务使用同一用户和浏览器缓存设置 |
| Python 找不到／无法导入 sqlite3 | 自动探测会列出尝试过的命令与原因；安装完整 Python，或在服务终端设置 `WHITEBOX_PYTHON` 为解释器路径再重启。显式指定的路径错误时不会悄悄切换解释器 |
| 有头窗口未显示在浏览网页的电脑 | 窗口属于服务所在电脑；在该电脑的桌面运行，不把有头模式当成远程视频流 |
| 手动应用链接无法打开 | 确认会话为已启动且工作台服务仍在运行，浏览器与服务在同一电脑；手动实例端口是随机的，不是固定 4100 |
| 无写权限／构建或报告失败 | 将完整仓库放在当前用户可写目录，检查磁盘空间和运行日志；保留失败产物供排查 |
| 用例 failed，但覆盖和报告正常 | 先看断言错误；课程应用允许存在业务缺陷，不以所有业务用例通过作为安装成功条件 |

优先查看工作台右栏的错误与运行目录。每用例日志通常在 `.whitebox-demo/runs/<运行 ID>/cases/<用例 ID>/server.log` 和 `playwright.log`，TS 前端构建错误可查看运行根目录的 `build-frontend.log`；手动应用日志位于会话目录的 `server.log`。

## 9. macOS／Linux 运行与持续集成

macOS/Linux 推荐使用第 3 节统一入口。手动安装时命令如下，从仓库根目录执行：

```sh
npm --prefix tools/whitebox-demo ci --include=dev --include=optional
npm --prefix applications/bookstack ci --include=dev --include=optional
npm --prefix applications/prestashop ci --include=dev --include=optional
npm --prefix applications/stackoverflow ci --include=dev --include=optional
(cd tools/whitebox-demo && npx playwright install chromium)
node tools/whitebox-demo/setup.mjs --check
node tools/whitebox-demo/cli.mjs serve --port 4100
```

Linux 缺系统库时将浏览器安装命令换为 `npx playwright install --with-deps chromium`。macOS 首次安装／执行原生依赖如提示需要编译工具，请按系统提示准备 Xcode Command Line Tools。Apple Silicon 与 Intel、Windows、Linux 的 `node_modules` 不可混用。

工具会自动发现 `python3`。若要固定解释器，在启动服务的同一 shell 设置 `export WHITEBOX_PYTHON="$(command -v python3)"`。Windows 通过 `taskkill /T` 清理进程树，macOS/Linux 使用独立进程组；生命周期测试检查停止／超时后的端口释放。随机 HTTP 端口在 20000–65535 内选择并重试占用，避开 [Fetch 的受限端口](https://fetch.spec.whatwg.org/#port-blocking)。

有头演示需要桌面显示环境。在 Linux CI／无桌面环境中，可使用虚拟显示执行检查；虚拟显示不向远程学生提供视频：

```sh
cd tools/whitebox-demo
xvfb-run --auto-servernum node rehearsal/compatibility.mjs --headed
```

`.github/workflows/whitebox-platforms.yml` 配置 Windows、macOS、Ubuntu 三平台，使用 Node 24 和 Python 3.12，执行安装检查、工具回归、六应用兼容性及自有应用有头检查，并保存各平台产物。Linux 使用虚拟显示。工作流支持路径变化触发和手动触发；各平台验证状态以对应的 CI 运行结果为准。
