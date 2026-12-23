import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const MAX_CAPTURE_BYTES = 4 * 1024 * 1024
const ACTIONS = ['pause', 'resume', 'stop', 'init']

export class AprCliError extends Error {
  constructor(message, details = {}) {
    super(message)
    this.name = 'AprCliError'
    this.code = details.code
    this.exitCode = details.exitCode
    this.stderr = details.stderr
  }
}

export function clampInt(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

export function resolveSettings(config = {}) {
  return {
    configPath: typeof config.configPath === 'string' ? config.configPath.trim() : '',
    aprCommand: typeof config.aprCommand === 'string' && config.aprCommand.trim() ? config.aprCommand.trim() : 'apr',
    aprArgsPrefix: Array.isArray(config.aprArgsPrefix) ? config.aprArgsPrefix.map(String) : [],
    maxOutputChars: clampInt(config.maxOutputChars, 1000, 50000, 12000),
  }
}

export function truncate(text, maxChars) {
  const value = String(text ?? '')
  if (value.length <= maxChars) return value
  const suffix = '\n... [truncated: ' + (value.length - maxChars) + ' chars omitted; raise maxOutputChars for more]'
  return value.slice(0, Math.max(0, maxChars - suffix.length)) + suffix
}

export function parseJsonLoose(text) {
  const source = String(text ?? '').trim()
  if (!source) throw new AprCliError('APR CLI returned empty output')
  try {
    return JSON.parse(source)
  } catch (first) {
    for (const [open, close] of [['{', '}'], ['[', ']']]) {
      const start = source.indexOf(open)
      const end = source.lastIndexOf(close)
      if (start >= 0 && end > start) {
        try {
          return JSON.parse(source.slice(start, end + 1))
        } catch {
          // try the next candidate
        }
      }
    }
    throw new AprCliError('APR CLI output was not valid JSON: ' + first.message)
  }
}

function requireConfig(settings) {
  if (!settings.configPath) {
    throw new AprCliError(
      'APR configPath is not configured for dsh-apr. Set configPath on the dsh-apr plugin row in cordis.patch.yml to an APR JSON config file.',
    )
  }
}

function captureChunk(current, chunk) {
  if (current.bytes >= MAX_CAPTURE_BYTES) return { ...current, truncated: true }
  const raw = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
  const remaining = MAX_CAPTURE_BYTES - current.bytes
  const slice = raw.length <= remaining ? raw : raw.subarray(0, remaining)
  return {
    chunks: [...current.chunks, slice],
    bytes: current.bytes + slice.length,
    truncated: current.truncated || raw.length > remaining,
  }
}

export function runApr(settings, args, { signal, timeoutMs = 30000 } = {}) {
  requireConfig(settings)
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AprCliError('APR command was aborted before it started', { code: 'ABORTED' }))
      return
    }
    const fullArgs = [...settings.aprArgsPrefix, '--config', settings.configPath, ...args]
    let child
    try {
      child = spawn(settings.aprCommand, fullArgs, {
        env: process.env,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      reject(new AprCliError('Cannot start APR CLI: ' + error.message))
      return
    }
    let out = { chunks: [], bytes: 0, truncated: false }
    let err = { chunks: [], bytes: 0, truncated: false }
    let done = false
    let timedOut = false
    let aborted = false
    let killTimer = null

    const hardKillSoon = () => {
      if (killTimer) return
      killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          // process already gone
        }
      }, 2000)
    }
    const stopChild = () => {
      try {
        child.kill('SIGTERM')
      } catch {
        // process already gone
      }
      hardKillSoon()
    }
    const timer = setTimeout(() => {
      timedOut = true
      stopChild()
    }, Math.max(1000, timeoutMs))
    const onAbort = () => {
      aborted = true
      stopChild()
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true })

    const finish = (error) => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (killTimer) clearTimeout(killTimer)
      if (signal) signal.removeEventListener('abort', onAbort)
      if (error) {
        reject(new AprCliError('Cannot run APR CLI: ' + error.message))
        return
      }
      resolve({
        code: child.exitCode,
        signal: child.signalCode,
        stdout: Buffer.concat(out.chunks).toString('utf8'),
        stderr: Buffer.concat(err.chunks).toString('utf8'),
        timedOut,
        aborted,
        truncated: out.truncated || err.truncated,
      })
    }
    child.stdout.on('data', (chunk) => {
      out = captureChunk(out, chunk)
    })
    child.stderr.on('data', (chunk) => {
      err = captureChunk(err, chunk)
    })
    child.on('error', (error) => finish(error))
    child.on('close', () => finish())
  })
}

