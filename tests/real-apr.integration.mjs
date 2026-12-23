// Optional real-APR integration check for dsh-apr.
// Read-only unless APR_INTEGRATION_ALLOW_WRITES=1. Point APR_INTEGRATION_CONFIG at a
// disposable APR JSON config; never use a production runtime for the write checks.
import assert from 'node:assert/strict'
import { executeAprAction } from '../lib/actions.js'

const configPath = process.env.APR_INTEGRATION_CONFIG || ''
if (!configPath) {
  console.log('SKIP: set APR_INTEGRATION_CONFIG to a disposable APR config path to run this check.')
  process.exit(0)
}
const allowWrites = process.env.APR_INTEGRATION_ALLOW_WRITES === '1'
const config = {
  configPath,
  aprCommand: process.env.APR_INTEGRATION_COMMAND || 'apr',
  aprArgsPrefix: process.env.APR_INTEGRATION_ARGS_PREFIX ? JSON.parse(process.env.APR_INTEGRATION_ARGS_PREFIX) : [],
  maxOutputChars: 12000,
}

const results = []
const run = async (name, action, args = {}) => {
  const result = await executeAprAction(action, args, config)
  results.push({ name, ok: result.ok, text: result.text })
  console.log('\n[' + name + '] ok=' + String(result.ok) + '\n' + result.text)
  return result
}

const status0 = await run('status before', 'status')
assert.equal(status0.ok, true)
if (!allowWrites) {
  const report = await run('report (read-only)', 'report')
  assert.equal(report.ok, true)
  const verify = await run('verify (read-only)', 'verify')
  assert.equal(verify.ok, true)
  console.log('\nRead-only integration passed. Set APR_INTEGRATION_ALLOW_WRITES=1 on a disposable config for the write path.')
  process.exit(0)
}

const init = await run('init', 'control', { action: 'init' })
assert.equal(init.ok, true)
const tasks = [
  { dedup_key: 'integration:1', task_type: 'echo', role: 'worker', backend: 'mock', input: { value: 1, logical_key: 'integration:1', delay_ms: 15 } },
  { dedup_key: 'integration:2', task_type: 'echo', role: 'worker', backend: 'mock', input: { value: 2, logical_key: 'integration:2', delay_ms: 15 } },
]
const submitted = await run('submit', 'submit', { tasks_json: JSON.stringify(tasks) })
assert.equal(submitted.ok, true)
assert.match(submitted.text, /created=2/)
const again = await run('submit idempotent', 'submit', { tasks_json: JSON.stringify(tasks) })
assert.equal(again.ok, true)
assert.match(again.text, /Existing \(idempotent\): integration:1, integration:2/)
const paused = await run('pause', 'control', { action: 'pause', reason: 'integration-check' })
assert.equal(paused.ok, true)
const statusPaused = await run('status paused', 'status')
assert.match(statusPaused.text, /Paused: yes \(integration-check\)/)
const resumed = await run('resume', 'control', { action: 'resume' })
assert.equal(resumed.ok, true)
const epoch = await run('run epoch', 'run_epoch', { max_seconds: 15, exit_when_idle: true })
assert.equal(epoch.ok, true)
assert.match(epoch.text, /succeeded=2/)
const statusAfter = await run('status after', 'status')
assert.match(statusAfter.text, /succeeded=2/)
const report = await run('report', 'report', { include_integrity: true })
assert.equal(report.ok, true)
assert.match(report.text, /Effective outputs: submissions=0; versions=2; reviews=0/)
assert.match(report.text, /Integrity: ok=true/)
const verify = await run('verify', 'verify')
assert.equal(verify.ok, true)
assert.match(verify.text, /APR verify: OK/)
const stopped = await run('stop', 'control', { action: 'stop', reason: 'integration-check' })
assert.equal(stopped.ok, true)
console.log('\nReal APR integration checks passed (disposable runtime; no Supervisor was running).')
