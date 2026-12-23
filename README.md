# dsh-apr

DeepSeek Harness (DSH) plugin for operating a configured local **Agent Production Runtime (APR)** runtime.

It is a host-only bundle that registers **six tools** in DSH. The tools are a thin, bounded bridge to the installed apr CLI; the plugin does not run its own scheduler, touch the APR SQLite database directly, or copy APR production state into DSH sessions.

## Tools

| Tool | Effect |
|---|---|
| apr_status | Read-only summary of the configured runtime: pause gate, task counts, latest concurrency sample, Supervisor and Host state. |
| apr_report | Read-only metrics summary: tasks, effective submissions, retries/rework, usage sources, concurrency measures, critical path, optional integrity. |
| apr_verify | Read-only integrity check of the SQLite database, immutable metadata bindings, and CAS blob hashes. |
| apr_submit | Enqueue one task object or an array of 1-50 tasks through apr submit. Idempotent by dedup_key; skipped tasks include reasons. |
| apr_control | Run init, pause, resume, or stop. stop requests a running Supervisor to drain and exit; it does nothing without a Supervisor. |
| apr_run_epoch | Run one bounded foreground Host epoch via apr run (1-120 seconds, default 15; exit when idle by default). |

## Requirements

- DSH 0.3.x (declared engines.dsh: ^0.3.0-rc.3; built and tested against 0.3.0-rc.3).
- Node.js 22 or newer (DSH ships its own Node runtime).
- The APR core installed locally so the apr command is available (Python 3.11+):

~~~powershell
python -m pip install "agent-production-runtime @ git+https://github.com/Lloydly007/agent-production-runtime.git"
apr --version
~~~

- An APR JSON configuration file whose runtime_dir is independent from DSH and from any production runtime you do not intend to operate. See the APR repository for configuration and examples. The examples below use a config path such as D:/APR/examples/configs/kb_mock.json.

## Install

From GitHub through DSH's plugin command (pick the profile you actually use, for example desktop):

~~~powershell
dsh plugin --profile desktop add github:Lloydly007/dsh-apr
~~~

If your environment prefers npm package names and a published build exists, install that instead; GitHub source install is the primary supported route for this repository. The bundle has no dependencies, no native modules, and no install scripts.

After installation, the bundle is enabled in the selected profile. The plugin is host-only; there is no browser UI to load.

## Configure

Set configPath on the dsh-apr plugin row in the profile's cordis.patch.yml (or wherever you manage plugin row config). A minimal override only needs configPath:

~~~yaml
- id: dsh-apr
  config:
    configPath: D:/APR/examples/configs/kb_mock.json
~~~

Full config fields and defaults:

~~~yaml
- id: dsh-apr
  config:
    configPath: D:/APR/examples/configs/kb_mock.json
    aprCommand: apr
    aprArgsPrefix: []
    maxOutputChars: 12000
~~~

- configPath (required for every tool): absolute, or relative to the Host process working directory, path to the APR JSON config.
- aprCommand: executable to launch (default apr). When apr is not on the DSH process PATH, use the full executable path, or set aprCommand to python and aprArgsPrefix to ["-m", "apr"].
- maxOutputChars: output cap (1000-50000, default 12000); truncated output says how many characters were omitted.
- The plugin does not accept configPath from model tool arguments; tools always operate on the runtime configured here.

Restart/reload the profile if your DSH setup does not hot-reload plugin row config changes.

## Usage

Ask the agent to use a tool by name, for example:

- "Use apr_status on the configured APR runtime and summarize whether it is paused and what is running."
- "Run apr_verify and report any corrupt or missing blobs."
- "Use apr_submit to enqueue this task JSON: {"dedup_key":"demo:1","task_type":"echo","role":"worker","input":{"value":1}}"
- "Use apr_run_epoch with max_seconds 10 and exit_when_idle true, then show what succeeded."
- "Use apr_control action=pause with reason maintenance before I edit the worker."

apr_submit accepts tasks_json as a string. Required fields per task are dedup_key, task_type, role; optional fields include input (object), backend, priority, depends_on, input_artifacts, max_attempts, timeout_ms, budget_key, estimated_tokens, is_rework. The CLI applies APR role/WIP limits and returns skipped tasks with reasons; skipped tasks make the tool return ok=false.

For long-running production, run apr supervise in its own process/service outside DSH. apr_run_epoch is deliberately bounded and blocks the tool call; it is not a daemon manager.

## Safety and limits

- Fixed subcommands only; no shell is used. The plugin spawns the configured executable with an argument array: apr --config <configPath> <status|report|verify|submit|run|pause|resume|stop|init>.
- The plugin never writes the APR database or artifacts itself; writes happen only through the apr CLI. It does not hold credentials or send network requests.
- The apr child process inherits the DSH Host process environment and runs with the same OS user permissions. APR and its workers are not an OS sandbox; configure APR and its backends accordingly.
- apr_run_epoch is bounded to 1-120 seconds. Aborting a tool call sends SIGTERM to the apr CLI process; APR's lease and outbox recovery handles an interrupted epoch on the next run. It does not guarantee child process-tree cleanup by itself.
- stop only asks a running Supervisor to stop gracefully; without a Supervisor it records a request file and has no further effect.
- No auth, token, or secrets are handled by this plugin. Set APR model backend credentials in APR's own backend environment, not in this plugin's config.
- No browser UI, sidebar, or client bundle is included; this repository is a host-only tool bundle.

## Development and tests

~~~powershell
cd D:/dsh-apr
node --check index.js
node --check lib/actions.js
node --check lib/tools.js
npm test
~~~

Tests use Node's built-in test runner and a fake apr executable for deterministic contract coverage; an optional integration check can run against a real APR config when APR is installed. See TESTING.md for the verification record and limits (installed bundle inventory was checked; model-driven DSH tool calls require a configured DSH model session and are not claimed as verified here).

## License

MIT. No third-party code or artwork is bundled; the icon is original artwork generated by scripts/make_icon.py.