export async function runAprJson(settings, args, { signal, timeoutMs = 30000 } = {}) {
  const run = await runApr(settings, args, { signal, timeoutMs })
  if (run.aborted) throw new AprCliError('APR command was aborted', { code: 'ABORTED' })
  if (run.timedOut) {
    throw new AprCliError('APR command timed out after ' + Math.round(timeoutMs / 1000) + 's', {
      code: 'APR_TIMEOUT',
      stderr: run.stderr,
    })
  }
  let data
  try {
    data = parseJsonLoose(run.stdout)
  } catch (error) {
    const detail = run.stderr.trim().slice(-2000)
    throw new AprCliError(
      'APR command failed (exit ' + String(run.code) + '): ' + (detail || error.message),
      { exitCode: run.code, stderr: run.stderr },
    )
  }
  return { ...run, data }
}

function formatTaskCounts(value) {
  if (!value || typeof value !== 'object') return 'none'
  const entries = Object.entries(value)
  if (entries.length === 0) return 'none'
  return entries.map(([key, count]) => key + '=' + count).join(', ')
}

export function summarizeStatus(data, settings) {
  if (!data || data.initialized === false) {
    return 'APR runtime is not initialized at ' + String(data?.runtime_dir || settings.configPath) + '. Use apr_control action=init to initialize it.'
  }
  const lines = []
  lines.push('APR status: ' + String(data.runtime_dir || ''))
  const paused = data.paused && data.paused.paused === true
  lines.push(
    '- Paused: ' + (paused ? 'yes (' + String(data.paused.reason || 'paused') + ')' : 'no') +
      '; configured max running: ' + String(data.configured_max_running) +
      '; submissions: ' + String(data.submissions) +
      '; artifact versions: ' + String(data.artifact_versions) +
      '; reviews: ' + String(data.reviews),
  )
  lines.push('- Tasks: ' + formatTaskCounts(data.task_counts))
  if (data.latest_sample) {
    const s = data.latest_sample
    lines.push(
      '- Latest sample: db_running=' + String(s.db_running) +
        ', active_workers=' + String(s.active_workers) +
        ', awaiting_ingest=' + String(s.awaiting_ingest) +
        ', ready_pending=' + String(s.ready_pending) +
        ', inflight_model_calls=' + String(s.inflight_model_calls),
    )
  }
  if (data.supervisor) {
    lines.push(
      '- Supervisor: phase=' + String(data.supervisor.phase || 'unknown') +
        ', epoch=' + String(data.supervisor.epoch ?? 'none') +
        ', consecutive_failures=' + String(data.supervisor.consecutive_failures ?? 0),
    )
  }
  if (data.host) {
    lines.push(
      '- Host: phase=' + String(data.host.phase || 'unknown') +
        ', active_workers=' + String(data.host.active_workers ?? 0) +
        ', pid=' + String(data.host.pid ?? 'none'),
    )
  }
  return lines.join('\n')
}

export function summarizeReport(data) {
  if (!data || typeof data !== 'object' || !data.tasks) return 'APR report returned an unexpected shape.'
  const lines = []
  lines.push('APR report: ' + String(data.application || 'application') + ' (' + String(data.generated_at || 'time unknown') + ')')
  lines.push(
    '- Tasks: total=' + String(data.tasks.total) +
      '; status=' + formatTaskCounts(data.tasks.by_status) +
      '; retries=' + String(data.tasks.tasks_with_retries) +
      '; rework_rate=' + String(data.tasks.rework_rate),
  )
  lines.push(
    '- Effective outputs: submissions=' + String(data.artifacts?.effective_outputs) +
      '; versions=' + String(data.artifacts?.versions) +
      '; reviews=' + String(data.artifacts?.reviews_total),
  )
  const usage = data.usage || {}
  lines.push(
    '- Usage: reported rows=' + String(usage.reported?.rows ?? 0) + ' tokens=' + String(usage.reported?.total_tokens) +
      '; estimated rows=' + String(usage.estimated?.rows ?? 0) + ' tokens=' + String(usage.estimated?.total_tokens) +
      '; unavailable rows=' + String(usage.unavailable?.rows ?? 0),
  )
  lines.push(
    '- Per effective output: reported_tokens=' + String(usage.reported_total_tokens_per_effective_output) +
      '; estimated_tokens=' + String(usage.estimated_total_tokens_per_effective_output) +
      '; worker_seconds=' + String(usage.worker_seconds_per_effective_output),
  )
  const c = data.concurrency || {}
  const peaks = c.observed_peaks || {}
  lines.push(
    '- Concurrency: configured=' + String(c.configured_max_running) +
      '; sampled_active_max=' + String(c.max_active_workers) +
      '; observed_active_peak=' + String(peaks.active_workers) +
      '; observed_awaiting_ingest_peak=' + String(peaks.awaiting_ingest) +
      '; max_db_running=' + String(c.max_db_running) +
      '; inflight_model_calls_observable=' + String(c.inflight_model_calls_observable),
  )
  const cp = data.workflow_critical_path
  if (cp && cp.available) {
    lines.push('- Critical path (' + String(cp.total_duration_ms) + 'ms): ' + (cp.critical_path_dedup_keys || []).join(' -> '))
  }
  if (data.integrity) {
    lines.push('- Integrity: ok=' + String(data.integrity.ok) + '; issues=' + (data.integrity.issues || []).join('; '))
  }
  return lines.join('\n')
}

