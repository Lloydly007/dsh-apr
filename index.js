import { buildToolDefinitions } from './lib/tools.js'

export const name = 'dsh-apr'
export const inject = ['tools']

let defineTool = (definition) => definition
try {
  const mod = await import('@deepseek-ai/dsh-tools')
  if (mod && typeof mod.defineTool === 'function') defineTool = mod.defineTool
} catch {
  // Shipped tool helpers may not resolve for every profile layout; plain definitions still register.
}

export function apply(ctx, config = {}) {
  const register = (scope) => {
    const tools = scope?.tools ?? ctx?.tools
    if (!tools || typeof tools.register !== 'function') return
    for (const definition of buildToolDefinitions(config)) {
      tools.register(defineTool(definition))
    }
  }
  if (typeof ctx?.inject === 'function') {
    ctx.inject(['tools'], (scope) => register(scope ?? ctx))
  } else {
    register(ctx)
  }
}
