[English](TESTING.en.md) | **简体中文**

# dsh-apr 验证记录

日期：2026-12-23（UTC+8）。环境：Windows 11、Node.js v24.15.0、Python 3.13.9、APR v0.1.0、已安装的 DSH 包 @deepseek-ai/dsh 0.3.0-rc.3（Desktop 2.0.29-next）。

## 1. 静态检查与契约测试

- node --check index.js、lib/actions.js、lib/tools.js：通过。
- npm test：10 个 Node 测试全部通过。使用 Node 内置测试运行器与假 apr 可执行文件，覆盖：
  - status 摘要（暂停门、任务计数、并发、Supervisor/Host 状态）；
  - report 摘要（有效产出、reported/estimated 用量分离、观测峰值、关键路径、可选完整性）；
  - verify 成功与损坏 blob 失败（ok=false）；
  - submit 临时任务文件处理、JSON 校验、缺字段与跳过项；
  - control 的 init/pause/resume/stop 及未知 action 拒绝；
  - 有界 run_epoch 摘要与失败结果；
  - 缺失 configPath 时清晰失败且不启动 CLI；
  - 六个唯一命名的工具定义、render 回调、apply() 通过 ctx.inject(['tools']) 注册；
  - 输出截断有界且明确标明省略字符数。

## 2. 真实 APR 集成（六个工具全部覆盖）

使用真实安装的 apr CLI 对一次性 APR runtime 执行 tests/real-apr.integration.mjs（临时 runtime_dir、Mock Echo 应用；不接触任何生产 runtime）：

- init 前 status 返回 initialized=false 并给出操作提示；
- apr_control init 完成初始化；
- apr_submit 创建 2 个任务；相同提交再次执行返回 existing=2（幂等）；
- apr_control pause → status 显示已暂停；resume 清除暂停；
- apr_run_epoch（max_seconds=15、exit_when_idle=true）claimed=2、succeeded=2、remaining_active=0、wall_ms=295；
- 之后 status 显示 succeeded=2、artifact versions=2；
- report 显示 submissions=0、versions=2、reported 用量 rows=2 tokens=60、integrity ok=true；
- verify 返回 OK，检查 2 个 blob；
- stop 成功写入停止请求（当时没有 Supervisor 在运行）。

## 3. 全新 profile 安装与 DSH 启动

在全新临时 HOME/DSH_HOME 中，用默认 headless 模板初始化 profile 后执行（直接调用 CLI 时 PATH 中没有 pnpm，测试通过临时 pnpm.cmd shim 调用 DSH 自带的 pnpm 11.28.5）：

- dsh plugin --profile headless add D:/dsh-apr 退出码 0；profile package.json 增加依赖 dsh-apr（link）并把 dsh-apr 加入 bundles；
- 另一个临时 profile 中 dsh plugin --profile headless add github:Lloydly007/dsh-apr 退出码 0；pnpm 从 GitHub 下载安装 dsh-apr 0.1.0 并加入 bundle 列表；
- 第三个临时 profile 中 dsh plugin --profile headless add https://github.com/Lloydly007/dsh-apr/releases/download/v0.1.0/dsh-apr-0.1.0.tgz 退出码 0，验证预构建 Release tarball 可安装；
- dsh --profile headless --dump-config 显示插入的 dsh-apr 行与默认配置（aprCommand=apr、aprArgsPrefix=[]、configPath=''、maxOutputChars=12000）；
- dsh --profile headless --json ... 成功启动 Host 并创建 session，走到模型调用后因预期的 MISSING_CREDENTIAL 退出（未配置或复制任何凭据）；未观察到插件加载/启动错误。

这些检查证明了什么、没有证明什么：

- 已证明：bundle 可通过 DSH 插件命令安装、出现在组合配置中、导出 icon/locales，不阻塞 Host 启动；通过直接调用已注册定义的处理函数与 actions，工具执行逻辑已在真实 APR 上跑通。
- 未证明：在已配置模型会话中由模型实际发起的工具调用（需要用户自己的模型凭据）、DSH UI 中图标/详情/展示的视觉呈现（未做浏览器验收，仅核对了元数据与 PNG 字节）、在 0.3.0-rc.3 以外 DSH 版本上的行为。
- 以上验证未修改当前用户使用的 DSH Desktop profile。

## 4. 包与展示资源

- 使用 npm pack --dry-run 核对打包文件清单。
- locale/en.json 与 locale/zh.json 含 meta.title 与 meta.description；导出 ./locale/*.json。
- assets/icon-180.png 为 scripts/make_icon.py 生成的原创图标；PNG 180x180、15,105 字节，小于 DSH 256 KiB 图标上限；导出为 ./icon。
- 本插件无客户端 UI（host-only bundle），因此没有浏览器 slot 验证项。

## 5. GitHub CI

- 仓库 CI 工作流（.github/workflows/ci.yml）在 Linux + Node 24 上执行语法检查、npm test 与 npm pack --dry-run。
- 首次运行（提交 3f5dc69）已完成并成功。