export function summarizeVerify(data) {
  const lines = []
  lines.push('APR verify: ' + (data.ok ? 'OK' : 'FAILED'))
  if (Array.isArray(data.issues) && data.issues.length) lines.push('- Issues: ' + data.issues.join('; '))
  lines.push(
    '- SQLite integrity: ' + (data.sqlite_integrity || []).join(', ') +
      '; foreign_key_violations=' + String(data.foreign_key_violations) +
      '; blobs_checked=' + String(data.blobs_checked) +
      '; bytes_checked=' + String(data.bytes_checked),
  )
  if (Array.isArray(data.corrupt_blobs) && data.corrupt_blobs.length) lines.push('- Corrupt blobs: ' + data.corrupt_blobs.join(', '))
  if (Array.isArray(data.missing_blobs) && data.missing_blobs.length) lines.push('- Missing blobs: ' + data.missing_blobs.join(', '))
  return lines.join('\n')
}

export function summarizeSubmit(data) {
  const created = Array.isArray(data.created) ? data.created : []
  const existing = Array.isArray(data.existing) ? data.existing : []
  const skipped = Array.isArray(data.skipped) ? data.skipped : []
  const lines = []
  lines.push('APR submit: created=' + created.length + '; existing=' + existing.length + '; skipped=' + skipped.length)
  if (created.length) lines.push('- Created: ' + created.join(', '))
  if (existing.length) lines.push('- Existing (idempotent): ' + existing.join(', '))
  for (const item of skipped) lines.push('- Skipped ' + String(item.key) + ': ' + String(item.reason))
  return lines.join('\n')
}

export function summarizeRun(data) {
  if (data && data.ok === false) return 'APR run failed: ' + String(data.message || data.error || 'unknown error')
  const s = data?.summary || {}
  const lines = []
  lines.push('APR run epoch: reason=' + String(s.reason || data?.phase || 'unknown') + '; exit_code=' + String(data?.exit_code ?? 0))
  lines.push(
    '- Claimed=' + String(s.tasks_claimed ?? 0) +
      '; succeeded=' + String(s.tasks_succeeded ?? 0) +
      '; attempts_failed=' + String(s.attempts_failed ?? 0) +
      '; recovered_from_outbox=' + String(s.recovered_from_outbox ?? 0) +
      '; remaining_active=' + String(s.remaining_active ?? 0) +
      '; wall_ms=' + String(s.wall_ms ?? 0),
  )
  if (s.last_blocked_reason) lines.push('- Last blocked reason: ' + String(s.last_blocked_reason))
  return lines.join('\n')
}

function failure(message) {
  return { ok: false, text: String(message) }
}

