import { executeAprAction } from './actions.js'

const OUTPUT = {
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean' },
      text: { type: 'string' },
    },
  },
  render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
}

export const TOOL_NAMES = [
  'apr_status',
  'apr_report',
  'apr_verify',
  'apr_submit',
  'apr_control',
  'apr_run_epoch',
]

export function buildToolDefinitions(config = {}) {
  const make = (name, description, parameters, action) => ({
    name,
    description,
    parameters,
    output: OUTPUT,
    async execute(args, exec) {
      return executeAprAction(action, args || {}, config, { signal: exec?.signal })
    },
  })

  return [
    make(
      'apr_status',
      'Read a summary of the configured local Agent Production Runtime (APR): pause gate, task counts, latest concurrency sample, and Supervisor/Host state. Read-only; requires the apr CLI and a configured configPath.',
      {},
      'status',
    ),
    make(
      'apr_report',
      'Read a summary of the configured APR runtime report: tasks, effective submissions, retry/rework rates, usage sources, concurrency measures, critical path, and optional integrity result. Read-only.',
      {
        include_integrity: {
          type: 'boolean',
          description: 'Include the integrity summary (default true). Set false to skip filesystem blob hashing for a faster report.',
        },
      },
      'report',
    ),
    make(
      'apr_verify',
      'Verify the configured APR runtime database, immutable metadata bindings, and content-addressed blob hashes. Read-only; returns ok=false when integrity checks fail.',
      {},
      'verify',
    ),
    make(
      'apr_submit',
      'Enqueue one or more tasks in the configured APR runtime through the local apr CLI. Submission is idempotent by dedup_key and subject to APR role/WIP limits; skipped tasks are reported with their reason.',
      {
        tasks_json: {
          type: 'string',
          required: true,
          description: 'A JSON string containing one task object or an array of 1-50 task objects. Required fields: dedup_key, task_type, role. Optional: input (object), backend, priority, depends_on, input_artifacts, max_attempts, timeout_ms, budget_key, estimated_tokens, is_rework.',
        },
      },
      'submit',
    ),
    make(
      'apr_control',
      'Control the configured APR runtime: initialize state, pause or resume the global production gate, or ask a running Supervisor to stop after draining its active epoch. stop has no effect when no Supervisor is running.',
      {
        action: {
          type: 'string',
          required: true,
          enum: ['pause', 'resume', 'stop', 'init'],
          description: 'Control action to perform.',
        },
        reason: {
          type: 'string',
          description: 'Optional short reason recorded by pause or stop (default dsh-plugin).',
        },
      },
      'control',
    ),
    make(
      'apr_run_epoch',
      'Run one bounded foreground APR Host epoch against the configured runtime and wait for it to finish (1-120 seconds, default 15; exit when idle by default). Use this for short local runs; run apr supervise outside DSH for long-running production.',
      {
        max_seconds: {
          type: 'number',
          description: 'Epoch limit in seconds, 1-120 (default 15). When reached, the Host stops claiming and drains active tasks before returning.',
        },
        exit_when_idle: {
          type: 'boolean',
          description: 'Exit once no runnable work remains (default true). Set false to keep the Host waiting until max_seconds.',
        },
      },
      'run_epoch',
    ),
  ]
}
