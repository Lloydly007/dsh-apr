**English** | [简体中文](README.md)

# dsh-apr

**A host-only DeepSeek Harness (DSH) operator entry for APR (Agent Production Runtime), officially positioned as a rolling-scheduled Headless Agent runtime.**

[![CI](https://github.com/Lloydly007/dsh-apr/actions/workflows/ci.yml/badge.svg)](https://github.com/Lloydly007/dsh-apr/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Lloydly007/dsh-apr)](https://github.com/Lloydly007/dsh-apr/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.3.x-4D6BFE.svg)](https://github.com/Lloydly007/dsh-apr)
[![APR](https://img.shields.io/badge/APR-v0.1.0-0f766e.svg)](https://github.com/Lloydly007/agent-production-runtime)

dsh-apr exposes APR as six tools inside DSH. APR's official product positioning is a **rolling-scheduled Headless Agent runtime**: a durable control plane keeps scheduling non-interactive Headless workers and an external Supervisor runs successive bounded Host epochs. This plugin is the DSH operator entry for that runtime, **not the scheduler and not a Headless worker**: it does not reimplement scheduling, open APR's SQLite database directly, or copy production state into DSH sessions. It launches the installed apr CLI with fixed subcommands and returns compact summaries to the agent.

> Positioning note: rolling refill, multi-epoch continuation and Headless backends live in APR core. Long-running rolling production is driven by external apr supervise. dsh-apr only lets you inspect, submit to and control that runtime from a DSH session.

> In one line: **APR owns scheduling and state; DSH owns interaction and summaries.**

## Contents

- [Why a thin plugin](#why-a-thin-plugin)
- [How it works](#how-it-works)
- [Quick start](#quick-start)
- [The six tools](#the-six-tools)
- [Configuration](#configuration)
- [Install](#install)
- [Usage examples](#usage-examples)
- [Safety and known limits](#safety-and-known-limits)
- [Troubleshooting](#troubleshooting)
- [Development and verification](#development-and-verification)
- [License](#license)

## Why a thin plugin

- **Production state outlives the host session.** APR's SQLite state, CAS artifacts, outbox and Supervisor stay under APR's own processes. Restarting DSH, switching sessions, or removing this plugin does not remove production state.
- **Reusable across backends.** APR ships Mock, Process and DSHHeadless backends; this plugin is not tied to a model provider or agent.
- **Small permission surface.** Fixed subcommands are launched with an argument array, never through a shell. There is no credential or token handling.
- **Controlled session interaction.** Run long-lived production with apr supervise outside DSH. Inside DSH, use read-only summaries, bounded submissions, pause/resume, one bounded epoch, and integrity checks.

It does **not**: start or supervise APR, install APR core, configure model credentials, edit task rows directly, provide a browser panel, or execute model tasks in place of APR's Headless backend.

## How it works

~~~mermaid
flowchart LR
  User["You in a DSH session"] --> Tools["six apr_* tools"]
  subgraph DSHHost["DSH Host (host-only bundle)"]
    Tools
  end
  Tools -->|"spawn argument array, no shell"| CLI["apr CLI"]
  CLI --> RT["APR runtime directory<br/>SQLite / CAS / outbox / state"]
  External["external apr supervise / Host process"] --> RT
  RT --> Workers["Workers / Backends"]
~~~

The plugin only runs apr --config <configPath> <fixed subcommand>. Outputs are reduced to summaries capped by maxOutputChars. For raw JSON, run apr report --json or apr status in a terminal.

## Quick start

1. Install APR core and make sure the apr command is available:

~~~powershell
python -m pip install "agent-production-runtime @ git+https://github.com/Lloydly007/agent-production-runtime.git"
apr --version
~~~

2. Install this plugin into the profile you actually use (for example desktop):

~~~powershell
dsh plugin --profile desktop add github:Lloydly007/dsh-apr
~~~

3. Point the dsh-apr row at an APR config in the profile's cordis.patch.yml:

~~~yaml
- id: dsh-apr
  config:
    configPath: D:/APR/examples/configs/kb_mock.json
~~~

4. Ask inside DSH:

~~~text
Use apr_status to summarize the current APR runtime.
~~~

> Use a configPath for a runtime you intend to operate. Do not point the plugin at production state you do not want an agent to control.

## The six tools

| Tool | Access | What it does |
|---|---|---|
| apr_status | read-only | Pause gate, task counts, latest concurrency sample, Supervisor and Host state. |
| apr_report | read-only | Tasks, effective submissions, retries/rework, usage sources, concurrency measures, critical path and optional integrity summary. |
| apr_verify | read-only | Checks SQLite, metadata bindings and CAS blob hashes; returns ok=false on failure. |
| apr_submit | writes via CLI | Submits 1-50 tasks through apr submit --file; idempotent by dedup_key; skipped items include reasons. |
| apr_control | writes via CLI | init, pause, resume or stop; stop only asks a running Supervisor to drain and exit. |
| apr_run_epoch | writes via CLI | Runs one bounded foreground Host epoch (max_seconds 1-120, default 15; exit when idle by default). |

Every tool returns only { ok, text }; text is truncated with an explicit count of omitted characters.

## Configuration

Override the dsh-apr row config in the profile's cordis.patch.yml (an override replaces the row's config; omitted fields fall back to the plugin defaults):

~~~yaml
- id: dsh-apr
  config:
    configPath: D:/APR/examples/configs/kb_mock.json
    aprCommand: apr
    aprArgsPrefix: []
    maxOutputChars: 12000
~~~

| Field | Required | Default | Meaning |
|---|---|---|---|
| configPath | yes | empty | APR JSON config path, absolute or relative to the DSH Host working directory. Every tool operates on this config only. |
| aprCommand | no | apr | Executable to launch. Use a full path when apr is not on DSH's PATH. |
| aprArgsPrefix | no | [] | Arguments placed before --config, e.g. aprCommand: python with aprArgsPrefix: ["-m", "apr"]. |
| maxOutputChars | no | 12000 | Per-call output cap, 1000-50000. |

Model tool arguments cannot override configPath. Restart or reload the profile if your DSH setup does not hot-reload plugin row config.

## Install

**From GitHub source (verified):**

~~~powershell
dsh plugin --profile desktop add github:Lloydly007/dsh-apr
~~~

**From the prebuilt release tarball (verified):**

~~~powershell
dsh plugin --profile desktop add https://github.com/Lloydly007/dsh-apr/releases/download/v0.1.0/dsh-apr-0.1.0.tgz
~~~

Notes:

- No npm runtime dependencies, native modules or install scripts; host-only, no build step.
- Supports DSH 0.3.x (engines.dsh is ^0.3.0-rc.3; actually verified against 0.3.0-rc.3) and Node.js 22+.
- Not published to npm; GitHub source and the release tarball are the current install routes.
- To try a local checkout first: dsh plugin --profile desktop add D:/dsh-apr.

## Usage examples

**Read status, report and integrity:**

~~~text
Use apr_status to summarize pause state and task counts.
Use apr_report for a metrics summary; disable the integrity check for a faster look.
Use apr_verify and report any issues.
~~~

**Submit tasks:** tasks_json is a JSON string containing one task object or an array of 1-50 tasks:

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

Required fields: dedup_key, task_type, role. Optional: input (object), backend, priority, depends_on, input_artifacts, max_attempts, timeout_ms, budget_key, estimated_tokens, is_rework. The task_type and input shape are defined by your APR Application; see examples/tasks.example.json.

**Control and bounded runs:**

~~~text
Use apr_control action=pause reason=maintenance.
Use apr_control action=resume.
Use apr_run_epoch max_seconds=15 exit_when_idle=true and summarize the result.
Use apr_control action=stop reason=maintenance to request Supervisor drain (requires an external Supervisor).
~~~

For long-running production, run apr supervise outside DSH so the Supervisor keeps driving bounded Host epochs and rolling refill. Do not treat apr_run_epoch as a daemon. This plugin only observes and controls that runtime.

## Safety and known limits

- Fixed subcommands only, spawned as an argument array without a shell; the model cannot pass arbitrary command-line arguments.
- The plugin does not write APR's database or artifacts, stores no credentials, and makes no network requests itself. State changes happen only inside the installed apr CLI.
- The apr child inherits the DSH Host environment and OS user permissions. APR and its workers are not an OS sandbox; do not run untrusted code under an isolated-free ProcessBackend.
- apr_run_epoch is capped at 120 seconds and blocks the tool call. Aborting the call sends SIGTERM to the CLI process; APR's lease/outbox recovery handles the interrupted epoch on the next run, but the plugin does not guarantee full process-tree cleanup.
- stop only asks a running Supervisor to drain and exit. Without a Supervisor it leaves a request file and does not stop a foreground apr run.
- Host tools only: no browser UI, sidebar or client bundle, and no UI screenshots.
- Not verified: a model-issued tool call inside a configured DSH model session, visual rendering in the DSH UI, or DSH versions other than 0.3.0-rc.3. See [TESTING.en.md](TESTING.en.md) or [Chinese verification record](TESTING.md).
- v0.1.0 is an initial release. APR's official positioning is a rolling-scheduled Headless Agent runtime, but real Headless model end-to-end and long-running rolling validation remain pending; treat it as a reference implementation / runnable MVP, not a multi-host HA production platform.

## Troubleshooting

| Symptom | What to do |
|---|---|
| APR configPath is not configured for dsh-apr | Set configPath on the dsh-apr row in the profile's cordis.patch.yml; model tool arguments cannot set it. |
| Cannot start APR CLI / ENOENT | Check apr --version in the environment that launches DSH, or set aprCommand to a full path, or use aprCommand: python with aprArgsPrefix: ["-m", "apr"]. |
| APR command failed / non-zero exit | Use the returned error summary; if needed run apr status or apr report --json with the same configPath in a terminal. |
| Report has no Integrity section | apr_report include_integrity defaults to true; pass true to include it or run apr_verify separately. |
| Plugin does not load or version is rejected | Confirm DSH 0.3.x (engines.dsh ^0.3.0-rc.3), check the profile bundle list and cordis.patch.yml. UI rendering was not verified on all versions. |
| stop does not stop the current run | stop targets the external Supervisor; a foreground apr_run_epoch ends via max_seconds or an abort signal. |

## Development and verification

~~~powershell
git clone https://github.com/Lloydly007/dsh-apr.git
cd dsh-apr
npm test
npm pack --dry-run
~~~

- 10 Node contract tests pass (fake apr CLI covers the six tools, error paths, submission validation, truncation and registration).
- All six tools ran against a real disposable APR runtime: init, submit 2 tasks, idempotent resubmit, pause/resume, bounded epoch, report, verify and stop.
- Clean temporary HOME/DSH_HOME checks verified GitHub source install and release-tarball install; --dump-config and headless boot showed no plugin loading error and reached the model call, which failed as expected with MISSING_CREDENTIAL because no credentials were copied.
- CI workflow: Linux + Node 24 runs syntax checks, contract tests and npm pack --dry-run.
- Full record and limits: [TESTING.en.md](TESTING.en.md) (Chinese: [TESTING.md](TESTING.md)). Real APR integration script: tests/real-apr.integration.mjs.

## Related

- APR core: https://github.com/Lloydly007/agent-production-runtime
- APR acceptance report (Chinese): https://github.com/Lloydly007/agent-production-runtime/blob/main/AI%20Agent%E7%94%9F%E4%BA%A7%E8%BF%90%E8%A1%8C%E6%A1%86%E6%9E%B6%E2%80%94%E2%80%94%E6%9E%B6%E6%9E%84%E6%8F%90%E7%82%BC%E4%B8%8E%E5%B7%A5%E7%A8%8B%E9%AA%8C%E6%94%B6%E6%8A%A5%E5%91%8A.md
- This plugin's releases: https://github.com/Lloydly007/dsh-apr/releases

## License

MIT. No third-party code or artwork is bundled; the icon is original artwork generated by scripts/make_icon.py.
