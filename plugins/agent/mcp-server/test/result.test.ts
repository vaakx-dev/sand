import { expect, test } from 'bun:test'
import { resultText } from '../src/contract'

test('a tool that answers with text reaches the agent as that text; other answers as JSON', () => {
  expect(resultText('Saved "notes.md" to C:\\docs')).toBe('Saved "notes.md" to C:\\docs')
  expect(resultText({ path: 'C:\\docs' })).toBe('{"path":"C:\\\\docs"}')
  expect(resultText(undefined)).toBe('{"ok":true}')
})
