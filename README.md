[English](README.en.md) | **简体中文**

# dsh-apr

**在 DeepSeek Harness（DSH）中操作 APR（Agent Production Runtime）——正式定位为「滚动调度 Headless Agent 运行时」——的 Host 操作入口。**

[![CI](https://github.com/Lloydly007/dsh-apr/actions/workflows/ci.yml/badge.svg)](https://github.com/Lloydly007/dsh-apr/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Lloydly007/dsh-apr)](https://github.com/Lloydly007/dsh-apr/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.3.x-4D6BFE.svg)](https://github.com/Lloydly007/dsh-apr)
[![APR](https://img.shields.io/badge/APR-v0.1.0-0f766e.svg)](https://github.com/Lloydly007/agent-production-runtime)

dsh-apr 把 APR 暴露成 DSH 里的六个工具。APR 的正式产品定位是**滚动调度 Headless Agent 运行时**：由持久控制面滚动调度无界面的 Headless Worker，外部 Supervisor 接续有界 Host epoch。本插件是这个运行时的 DSH 操作入口，**不是调度器，也不是 Headless Worker**：它不重写调度逻辑，不直接读写 APR 的 SQLite 数据库，也不把生产状态复制进 DSH 会话；它只是启动已安装的 apr CLI，把固定子命令的参数和精简摘要交回给 Agent。

> 产品定位关系：滚动补位、多 epoch 接续和 Headless 后端都在 APR 核心中；长期滚动运行由外部 apr supervise 驱动。dsh-apr 只负责让你在 DSH 会话中查看、提交和控制该运行时。

> 一句话：**调度与状态归 APR，交互与摘要归 DSH。**

## 目录

- [为什么是薄插件](#为什么是薄插件)
- [工作原理](#工作原理)
- [一分钟上手](#一分钟上手)
- [六个工具](#六个工具)
- [配置](#配置)
- [安装](#安装)
- [使用示例](#使用示例)
- [安全边界与已知限制](#安全边界与已知限制)
- [故障排查](#故障排查)
- [开发与验证](#开发与验证)
- [许可证](#许可证)

## 为什么是薄插件

- **生产状态独立于宿主会话**：APR 的 SQLite、CAS、outbox 与 Supervisor 继续由独立进程管理；DSH 重启、会话切换或卸载插件不会带走生产状态。
- **跨后端复用**：APR 自带 Mock、Process、DSHHeadless 等后端；插件不绑定某一种模型或 Agent。
- **最小权限面**：固定子命令、参数数组启动、不经过 Shell；没有账号、Token、密钥搬运逻辑。
- **可控的会话体验**：长生产用外部 apr supervise；会话里只做查询、提交、暂停/恢复、有界 epoch 与完整性检查。

它**不负责**：启动或守护 APR Supervisor、安装 APR 核心、配置模型凭据、直接修改任务数据库、提供浏览器面板，也不代替 APR 的 Headless 后端执行模型任务。

## 工作原理

~~~mermaid
flowchart LR
  User["你在 DSH 会话中"] --> Tools["六个 apr_* 工具"]
  subgraph DSHHost["DSH Host（纯 Host bundle）"]
    Tools
  end
  Tools -->|"spawn 参数数组，无 Shell"| CLI["apr CLI"]
  CLI --> RT["APR Runtime 目录<br/>SQLite / CAS / outbox / state"]
  External["外部 apr supervise / Host 进程"] --> RT
  RT --> Workers["Worker / Backend"]
~~~

插件只通过 apr --config <configPath> <固定子命令> 与运行时交互；输出被归约为摘要并受 maxOutputChars 限制。需要原始 JSON 时，在终端运行 apr report --json 或 apr status。

## 一分钟上手

1. 安装 APR 核心，确认 apr 命令可用：

~~~powershell
python -m pip install "agent-production-runtime @ git+https://github.com/Lloydly007/agent-production-runtime.git"
apr --version
~~~

2. 安装本插件（选你实际使用的 profile，例如 desktop）：

~~~powershell
dsh plugin --profile desktop add github:Lloydly007/dsh-apr
~~~

3. 在 profile 的 cordis.patch.yml 中给 dsh-apr 行配置 APR 配置路径：

~~~yaml
- id: dsh-apr
  config:
    configPath: D:/APR/examples/configs/kb_mock.json
~~~

4. 在 DSH 里直接说：

~~~text
用 apr_status 看一下当前 APR 运行时的状态。
~~~

> configPath 应指向一个独立于生产用途的 APR 配置。不要拿你不想被 Agent 操作的生产 runtime 做试验。

## 六个工具

| 工具 | 读/写 | 作用 |
|---|---|---|
| apr_status | 只读 | 暂停门、任务计数、最近并发采样、Supervisor 与 Host 状态。 |
| apr_report | 只读 | 任务、有效提交、重试/返工、用量来源、并发口径、关键路径与可选完整性摘要。 |
| apr_verify | 只读 | 校验 SQLite、元数据绑定和 CAS blob 哈希；失败时返回 ok=false。 |
| apr_submit | 经 CLI 写入 | 通过 apr submit --file 提交 1 个或 1–50 个任务；按 dedup_key 幂等，跳过项附原因。 |
| apr_control | 经 CLI 写入 | init / pause / resume / stop；stop 仅请求运行中的 Supervisor 排空退出。 |
| apr_run_epoch | 经 CLI 写入 | 运行一次有界前台 Host epoch（max_seconds 1–120，默认 15；默认空闲退出）。 |

所有工具都只返回 { ok, text } 两个字段；text 已截断并标明省略字符数。

## 配置

在 profile 的 cordis.patch.yml 中覆盖 dsh-apr 行的 config（覆盖会替换该行 config，但未写字段会使用插件内默认值）：

~~~yaml
- id: dsh-apr
  config:
    configPath: D:/APR/examples/configs/kb_mock.json
    aprCommand: apr
    aprArgsPrefix: []
    maxOutputChars: 12000
~~~

| 字段 | 必填 | 默认 | 说明 |
|---|---|---|---|
| configPath | 是 | 空 | APR JSON 配置路径（绝对路径，或相对 DSH Host 工作目录）。所有工具只操作这个配置。 |
| aprCommand | 否 | apr | 启动的可执行文件。不在 DSH PATH 中时写完整路径。 |
| aprArgsPrefix | 否 | [] | 放在 --config 之前的参数，例如用 Python 模块方式时设为 aprCommand: python、aprArgsPrefix: ["-m", "apr"]。 |
| maxOutputChars | 否 | 12000 | 单次工具输出上限，范围 1000–50000。 |

模型工具参数不能覆盖 configPath。修改配置后，如果当前 DSH 不热重载插件行配置，请重启或重载 profile。

## 安装

**从 GitHub 源码安装（已验证）：**

~~~powershell
dsh plugin --profile desktop add github:Lloydly007/dsh-apr
~~~

**安装 Release 预构建包（已验证）：**

~~~powershell
dsh plugin --profile desktop add https://github.com/Lloydly007/dsh-apr/releases/download/v0.1.0/dsh-apr-0.1.0.tgz
~~~

说明：

- 仓库无 npm 运行时依赖、无原生模块、无 install 脚本；Host-only，不需要构建。
- 支持 DSH 0.3.x（engines.dsh 为 ^0.3.0-rc.3；目前实际验证版本为 0.3.0-rc.3），Node.js 22+。
- 未发布到 npm；GitHub 源码与 Release tarball 是当前安装方式。
- 若想先本地试用，可把本地目录直接加进 profile：dsh plugin --profile desktop add D:/dsh-apr。

## 使用示例

**查看状态、报告、完整性：**

~~~text
用 apr_status 汇总当前运行时的暂停状态和任务计数。
用 apr_report 给出报告摘要，如果只是快速查看可以关闭完整性检查。
用 apr_verify 检查数据库和 blob；如果有问题请列出。
~~~

**提交任务：** apr_submit 的 tasks_json 是 JSON 字符串；支持单任务或 1–50 个任务的数组：

~~~json
[
  {
    "dedup_key": "demo:1",
    "task_type": "echo",
    "role": "worker",
    "backend": "mock",
    "input": { "value": 1, "logical_key": "demo:1", "delay_ms": 15 }
  }
]
~~~

必填字段：dedup_key、task_type、role；可选字段：input（对象）、backend、priority、depends_on、input_artifacts、max_attempts、timeout_ms、budget_key、estimated_tokens、is_rework。实际 task_type 与 input 结构由你的 APR Application 决定；示例见 examples/tasks.example.json。

**控制与有界运行：**

~~~text
用 apr_control action=pause reason=maintenance 暂停。
用 apr_control action=resume 恢复。
用 apr_run_epoch max_seconds=15 exit_when_idle=true 跑一轮并汇总。
用 apr_control action=stop reason=maintenance 请求 Supervisor 停止（需要外部 Supervisor 在运行）。
~~~

对于长期生产，在 DSH 外部运行 apr supervise，让 Supervisor 持续驱动有界 Host epoch 和滚动补位；不要让会话里的 apr_run_epoch 变成长期守护进程。插件只负责观察和控制这套运行时。

## 安全边界与已知限制

- 只调用固定子命令，使用 spawn 参数数组，不经过 Shell，不接受模型传入任意命令行参数。
- 插件本身不直接写 APR 数据库/成果，不保存凭据，不主动访问网络；所有状态写入由已安装的 apr CLI 完成。
- apr 子进程继承 DSH Host 的环境变量与 OS 用户权限。APR 及其 Worker 不是 OS 沙箱；不要把不受信任的代码交给未隔离的 ProcessBackend。
- apr_run_epoch 最长 120 秒，会阻塞该工具调用；中止工具调用会向 CLI 进程发送 SIGTERM。租约/outbox 机制会在下次运行时处理中断，但插件本身不保证完整进程树清理。
- stop 只请求运行中的 Supervisor 排空后退出；无 Supervisor 时只产生请求文件，不会停止任何正在前台运行的 apr run。
- 只提供 Host 工具，无浏览器 UI、侧栏或客户端 bundle；没有 UI 截图。
- 未验证：模型驱动的 DSH 会话内实际工具调用、DSH UI 视觉呈现、DSH 0.3.0-rc.3 之外的版本。详见 [开发与验证](TESTING.md) 或 [English verification](TESTING.en.md)。
- 当前为 v0.1.0 初始版本；APR 的正式定位是滚动调度 Headless Agent 运行时，但真实 Headless 模型端到端与长期滚动验证尚待完成，目前是参考实现/可运行 MVP，不适合直接宣称多机高可用生产基础设施。

## 故障排查

| 现象 | 处理 |
|---|---|
| APR configPath is not configured for dsh-apr | 在 profile 的 cordis.patch.yml 中给 dsh-apr 行设置 configPath；模型工具参数不能设置它。 |
| Cannot start APR CLI / ENOENT | 先在启动 DSH 的环境里确认 apr --version 可用；或在插件 config 中设置 aprCommand 完整路径，或 aprCommand: python 加 aprArgsPrefix: ["-m", "apr"]。 |
| APR command failed / 退出码非 0 | 用工具返回的错误摘要定位；必要时在终端用同一 configPath 运行 apr status 或 apr report --json 查看完整错误。 |
| 报告没有 Integrity 段 | apr_report 的 include_integrity 默认 true；若传了 false 则跳过完整性段，可单独运行 apr_verify。 |
| 插件未加载/版本被拒绝 | 确认 DSH 为 0.3.x（engines.dsh 为 ^0.3.0-rc.3），并检查 profile 的 bundle 列表与 cordis.patch.yml。当前未在 DSH UI 上验证所有版本的展示。 |
| stop 没有停止当前任务 | stop 只针对外部 Supervisor；前台 apr_run_epoch 由 max_seconds 或中止信号结束。 |

## 开发与验证

~~~powershell
git clone https://github.com/Lloydly007/dsh-apr.git
cd dsh-apr
npm test
npm pack --dry-run
~~~

- 10 个 Node 契约测试全部通过（假 apr CLI 覆盖六个工具、错误路径、提交校验、截断与注册）。
- 六个工具已对真实、临时的 APR runtime 跑通：init、提交 2 个任务、幂等重提交、pause/resume、有界 epoch、report、verify、stop。
- 在全新临时 HOME/DSH_HOME 中验证了源码 GitHub 安装和 Release tarball 安装；--dump-config 与 headless 启动无插件加载错误，启动到模型调用阶段后按预期因无凭据返回 MISSING_CREDENTIAL。
- 当前 CI 工作流：Linux + Node 24 跑语法检查、契约测试与 npm pack --dry-run。
- 完整记录与未验证项：[TESTING.md](TESTING.md)（English: [TESTING.en.md](TESTING.en.md)）。真实 APR 集成脚本：tests/real-apr.integration.mjs。

## 相关项目

- APR 核心：https://github.com/Lloydly007/agent-production-runtime
- APR 最终验收报告：https://github.com/Lloydly007/agent-production-runtime/blob/main/AI%20Agent%E7%94%9F%E4%BA%A7%E8%BF%90%E8%A1%8C%E6%A1%86%E6%9E%B6%E2%80%94%E2%80%94%E6%9E%B6%E6%9E%84%E6%8F%90%E7%82%BC%E4%B8%8E%E5%B7%A5%E7%A8%8B%E9%AA%8C%E6%94%B6%E6%8A%A5%E5%91%8A.md
- 本插件的 Release：https://github.com/Lloydly007/dsh-apr/releases

## 许可证

MIT。无第三方代码或美术资源；图标为 scripts/make_icon.py 生成的原创作品。
