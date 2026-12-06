import type { BunPlugin } from 'bun'
import type { Extension } from '../extensions/discover'

const describe = ({ id, builtin, label, summary }: Extension) => ({ id, builtin, label, summary })

export const manifestSource = (extensions: Extension[], bundled: Extension[], problems: string[]) => {
  const eager = bundled.filter(extension => !extension.defer)
  const deferred = bundled.filter(extension => extension.defer)
  return [
    ...eager.map((extension, index) => `import extension${index} from ${JSON.stringify(extension.entry)}`),
    `export const problems = ${JSON.stringify(problems)}`,
    `const plugins = { ${eager.map((extension, index) => `${JSON.stringify(extension.id)}: extension${index}`).join(', ')} }`,
    `const loaders = { ${deferred.map(extension => `${JSON.stringify(extension.id)}: () => import(${JSON.stringify(extension.entry)})`).join(', ')} }`,
    `export const extensions = ${JSON.stringify(extensions.map(describe))}.map(info => ({ ...info, ...(plugins[info.id] && { plugin: plugins[info.id] }), ...(loaders[info.id] && { load: loaders[info.id] }) }))`,
  ].join('\n')
}

export const virtualModules = (manifest: string, shared: Record<string, string>): BunPlugin => ({
  name: 'sand-web',
  setup(build) {
    build.onResolve({ filter: /^sand:extensions$/ }, () => ({ path: 'sand:extensions', namespace: 'sand' }))
    build.onLoad({ filter: /.*/, namespace: 'sand' }, () => ({ contents: manifest, loader: 'ts' }))
    const names = Object.keys(shared).map(name => name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'))
    build.onResolve({ filter: new RegExp(`^(${names.join('|')})$`) }, ({ path }) => ({ path: shared[path]! }))
  },
})
