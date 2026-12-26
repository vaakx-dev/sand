import { runtimeDeps } from '@sand/boot/build'
import { compare } from '@sand/util'
import { type AddonListing, addonAsset, type AppFile, hashFiles, moduleFiles } from '@sand/util/release'
import { isRuntimeFile } from './inputs'
import { addonReadme, mediaFolder, type Picture } from './readme'
import type { Addon } from './split'

interface PackedAddon {
  listing: AddonListing
  bytes: Uint8Array
  pictures: Picture[]
}

const PROVIDED = new Set(['drydock', 'zod'])

const PLUGINS = 'plugins/'

const inside = (path: string, folder: string) => path.startsWith(`${folder}/`)

const ownFiles = (files: AppFile[], addon: Addon) =>
  files
    .filter(file => addon.packages.some(workspace => inside(file.path, workspace.path)) && !inside(file.path, mediaFolder(addon)))
    .map(file => ({ ...file, path: file.path.slice(PLUGINS.length) }))

const moduleBytes = async (root: string, addon: Addon) => {
  const deps = await runtimeDeps(root, { packages: addon.packages, provided: PROVIDED, assets: addon.assets })
  return moduleFiles(deps, isRuntimeFile)
}

const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher('sha256').update(bytes).digest('hex')

const packAddon = async (root: string, addon: Addon, files: AppFile[], version: string): Promise<PackedAddon> => {
  const contents = [...ownFiles(files, addon), ...(await moduleBytes(root, addon))].toSorted((a, b) => compare(a.path, b.path))
  const bytes = await new Bun.Archive(Object.fromEntries(contents.map(file => [file.path, file.bytes])), { compress: 'gzip' }).bytes()
  const { readme, pictures, cover } = await addonReadme(addon)
  const { id, label, summary, needs, parent } = addon
  const listing = {
    id,
    label,
    summary,
    version,
    sand: `>=${version}`,
    needs,
    ...(parent && { parent }),
    file: addonAsset(id),
    size: bytes.length,
    sha256: sha256(bytes),
    hash: hashFiles(contents),
    readme,
    pictures: pictures.map(picture => picture.file),
    ...(cover && { cover: cover.file }),
  }
  return { listing, bytes, pictures: cover ? [...pictures, cover] : pictures }
}

export { inside, packAddon }
