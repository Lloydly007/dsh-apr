import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildToolDefinitions, TOOL_NAMES } from '../lib/tools.js'
import { executeAprAction, truncate } from '../lib/actions.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FAKE = path.join(HERE, 'fake-apr.mjs')
const dirs = []

async function setup(mode = 'ok') {
  const dir = await mkdtemp(path.join(tmpdir(), 'dsh-apr-test-'))
  dirs.push(dir)
  const configPath = path.join(dir, 'apr.json')
  await writeFile(configPath, JSON.stringify({ fakeMode: mode }), 'utf8')
  return { configPath, pluginConfig: { configPath, aprCommand: process.execPath, aprArgsPrefix: [FAKE], maxOutputChars: 5000 }, dir }
}

test.after(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true })
})

test('status summarizes pause gate, counts, concurrency and supervisor state', async () => {
  const { pluginConfig } = await setup()
  const result = await executeAprAction('status', {}, pluginConfig)
  assert.equal(result.ok, true)
  assert.match(result.text, /APR status: \/fake\/runtime/)
  assert.match(result.text, /Tasks: succeeded=2, pending=1/)
  assert.match(result.text, /active_workers=1/)
  assert.match(result.text, /Supervisor: phase=ACTIVE, epoch=2/)
  const paused = await executeAprAction('status', {}, { ...pluginConfig, configPath: (await setup('paused')).configPath })
  assert.match(paused.text, /Paused: yes \(maintenance\)/)
})

test('report summarizes effective outputs and keeps reported/estimated usage separate', async () => {
  const { pluginConfig } = await setup()
  const result = await executeAprAction('report', {}, pluginConfig)
  assert.equal(result.ok, true)
  assert.match(result.text, /Effective outputs: submissions=1; versions=2; reviews=2/)
  assert.match(result.text, /reported rows=1 tokens=120; estimated rows=0 tokens=null/)
  assert.match(result.text, /observed_active_peak=2/)
  assert.match(result.text, /Critical path \(42ms\): a -> b/)
  assert.match(result.text, /Integrity: ok=true/)
  const noIntegrity = await executeAprAction('report', { include_integrity: false }, pluginConfig)
  assert.equal(noIntegrity.ok, true)
  assert.doesNotMatch(noIntegrity.text, /Integrity:/)
})

test('verify reports success and integrity failure with ok=false', async () => {
  const okSetup = await setup()
  const ok = await executeAprAction('verify', {}, okSetup.pluginConfig)
  assert.equal(ok.ok, true)
  assert.match(ok.text, /APR verify: OK/)
  const badSetup = await setup('verify_fail')
  const bad = await executeAprAction('verify', {}, badSetup.pluginConfig)
  assert.equal(bad.ok, false)
  assert.match(bad.text, /APR verify: FAILED/)
  assert.match(bad.text, /Corrupt blobs: deadbeef/)
})

test('submit passes a temporary task file, validates JSON and reports skipped work', async () => {
  const { pluginConfig } = await setup()
  const tasks = [{ dedup_key: 'd1', task_type: 'echo', role: 'worker', input: { value: 1 } }]
  const result = await executeAprAction('submit', { tasks_json: JSON.stringify(tasks) }, pluginConfig)
  assert.equal(result.ok, true)
  assert.match(result.text, /created=1; existing=0; skipped=0/)
  assert.match(result.text, /Created: d1/)
  const invalid = await executeAprAction('submit', { tasks_json: '{not json' }, pluginConfig)
  assert.equal(invalid.ok, false)
  assert.match(invalid.text, /valid JSON/)
  const missing = await executeAprAction('submit', { tasks_json: JSON.stringify([{ dedup_key: 'x' }]) }, pluginConfig)
  assert.equal(missing.ok, false)
  assert.match(missing.text, /missing string field task_type/)
  const skipSetup = await setup('submit_skip')
  const skipped = await executeAprAction('submit', { tasks_json: JSON.stringify(tasks) }, skipSetup.pluginConfig)
  assert.equal(skipped.ok, false)
  assert.match(skipped.text, /Skipped skip-me: role_wip:worker/)
})

