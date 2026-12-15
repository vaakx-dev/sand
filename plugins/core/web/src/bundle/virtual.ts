import { fileHash } from '@sand/util/fs'
import type { BunPlugin } from 'bun'
import type { Extension } from '../extensions/discover'

const DEFERRED_PREFIX = 'sand:deferred/'

const describe = ({ id, builtin, defer, label, summary }: Extension) => ({ id, builtin, ...(defer && { defer }), label, summary })

const deferredGroups = (bundled: Extension[]) => {
  const groups = new Map<string, Extension[]>()
  for (const extension of bundled) {
    if (!extension.defer) continue
    const list = groups.get(extension.defer) ?? []
    list.push(extension)
    groups.set(extension.defer, list)
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))
}

export const manifestSource = (extensions: Extension[], bundled: Extension[], problems: string[]) => {
  const eager = bundled.filter(extension => !extension.defer)
  const groups = deferredGroups(bundled)
  const loaders = groups
    .map(([group]) => `${JSON.stringify(group)}: () => import(${JSON.stringify(`${DEFERRED_PREFIX}${group}`)})`)
    .join(', ')
  return [
    ...eager.map((extension, index) => `import extension${index} from ${JSON.stringify(extension.entry)}`),
    `export const problems = ${JSON.stringify(problems)}`,
    `const plugins = { ${eager.map((extension, index) => `${JSON.stringify(extension.id)}: extension${index}`).join(', ')} }`,
    `export const deferredLoaders = { ${loaders} }`,
    `export const extensions = ${JSON.stringify(extensions.map(describe))}.map(info => ({ ...info, ...(plugins[info.id] && { plugin: plugins[info.id] }) }))`,
  ].join('\n')
}

export const deferredSource = (bundled: Extension[]): Record<string, string> =>
  Object.fromEntries(
    deferredGroups(bundled).map(([group, members]) => [
      group,
      [
        ...members.map((extension, index) => `import deferred${index} from ${JSON.stringify(extension.entry)}`),
        `export const plugins = { ${members.map((extension, index) => `${JSON.stringify(extension.id)}: deferred${index}`).join(', ')} }`,
      ].join('\n'),
    ]),
  )

const standaloneCopies = async (extensions: Extension[]) => {
  const entries = new Map<string, string>()
  for (const extension of extensions) {
    if (!extension.addon) continue
    for (const name of extension.standalone ?? []) {
      try {
        entries.set(Bun.resolveSync(name, extension.dir), name)
      } catch {}
    }
  }
  const first = new Map<string, string>()
  const copies = new Map<string, string>()
  if (entries.size < 2) return copies
  for (const [path, name] of entries) {
    const key = name + ':' + fileHash(await Bun.file(path).bytes())
    const original = first.get(key)
    if (original) copies.set(path, original)
    else first.set(key, path)
  }
  return copies
}

export const virtualModules = (
  sources: { extensions: string; deferred: Record<string, string> },
  shared: Record<string, string>,
  extensions: Extension[],
): BunPlugin => ({
  name: 'sand-web',
  async setup(build) {
    build.onResolve({ filter: /^sand:(extensions|deferred\/.+)$/ }, ({ path }) => ({ path, namespace: 'sand' }))
    build.onLoad({ filter: /.*/, namespace: 'sand' }, ({ path }) => ({
      contents: path.startsWith(DEFERRED_PREFIX)
        ? (sources.deferred[path.slice(DEFERRED_PREFIX.length)] ?? 'export const plugins = {}')
        : sources.extensions,
      loader: 'ts',
    }))
    const copies = await standaloneCopies(extensions)
    for (const [path, original] of copies) {
      const source = JSON.stringify(original)
      build.onLoad({ filter: new RegExp('^' + RegExp.escape(path) + '$') }, () => ({
        loader: 'js',
        contents: `export { default } from ${source}; export * from ${source}`,
      }))
    }
    const names = Object.keys(shared).map(name => name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'))
    build.onResolve({ filter: new RegExp(`^(${names.join('|')})$`) }, ({ path }) => ({ path: shared[path]! }))
  },
})
