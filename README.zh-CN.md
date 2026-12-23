# dsh-apr

DeepSeek Harness（DSH）插件：在 DSH 中操作已配置的本地 **Agent Production Runtime（APR）** 运行时。

这是纯 Host 插件包（无前端 UI），注册六个工具，作为已安装 apr CLI 的薄而受控的桥接层。插件本身不实现调度器、不直接写 APR 的 SQLite 数据库，也不把 APR 生产状态复制到 DSH 会话。

## 提供的工具

| 工具 | 作用 |
|---|---|
| apr_status | 只读查看配置运行时的暂停门、任务计数、最近并发采样、Supervisor 与 Host 状态。 |
| apr_report | 只读汇总任务、有效提交、重试/返工、Token 来源、并发口径、关键路径与可选完整性结果。 |
| apr_verify | 只读校验 SQLite、不可变元数据绑定和 CAS blob 哈希。 |
| apr_submit | 通过 apr submit 提交一个任务对象或 1-50 个任务数组；按 dedup_key 幂等，跳过项会给出原因。 |
| apr_control | 执行 init、pause、resume、stop。stop 请求运行中的 Supervisor 排空后退出；无 Supervisor 时不会停止任何 Host。 |
| apr_run_epoch | 通过 apr run 运行一个有界前台 Host epoch（1-120 秒，默认 15 秒；默认空闲退出）。 |

## 环境要求

- DSH 0.3.x（engines.dsh: ^0.3.0-rc.3；在 0.3.0-rc.3 上构建与验证）。
- Node.js 22+（DSH 自带运行时）。
- 已安装 APR 核心，使 apr 命令可用：

~~~powershell
python -m pip install "agent-production-runtime @ git+https://github.com/Lloydly007/agent-production-runtime.git"
apr --version
~~~

- 一份 APR JSON 配置文件，其 runtime_dir 独立于 DSH 和你不打算操作的其他运行目录。

## 安装

~~~powershell
dsh plugin --profile desktop add github:Lloydly007/dsh-apr
~~~

请把 desktop 换成你实际使用的 profile 名。仓库无 npm 运行时依赖、无原生构建、无 install 脚本。安装后 Bundle 默认在该 profile 启用；本插件纯 Host，不会加载浏览器 UI。

## 配置

在 profile 的 cordis.patch.yml 中给 dsh-apr 行设置 configPath（或通过你管理插件行配置的方式）：

~~~yaml
- id: dsh-apr
  config:
    configPath: D:/APR/examples/configs/kb_mock.json
~~~

完整字段：

~~~yaml
- id: dsh-apr
  config:
    configPath: D:/APR/examples/configs/kb_mock.json
    aprCommand: apr
    aprArgsPrefix: []
    maxOutputChars: 12000
~~~

- configPath：必填；APR JSON 配置路径（绝对路径，或相对 Host 工作目录）。
- aprCommand：启动命令（默认 apr）。不在 PATH 时写完整可执行文件路径，或设为 python 并设 aprArgsPrefix 为 ["-m", "apr"]。
- maxOutputChars：输出上限（1000-50000，默认 12000），截断会明确标出省略字符数。
- 模型工具参数不能覆盖 configPath；所有工具只操作这里配置的运行时。

如果 profile 不热重载插件行配置，修改后请重启/重载 profile。

## 使用

直接用工具名让 Agent 调用，例如：

- “用 apr_status 查看配置的 APR 运行时是否暂停、当前有哪些任务。”
- “用 apr_verify 校验并报告损坏或缺失的 blob。”
- “用 apr_submit 提交这个任务：{"dedup_key":"demo:1","task_type":"echo","role":"worker","input":{"value":1}}”
- “用 apr_run_epoch，max_seconds=10、exit_when_idle=true 跑一轮并汇总结果。”
- “使用 apr_control action=pause，reason=maintenance。”

apr_submit 的 tasks_json 是 JSON 字符串；每个任务至少需要 dedup_key、task_type、role，可选 input、backend、priority、depends_on、input_artifacts、max_attempts、timeout_ms、budget_key、estimated_tokens、is_rework。APR 的角色/WIP 限制照常生效；被跳过的任务会让工具返回 ok=false 并列出原因。

长期生产请在 DSH 之外用独立进程/服务运行 apr supervise。apr_run_epoch 有意限制为短时有界调用，不是守护进程管理器。

## 安全与限制

- 只调用固定子命令，不经过 Shell；以参数数组启动：apr --config <configPath> <status|report|verify|submit|run|pause|resume|stop|init>。
- 插件不直接写 APR 数据库/成果，不保存凭据，不主动访问网络；实际写操作只由 apr CLI 执行。
- apr 子进程继承 DSH Host 的进程环境与当前 OS 用户权限；APR 及其 Worker 不是 OS 沙箱，请自行配置隔离与权限。
- apr_run_epoch 最长 120 秒；中止工具调用会向 apr CLI 发 SIGTERM，APR 的租约与 outbox 恢复会在下次运行时处理被中断的 epoch；插件自身不保证完整进程树清理。
- stop 只请求运行中的 Supervisor 优雅停止，不负责启动或管理 Supervisor。
- 不提供侧栏、面板或浏览器 UI；没有处理账号、Token、API Key。

## 开发与测试

~~~powershell
cd D:/dsh-apr
node --check index.js
node --check lib/actions.js
node --check lib/tools.js
npm test
~~~

测试用 Node 内置测试运行器和假的 apr 可执行文件覆盖工具契约；另可针对真实 APR 配置做可选集成检查。详见 TESTING.md（说明已验证/未验证项：已做假 CLI 契约、真实 APR CLI 集成与干净 profile 安装；模型驱动的 DSH 会话内调用需用户配置模型凭据，不在本仓库宣称已完成的范围内）。

## 许可证

MIT。无第三方代码/美术；图标为 scripts/make_icon.py 生成的原创作品。
