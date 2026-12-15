import { appRoot } from '@sand/boot'
import { compare } from '@sand/util'
import {
  type AddonCatalog,
  addonCatalogAsset,
  androidAsset,
  type AppFile,
  appVersion,
  bundleAsset,
  readApp,
  releaseAsset,
  type ReleaseManifest,
  stampAsset,
} from '@sand/util/release'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { inside, packAddon } from './addon'
import { packBundle } from './bundle'
import { buildHistory } from './history'
import { isCoreInput } from './inputs'
import { splitWorkspace } from './split'
import { contractStub, type Stub } from './stub'

interface ReleaseOptions {
  tag?: string
  name?: string
}

const USAGE = 'usage: sand release-assets <folder> [--tag <tag>] [--name <name>]'

function sha256(bytes: Uint8Array): string {
  return new Bun.CryptoHasher('sha256').update(bytes).digest('hex')
}

async function androidSha256(folder: string): Promise<string | undefined> {
  const file = Bun.file(join(folder, androidAsset))
  if (!(await file.exists())) return undefined
  return sha256(await file.bytes())
}

const coreFiles = (files: AppFile[], folders: string[], stubs: Stub[]) => {
  const kept = new Set(stubs.flatMap(stub => stub.files))
  const manifests = stubs.map(stub => ({ path: `${stub.workspace.path}/package.json`, bytes: stub.manifest }))
  const core = files.filter(file => kept.has(file.path) || !folders.some(folder => inside(file.path, folder)))
  return [...core, ...manifests].toSorted((a, b) => compare(a.path, b.path))
}

const releaseAssets = async ([folder]: string[], options: ReleaseOptions = {}) => {
  if (!folder) throw new Error(USAGE)
  const out = resolve(folder)
  await mkdir(out, { recursive: true })
  const root = appRoot(Bun.main)
  const [{ core, addons }, version] = await Promise.all([splitWorkspace(root), appVersion(root)])
  const addonRoots = addons.flatMap(addon => addon.packages.map(workspace => workspace.path))
  const app = await readApp(root, path => isCoreInput(path) || addonRoots.some(folder => inside(path, folder)))
  const stubs = await Promise.all(addons.flatMap(addon => addon.packages).map(contractStub))
  const packed = await Promise.all(addons.map(addon => packAddon(root, addon, app.files, version)))
  const parts = {
    files: coreFiles(app.files, addonRoots, stubs),
    latest: app.latest,
    packages: [...core.filter(workspace => isCoreInput(workspace.path)), ...stubs.map(stub => stub.workspace)],
    addons: Object.fromEntries(packed.map(({ listing }) => [listing.id, listing.hash])),
  }
  const { stamp, bytes } = await packBundle(root, parts, await buildHistory(root))
  await Bun.write(join(out, bundleAsset), bytes)
  await Bun.write(join(out, stampAsset), JSON.stringify(stamp))
  const tag = options.tag ?? `v${version}`
  const name = options.name ?? tag
  const apkHash = await androidSha256(out)
  const manifest: ReleaseManifest = {
    tag,
    name,
    publishedAt: Date.now(),
    build: stamp,
    bundle: { size: bytes.length, sha256: sha256(bytes) },
    catalog: true,
    ...(apkHash && { android: { sha256: apkHash } }),
  }
  await Bun.write(join(out, releaseAsset), `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`build ${stamp.id} (Bun ${stamp.bun}): ${join(out, bundleAsset)} (${bytes.length} bytes), ${join(out, stampAsset)}, ${join(out, releaseAsset)}`)
  for (const { listing, bytes: addonBytes, pictures } of packed) {
    await Bun.write(join(out, listing.file), addonBytes)
    for (const picture of pictures) await Bun.write(join(out, picture.file), picture.bytes)
  }
  const catalog: AddonCatalog = { addons: packed.map(({ listing }) => listing) }
  await Bun.write(join(out, addonCatalogAsset), `${JSON.stringify(catalog, null, 2)}\n`)
  console.log(`${packed.length} add-ons (${packed.reduce((sum, { listing }) => sum + listing.size, 0)} bytes), ${join(out, addonCatalogAsset)}`)
}

export { releaseAssets }
