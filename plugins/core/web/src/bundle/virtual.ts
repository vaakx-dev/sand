import type { BunPlugin } from 'bun'
import type { Extension } from '../extensions/discover'

const describe = ({ id, builtin, defer, label, summary }: Extension) => ({ id, builtin, ...(defer && { defer: true }), label, summary })

export const manifestSource = (extensions: Extension[], bundled: Extension[], problems: string[]) => {
  const eager = bundled.filter(extension => !extension.defer)
  const hasDeferred = bundled.some(extension => extension.defer)
  return [
    ...eager.map((extension, index) => `import extension${index} from ${JSON.stringify(extension.entry)}`),
    `export const problems = ${JSON.stringify(problems)}`,
    `const plugins = { ${eager.map((extension, index) => `${JSON.stringify(extension.id)}: extension${index}`).join(', ')} }`,
    `export const loadDeferred = ${hasDeferred ? "() => import('sand:deferred')" : 'undefined'}`,
    `export const extensions = ${JSON.stringify(extensions.map(describe))}.map(info => ({ ...info, ...(plugins[info.id] && { plugin: plugins[info.id] }) }))`,
  ].join('\n')
}

export const deferredSource = (bundled: Extension[]) => {
  const deferred = bundled.filter(extension => extension.defer)
  return [
    ...deferred.map((extension, index) => `import deferred${index} from ${JSON.stringify(extension.entry)}`),
    `export const plugins = { ${deferred.map((extension, index) => `${JSON.stringify(extension.id)}: deferred${index}`).join(', ')} }`,
  ].join('\n')
}

export const virtualModules = (sources: { extensions: string; deferred: string }, shared: Record<string, string>): BunPlugin => ({
  name: 'sand-web',
  setup(build) {
    build.onResolve({ filter: /^sand:(extensions|deferred)$/ }, ({ path }) => ({ path, namespace: 'sand' }))
    build.onLoad({ filter: /.*/, namespace: 'sand' }, ({ path }) => ({
      contents: path === 'sand:deferred' ? sources.deferred : sources.extensions,
      loader: 'ts',
    }))
    const names = Object.keys(shared).map(name => name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'))
    build.onResolve({ filter: new RegExp(`^(${names.join('|')})$`) }, ({ path }) => ({ path: shared[path]! }))
  },
})
