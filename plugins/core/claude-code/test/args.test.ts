import { APP_TOOL_TIMEOUT_MS } from '@sand/accounts/contract'
import { expect, test } from 'bun:test'
import { claudeEnv } from '../src/cli/args'

test('a short inherited MCP deadline cannot cut off tools before the app bridge does', () => {
  const previous = process.env.MCP_TOOL_TIMEOUT
  try {
    process.env.MCP_TOOL_TIMEOUT = '150000'
    expect(Number(claudeEnv().MCP_TOOL_TIMEOUT)).toBe(APP_TOOL_TIMEOUT_MS)
  } finally {
    if (previous === undefined) delete process.env.MCP_TOOL_TIMEOUT
    else process.env.MCP_TOOL_TIMEOUT = previous
  }
})
