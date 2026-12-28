import type { ToolSpec } from './llm'

export const APP_TOOL_TIMEOUT_MS = 90 * 60_000

export function toolFingerprint(tools: ToolSpec[]) {
  return Bun.hash(JSON.stringify(tools.map(({ name, description, inputSchema }) => [name, description, inputSchema]))).toString(36)
}

export const loadedTools = (tools: ToolSpec[]) => tools.filter(tool => !tool.deferred || tool.deferred.found)
