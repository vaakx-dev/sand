import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { packAddon } from '../src/addon'

test('add-on dependency archives keep runtime code and licenses without development files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'addon-'))
  try {
    const home = { name: 'sample', path: 'plugins/sample', dir: join(root, 'plugins/sample'), dependencies: ['example-lib'] }
    const addon = { id: 'sample', label: 'Sample', summary: 'Sample', needs: [], home, packages: [home] }
    await Bun.write(join(root, 'package.json'), JSON.stringify({ workspaces: ['plugins/*'] }))
    await Bun.write(join(home.dir, 'package.json'), JSON.stringify({ name: home.name }))
    await Bun.write(join(home.dir, 'README.md'), 'Sample')
    const lib = join(root, 'node_modules/example-lib')
    await Bun.write(join(lib, 'package.json'), JSON.stringify({ name: 'example-lib', version: '1.0.0' }))
    for (const path of ['index.js', 'LICENSE', 'test/case.js', 'src/parse.test.ts', 'fixtures/sample.json', 'docs/page.md', 'bench/run.js']) {
      await Bun.write(join(lib, path), path)
    }
    const { bytes } = await packAddon(root, addon, [], '1.0.0')
    const entries = await new Bun.Archive(bytes).files()
    expect([...entries.keys()].sort()).toEqual(['node_modules/example-lib/LICENSE', 'node_modules/example-lib/index.js', 'node_modules/example-lib/package.json'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
