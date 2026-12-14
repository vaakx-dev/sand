import { derive as reactiveDerive, sig as reactiveSig } from '@sand/reactive'
import { derive as vruiDerive, sig as vruiSig } from '@vaakx-dev/vrui'
import { expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installVruiBridge } from '../src/boot/vrui-bridge'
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

test('browser bundles @sand/ui and Tamagui without a Node process global', async () => {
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
    for (const [path, asset] of built.assets) {
      if (!path.endsWith('.js')) continue
      const code = new TextDecoder().decode(asset.body)
      expect(code.match(/(?<![\w$.])process\s*(?:\.|\[)/g) ?? []).toEqual([])
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('installVruiBridge synchronizes signals bidirectionally between @sand/reactive and VRUI', () => {
  const stop = installVruiBridge()
  try {
    const rSig = reactiveSig(1)
    const vFromR = vruiDerive(() => rSig.get() * 10)
    expect(vFromR.get()).toBe(10)
    rSig.set(2)
    expect(vFromR.get()).toBe(20)

    const vSig = vruiSig('a')
    const rFromV = reactiveDerive(() => `${vSig.get()}!`)
    expect(rFromV.get()).toBe('a!')
    vSig.set('b')
    expect(rFromV.get()).toBe('b!')
    vSig.set('c')
    expect(rFromV.get()).toBe('c!')
    vSig.set('d')
    expect(rFromV.get()).toBe('d!')

    vFromR.dispose()
    rFromV.dispose()
    rSig.dispose()
    vSig.dispose()
  } finally {
    stop()
  }
})
