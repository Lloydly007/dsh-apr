#!/usr/bin/env node
// Deterministic fake APR CLI used only by dsh-apr contract tests.
import { readFileSync } from 'node:fs'

let configPath = ''
const rest = []
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === '--config') {
    configPath = process.argv[++i] || ''
  } else {
    rest.push(process.argv[i])
  }
}

const config = JSON.parse(readFileSync(configPath, 'utf8'))
const mode = config.fakeMode || 'ok'
const command = rest[0]

function out(value, code = 0) {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n')
  process.exit(code)
}

if (command === 'status') {
  out({
    initialized: true,
    runtime_dir: '/fake/runtime',
    paused: mode === 'paused' ? { paused: true, reason: 'maintenance' } : null,
    configured_max_running: 4,
    task_counts: { succeeded: 2, pending: 1 },
    submissions: 1,
    artifact_versions: 2,
    reviews: 2,
    latest_sample: { db_running: 1, active_workers: 1, awaiting_ingest: 0, ready_pending: 1, inflight_model_calls: 0 },
    supervisor: { phase: 'ACTIVE', epoch: 2, consecutive_failures: 0 },
    host: { phase: 'ACTIVE', active_workers: 1, pid: 1234 },
  })
}
if (command === 'report') {
  const includeIntegrity = !rest.includes('--no-integrity')
  out({
    application: 'fake-app',
    generated_at: '2026-12-23T00:00:00.000+00:00',
    tasks: { total: 3, by_status: { succeeded: 2, pending: 1 }, tasks_with_retries: 1, rework_rate: 0.5 },
    artifacts: { effective_outputs: 1, versions: 2, reviews: 2, reviews_total: 2 },
    usage: {
      reported: { rows: 1, total_tokens: 120 },
      estimated: { rows: 0, total_tokens: null },
      unavailable: { rows: 0 },
      reported_total_tokens_per_effective_output: 120,
      estimated_total_tokens_per_effective_output: null,
      worker_seconds_per_effective_output: 0.5,
    },
    concurrency: {
      configured_max_running: 4,
      max_active_workers: 2,
      max_db_running: 2,
      observed_peaks: { active_workers: 2, awaiting_ingest: 1, inflight_model_calls: 0 },
      inflight_model_calls_observable: false,
    },
    workflow_critical_path: { available: true, total_duration_ms: 42, critical_path_dedup_keys: ['a', 'b'] },
    integrity: includeIntegrity ? { ok: true, issues: [] } : undefined,
  })
}
if (command === 'verify') {
  const ok = mode !== 'verify_fail'
  out({
    ok,
    issues: ok ? [] : ['1 blob(s) corrupt'],
    sqlite_integrity: ['ok'],
    foreign_key_violations: 0,
    blobs_checked: 2,
    bytes_checked: 100,
    corrupt_blobs: ok ? [] : ['deadbeef'],
    missing_blobs: [],
  }, ok ? 0 : 1)
}
if (command === 'submit') {
  const fileIndex = rest.indexOf('--file')
  const file = fileIndex >= 0 ? rest[fileIndex + 1] : ''
  const tasks = JSON.parse(readFileSync(file, 'utf8'))
  const list = Array.isArray(tasks) ? tasks : [tasks]
  const skipped = mode === 'submit_skip' ? [{ key: 'skip-me', reason: 'role_wip:worker' }] : []
  out({
    ok: skipped.length === 0,
    workflow_id: 'fake-workflow',
    created: skipped.length ? [] : list.map((t) => t.dedup_key),
    existing: [],
    skipped,
  }, skipped.length ? 1 : 0)
}
if (command === 'pause') {
  const i = rest.indexOf('--reason')
  out({ ok: true, paused: { paused: true, reason: i >= 0 ? rest[i + 1] : '' } })
}
if (command === 'resume') out({ ok: true, paused: { paused: false } })
if (command === 'stop') {
  const i = rest.indexOf('--reason')
  out({ ok: true, stop_request: '/fake/state/stop.request', reason: i >= 0 ? rest[i + 1] : '' })
}
if (command === 'init') out({ ok: true, runtime_dir: '/fake/runtime', config_hash: 'abc123' })
if (command === 'run') {
  if (mode === 'run_fail') {
    out({ exit_code: 1, phase: 'FAILED', summary: { reason: 'exception' } }, 1)
  }
  out({
    exit_code: 0,
    phase: 'DONE',
    summary: {
      reason: 'idle', tasks_claimed: 2, tasks_succeeded: 2, attempts_failed: 0,
      recovered_from_outbox: 0, remaining_active: 0, wall_ms: 55, last_blocked_reason: 'queue:empty',
    },
  })
}
process.stderr.write('unknown fake apr command: ' + String(command) + '\n')
process.exit(2)
