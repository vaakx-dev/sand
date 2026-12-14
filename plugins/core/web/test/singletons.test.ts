import { expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bundle, sharedModules } from '../src/bundle/build'

test('bundler registers React, Tamagui, @sand/ui, and @sand/reactive as shared singletons', () => {
  const resolved: Record<string, string> = sharedModules([], {})
  const required = [
    'react',
    'react-dom',
    'react-dom/client',
    'react/jsx-runtime',
    'react/jsx-dev-runtime',
    '@tamagui/core',
    '@sand/ui',
    '@sand/reactive',
  ]

  for (const name of required) {
    const target = resolved[name]
    expect(target).toBeDefined()
    expect(existsSync(target!)).toBe(true)
  }
})

test('bundler compiles a TSX extension importing @sand/ui and @sand/reactive', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sand-tsx-ext-'))
  try {
    const entry = join(dir, 'index.tsx')
    writeFileSync(
      entry,
      [
        "import { sig, useSignal } from '@sand/reactive'",
        "import { Button, mountReact } from '@sand/ui'",
        'const count = sig(1)',
        'function View() {',
        '  const value = useSignal(count)',
        '  return <Button variant="primary">{value}</Button>',
        '}',
        'export default {',
        "  name: 'tsx-smoke',",
        '  apply() {',
        "    if (typeof document !== 'undefined') mountReact(<View />, document.body)",
        '  },',
        '}',
      ].join('\n'),
    )
    const built = await bundle(
      [
        {
          id: 'tsx-smoke',
          builtin: true,
          dir,
          entry,
          modules: {},
          label: 'TSX Smoke',
          summary: 'Smoke test',
        },
      ],
      {},
    )
    expect(built.problems).toEqual([])
    expect(built.failed).toEqual({})
    expect(built.bundled).toContain('tsx-smoke')
    expect(built.assets.size).toBeGreaterThan(0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
