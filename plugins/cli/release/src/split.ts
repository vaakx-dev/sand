import { definitionsIn, type FeatureDefinition, featureOf } from '@sand/config/contract'
import { type ModuleAssets, readManifest, workspacePackages } from '@sand/util/release'

interface Workspace {
  name: string
  dir: string
  path: string
  dependencies: string[]
}

interface Addon {
  id: string
  label: string
  summary: string
  needs: string[]
  parent?: string
  assets?: ModuleAssets
  home: Workspace
  packages: Workspace[]
}

interface Split {
  core: Workspace[]
  addons: Addon[]
}

const sandOf = async (workspace: Workspace) => (await readManifest(workspace.dir)).sand ?? {}

const rootFinder = (definitions: FeatureDefinition[]) => {
  const byId = new Map(definitions.map(definition => [definition.id, definition]))
  const rootOf = (id: string | undefined): string | undefined => {
    const definition = id === undefined ? undefined : byId.get(id)
    if (!definition) return undefined
    return definition.addon ? definition.id : rootOf(definition.parent)
  }
  return rootOf
}

const addonOf = (root: FeatureDefinition, definitions: FeatureDefinition[], rootOf: (id: string | undefined) => string | undefined) => {
  const own = definitions.filter(definition => rootOf(definition.id) === root.id)
  const parent = rootOf(root.parent)
  const needed = new Set([...own.flatMap(definition => definition.needs.flatMap(need => rootOf(need) ?? [])), ...(parent ? [parent] : [])])
  needed.delete(root.id)
  return { id: root.id, label: root.label, summary: root.summary, needs: [...needed].sort(), ...(parent && { parent }) }
}

const splitWorkspace = async (root: string): Promise<Split> => {
  const workspaces = await workspacePackages(root)
  const manifests = await Promise.all(workspaces.map(sandOf))
  const definitions = definitionsIn(manifests)
  const rootOf = rootFinder(definitions)
  const owners = manifests.map(sand => rootOf(featureOf(sand)))
  const addons = definitions.filter(definition => definition.addon).map(definition => {
    const index = manifests.findIndex(sand => !!sand.features && definition.id in sand.features)
    return {
      ...addonOf(definition, definitions, rootOf),
      home: workspaces[index]!,
      assets: manifests[index]!.assets,
      packages: workspaces.filter((_, i) => owners[i] === definition.id),
    }
  })
  return { core: workspaces.filter((_, index) => !owners[index]), addons: addons.toSorted((a, b) => a.id.localeCompare(b.id)) }
}

export { splitWorkspace, type Addon, type Workspace }