# 软件测试课程应用

[English](README.md) | [简体中文](README_cn.md)

本仓库提供六个用于黑盒与白盒测试练习的应用，各应用可独立配置和启动。需求文档位于各应用的 `requirements/` 目录。实现中可能包含业务逻辑缺陷，供同学设计测试并发现问题。

本地白盒测试工作台的安装和使用方法见 [安装与部署指南](tools/whitebox-demo/DEPLOYMENT.md) 和 [工具使用说明](tools/whitebox-demo/README.md)，包括六应用接入、自动覆盖采集、有头演示和独立手动测试会话。

工作台也支持通过“添加自有应用”接入本机的单服务 Node.js 或 Python 项目。启动、依赖和数据隔离要求见工具使用说明。

| 应用 | 目录 | 环境依赖 | 首次准备 |
| --- | --- | --- | --- |
| 12306 | `applications/12306` | 完整 Python 3.8+，包含 SQLite | 无需第三方 Python 包 |
| BookStack | `applications/bookstack` | Node.js 22.12+ 和 npm | 在应用目录执行 `npm ci --include=dev --include=optional` |
| Ctrip | `applications/ctrip` | 完整 Python 3.8+，包含 SQLite | 无需第三方 Python 包 |
| Keep | `applications/keep` | Node.js 18+ | 无第三方依赖 |
| PrestaShop | `applications/prestashop` | Node.js 22.12+ 和 npm | 在应用目录执行 `npm ci --include=dev --include=optional` |
| Stack Overflow | `applications/stackoverflow` | Node.js 22.12+ 和 npm | 在应用目录执行 `npm ci --include=dev --include=optional` |

课堂环境可统一使用 Node.js 24.x 和 Python 3.12+。如果 Windows PowerShell 的执行策略阻止运行 `npm`，请使用 `npm.cmd`。SQLite 原生依赖应在实际使用的操作系统上安装，不要复制其他机器的 `node_modules`。如果没有适用的预编译原生模块，npm 可能需要 Python 和 C/C++ 构建工具，请根据安装错误提示准备环境。

## 课堂任务：探索能够揭露缺陷的测试

### 任务要求

- 将本仓库 Fork 到自己的 GitHub 账号，克隆 Fork 后，为团队提交创建分支。
- 查看下方分组，启动分配给本组的 Web 应用。
- 运用课堂学习的黑盒与白盒测试方法，探索能够揭露缺陷的测试用例。
- 为分配的应用找到至少一个有效测试后，可以继续探索仓库中的其他应用。

### 有效测试标准

测试用例需同时满足以下三项条件：

- **符合需求**：测试应在已有需求范围内，不针对未规定的功能提出要求。
- **具有差异**：测试不应重复已有测试用例。
- **能够揭露缺陷**：测试应能稳定揭示参考系统与目标实现之间的行为不一致。

### 提交与加分

- **提交方式**：以团队为单位，通过 Pull Request（PR）提交可复现的测试。每个测试应明确说明复现步骤、预期行为和实际行为。
- **加分规则**：每个有效测试加 0.5 分，每组累计最多加 3 分。
- **截止时间**：2026 年 12 月 3 日 24:00，北京时间（Asia/Shanghai，UTC+8），即 12 月 4 日 00:00。

### 提交位置与 PR 格式

所有提交放在 `applications/<app>/test/team-<ID>/` 下，使用下方分组表中的两位数团队编号，例如 `team-04`。测试文档、可选自动化脚本和证据材料均放在本组目录内。

各应用的 `test/baseline/` 目录提供已有测试、辅助函数和 fixture。判断测试是否增加覆盖时，应阅读这些代码。单独执行这些测试需要配置 Playwright，不属于应用启动过程。请勿修改基线文件。

目录示例（文件名仅用于说明格式，不代表必须提交的测试数量）：

```text
applications/bookstack/test/team-14/
├── README.md
├── black-box-01.md
├── white-box-01.md
└── assets/
    └── actual-result.png
```

团队 `README.md` 应列出组员，并链接到提交的测试用例。每个测试用一份 Markdown 文档说明：

- **测试方法与设计依据**：说明采用黑盒还是白盒方法，以及如何选择输入。白盒测试需指出相关源文件和条件、分支或路径。
- **需求依据**：列出适用的需求 ID。
- **与已有测试的区别**：说明增加了哪些行为、输入组合或路径的覆盖。
- **前置条件与复现步骤**：包含必要的环境准备和测试数据，使助教能够复现失败。
- **预期行为与实际行为**：说明差异，并给出参考系统预期行为的依据。
- **证据**：提供相关截图、日志或自动化脚本。脚本需注明依赖和准确的运行命令。