test('control covers init, pause, resume and stop, rejecting unknown actions', async () => {
  const { pluginConfig } = await setup()
  for (const action of ['init', 'pause', 'resume', 'stop']) {
    const result = await executeAprAction('control', { action, reason: 'unit-test' }, pluginConfig)
    assert.equal(result.ok, true, action + ': ' + result.text)
    assert.match(result.text, new RegExp('APR ' + action + ':'))
  }
  const pause = await executeAprAction('control', { action: 'pause', reason: 'unit-test' }, pluginConfig)
  assert.match(pause.text, /paused=true reason=unit-test/)
  const stop = await executeAprAction('control', { action: 'stop' }, pluginConfig)
  assert.match(stop.text, /\/fake\/state\/stop\.request/)
  const bad = await executeAprAction('control', { action: 'explode' }, pluginConfig)
  assert.equal(bad.ok, false)
  assert.match(bad.text, /action must be one of/)
})

test('run epoch is bounded and reports its summary', async () => {
  const { pluginConfig } = await setup()
  const result = await executeAprAction('run_epoch', { max_seconds: 5, exit_when_idle: true }, pluginConfig)
  assert.equal(result.ok, true)
  assert.match(result.text, /APR run epoch: reason=idle; exit_code=0/)
  assert.match(result.text, /Claimed=2; succeeded=2/)
  assert.match(result.text, /Last blocked reason: queue:empty/)
  const failing = await executeAprAction('run_epoch', {}, { ...pluginConfig, configPath: (await setup('run_fail')).configPath })
  assert.equal(failing.ok, false)
  assert.match(failing.text, /reason=exception/)
})

test('missing configPath fails clearly rather than invoking the CLI', async () => {
  const result = await executeAprAction('status', {}, {})
  assert.equal(result.ok, false)
  assert.match(result.text, /configPath is not configured/)
  const tools = buildToolDefinitions({})
  const viaTool = await tools[0].execute({}, {})
  assert.equal(viaTool.ok, false)
  assert.match(viaTool.text, /configPath is not configured/)
})

test('tool definitions register six uniquely named model-facing tools', async () => {
  const { pluginConfig } = await setup()
  const definitions = buildToolDefinitions(pluginConfig)
  assert.deepEqual(definitions.map((d) => d.name), TOOL_NAMES)
  assert.equal(new Set(TOOL_NAMES).size, 6)
  assert.ok(definitions.every((d) => d.description.length > 20))
  for (const tool of definitions) {
    const result = await tool.execute(tool.name === 'apr_submit' ? { tasks_json: '{"dedup_key":"d","task_type":"echo","role":"worker"}' } : tool.name === 'apr_control' ? { action: 'resume' } : {}, {})
    assert.equal(typeof result.ok, 'boolean')
    assert.equal(typeof result.text, 'string')
  }
  const rendered = definitions[0].output.render({}, { ok: true, text: 'hello' })
  assert.deepEqual(rendered, [{ type: 'text', text: 'hello' }])
})

test('plugin entry registers tools when the tools service becomes available', async () => {
  const { pluginConfig } = await setup()
  const { apply } = await import('../index.js')
  const registered = []
  let injectCalled = false
  const ctx = {
    tools: { register: (definition) => { registered.push(definition); return () => {} } },
    inject(deps, callback) {
      injectCalled = true
      assert.deepEqual(deps, ['tools'])
      callback({ tools: { register: (definition) => { registered.push(definition); return () => {} } } })
    },
  }
  apply(ctx, pluginConfig)
  assert.equal(injectCalled, true)
  assert.deepEqual(registered.map((d) => d.name), TOOL_NAMES)
  const status = registered.find((d) => d.name === 'apr_status')
  const result = await status.execute({}, {})
  assert.equal(result.ok, true)
})

test('output truncation is explicit and bounded', () => {
  const cut = truncate('x'.repeat(2000), 1000)
  assert.ok(cut.length <= 1000)
  assert.match(cut, /truncated: 1000 chars omitted/)
  assert.equal(truncate('short', 1000), 'short')
})