export async function executeAprAction(action, args = {}, config = {}, { signal } = {}) {
  const settings = resolveSettings(config)
  try {
    if (action === 'status') {
      const { data } = await runAprJson(settings, ['status'], { signal, timeoutMs: 30000 })
      return { ok: true, text: truncate(summarizeStatus(data, settings), settings.maxOutputChars) }
    }
    if (action === 'report') {
      const cliArgs = ['report', '--json']
      if (args.include_integrity === false) cliArgs.push('--no-integrity')
      const { data } = await runAprJson(settings, cliArgs, { signal, timeoutMs: 60000 })
      return { ok: true, text: truncate(summarizeReport(data), settings.maxOutputChars) }
    }
    if (action === 'verify') {
      const { data, code } = await runAprJson(settings, ['verify'], { signal, timeoutMs: 60000 })
      return { ok: Boolean(data.ok), text: truncate(summarizeVerify(data), settings.maxOutputChars) }
    }
    if (action === 'submit') {
      const raw = typeof args.tasks_json === 'string' ? args.tasks_json : ''
      let parsed
      try {
        parsed = JSON.parse(raw)
      } catch (error) {
        return failure('tasks_json must be valid JSON: ' + error.message)
      }
      const list = Array.isArray(parsed) ? parsed : [parsed]
      if (list.length === 0 || list.length > 50) return failure('tasks_json must contain 1 to 50 task objects.')
      for (const [index, task] of list.entries()) {
        if (!task || typeof task !== 'object' || Array.isArray(task)) return failure('Task ' + (index + 1) + ' must be a JSON object.')
        for (const field of ['dedup_key', 'task_type', 'role']) {
          if (typeof task[field] !== 'string' || !task[field].trim()) return failure('Task ' + (index + 1) + ' is missing string field ' + field + '.')
        }
        if (task.input !== undefined && (typeof task.input !== 'object' || task.input === null || Array.isArray(task.input))) {
          return failure('Task ' + (index + 1) + ' input must be a JSON object when provided.')
        }
      }
      const dir = await mkdtemp(path.join(tmpdir(), 'dsh-apr-'))
      const file = path.join(dir, 'tasks.json')
      try {
        await writeFile(file, JSON.stringify(list), 'utf8')
        const run = await runApr(settings, ['submit', '--file', file], { signal, timeoutMs: 60000 })
        if (run.aborted) throw new AprCliError('APR submit was aborted', { code: 'ABORTED' })
        if (run.timedOut) throw new AprCliError('APR submit timed out', { code: 'APR_TIMEOUT' })
        const data = parseJsonLoose(run.stdout)
        const ok = data.ok === true && Array.isArray(data.skipped) && data.skipped.length === 0 && run.code === 0
        return { ok, text: truncate(summarizeSubmit(data), settings.maxOutputChars) }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
    if (action === 'control') {
      const control = String(args.action || '').trim()
      if (!ACTIONS.includes(control)) return failure('action must be one of: ' + ACTIONS.join(', '))
      const reason = typeof args.reason === 'string' && args.reason.trim() ? args.reason.trim().slice(0, 200) : 'dsh-plugin'
      const cliArgs = control === 'stop' || control === 'pause' ? [control, '--reason', reason] : [control]
      const { data } = await runAprJson(settings, cliArgs, { signal, timeoutMs: 30000 })
      if (data.ok === false) return failure('APR ' + control + ' failed: ' + String(data.message || data.error || 'unknown error'))
      let text = 'APR ' + control + ': accepted.'
      if (control === 'pause' || control === 'resume') {
        const paused = data.paused || {}
        text += ' paused=' + String(paused.paused === true) + (paused.reason ? ' reason=' + String(paused.reason) : '')
      } else if (control === 'init') {
        text += ' runtime_dir=' + String(data.runtime_dir || '') + ' config_hash=' + String(data.config_hash || '')
      } else if (control === 'stop') {
        text += ' request=' + String(data.stop_request || 'state/stop.request') + ' (a running Supervisor drains its active epoch; no Supervisor is unaffected)'
      }
      return { ok: true, text: truncate(text, settings.maxOutputChars) }
    }
    if (action === 'run_epoch') {
      const maxSeconds = clampInt(args.max_seconds, 1, 120, 15)
      const exitWhenIdle = args.exit_when_idle !== false
      const cliArgs = ['run']
      if (exitWhenIdle) cliArgs.push('--exit-when-idle')
      cliArgs.push('--max-seconds', String(maxSeconds))
      const run = await runApr(settings, cliArgs, { signal, timeoutMs: maxSeconds * 1000 + 25000 })
      if (run.aborted) throw new AprCliError('APR run epoch was aborted', { code: 'ABORTED' })
      if (run.timedOut) throw new AprCliError('APR run epoch timed out after ' + maxSeconds + 's', { code: 'APR_TIMEOUT' })
      let data
      try {
        data = parseJsonLoose(run.stdout)
      } catch (error) {
        throw new AprCliError('APR run failed (exit ' + String(run.code) + '): ' + (run.stderr.trim().slice(-2000) || error.message))
      }
      const ok = run.code === 0 && data.exit_code === 0
      return { ok, text: truncate(summarizeRun(data), settings.maxOutputChars) }
    }
    return failure('Unknown APR action: ' + String(action))
  } catch (error) {
    if (error instanceof AprCliError) return failure(error.message)
    return failure('APR action failed: ' + (error instanceof Error ? error.message : String(error)))
  }
}