PR 标题使用以下格式：

```text
[BookStack][Team 14] Add fault-revealing tests
```

按实际情况替换应用名称和团队编号。PR 描述应链接到测试文档，并简要概述发现的问题。

将提交分支推送到自己的 Fork，再向 `code-philia/CS3604-software-testing` 仓库的 `main` 分支发起 PR。

请针对提供的实现提交测试，不要修改应用源码或修复缺陷。不要修改其他团队的提交文件，也不要提交生成的依赖、构建产物或运行时数据库。探索其他应用时，仍使用本组编号，提交到该应用的 `test/team-<ID>/` 目录。

## 团队分配

每个 CS3604 团队分配一个主要测试应用。共 22 组、60 位同学，分配兼顾组数和人数，并为难度较高的应用安排略多人数。团队编号沿用 CS3604 名单；表中用户名为各组组长的网站用户名。提交目录统一使用两位数团队编号。

| 应用 | 分配团队（编号与网站用户名） | 组数 | 人数 |
| --- | --- | ---: | ---: |
| 12306 | 01 (Jessica), 02 (wyy), 04 (cuzz1), 05 (YAH) | 4 | 11 |
| BookStack | 14 (orangeade), 15 (Yishu), 16 (30778) | 3 | 9 |
| Ctrip | 06 (Huybl-art), 07 (Moir_HH), 08 (faker), 19 (DropNannnn) | 4 | 11 |
| Keep | 17 (CClaud), 18 (Dyd-true), 20 (yunwan) | 3 | 9 |
| PrestaShop | 09 (Lawrenclia), 10 (JunhaoMeng), 11 (Rico), 22 (lynnx) | 4 | 10 |
| Stack Overflow | 03 (51T), 12 (Vermilion), 13 (chenyi), 21 (Anahes37) | 4 | 10 |

## 启动应用

以 BookStack 为例，进入 `applications/bookstack`，按上表准备依赖后运行：

Windows PowerShell：

```powershell
.\start.bat
```

Windows 命令提示符：

```bat
start.bat
```

Linux / macOS：

```sh
sh start.sh
```

其他五个应用使用相同命令，在各自的应用目录执行即可。`sh deploy.sh` 调用同一启动器。使用 `sh start.sh` 不需要为脚本设置可执行权限。

启动器会检查依赖；缺失时退出并给出说明，不会自动下载或安装依赖。BookStack、PrestaShop 和 Stack Overflow 会在启动前构建前后端，请等待构建完成。

启动器默认在 **3000–3999** 范围内查找空闲端口。请打开终端实际打印的 URL，不要默认使用 3000 端口。六个应用可以同时运行。修改端口查找范围的示例：

```powershell
.\start.bat --port auto --port-range 4100-4199
```

```sh
sh start.sh --port auto --port-range 4100-4199
```

其他选项包括：用 `--port 4108` 指定固定端口；用 `--host 0.0.0.0` 允许局域网内其他机器访问；用 `--check-deps` 只检查依赖而不启动应用。命令行选项优先于 `PORT`、`PORT_RANGE` 和 `HOST` 环境变量，默认监听地址为 `127.0.0.1`。这些选项属于应用启动器，白盒工作台的启动选项见部署指南。

按 Ctrl+C 正常停止应用。启动器能够捕获的配置错误、构建失败和异常退出会输出适用于当前操作系统的手动启动命令。如果终端被强行关闭、启动器被终止或机器断电，脚本可能无法输出这些说明。

## 需求与数据

各应用的需求入口为 `requirements/requirements.yaml`。复现场景前，应按需求准备账号、业务对象和页面状态；可参考 `test/baseline/` 中的辅助函数与 fixture。测试数据应便于识别，并记录复现失败所需的准备步骤。

参考资源保留在原目录。应用代码负责初始化起始数据；使用过程中生成的数据库和状态文件不纳入 Git，启动器不会清空已有数据。重启应用不代表数据库已恢复为干净状态。

白盒工作台的操作方法见 [工具使用说明](tools/whitebox-demo/README.md) 和 [安装与部署指南](tools/whitebox-demo/DEPLOYMENT.md)。
