import { errorCode, fileHash, moveFresh, removeFolder } from '@sand/util/fs'
import { Zip } from '@sand/zip'
import { chmod, mkdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const VERSION = 'v0.2.9'
const RELEASE = `https://github.com/h4ckf0r0day/obscura/releases/download/${VERSION}`
const DOWNLOAD_MS = 120_000
const BUILDS: Record<string, [string, string]> = {
  'win32-x64': ['x86_64-windows', 'be01f311fa7cd534d1d3eee4233868f856d3d24238d9f44f4a5c6a0a09b61646'],
  'linux-x64': ['x86_64-linux', '4404ed0ca6f96152a1f57aae2dc3dd41e138da16ac5182d03cdec97a2de28d2f'],
  'linux-arm64': ['aarch64-linux', '9095f97a6d6c6dfed88a95bc8ee2eb91d2a7d002dbe9f25d64d511a7cc7657ea'],
  'darwin-x64': ['x86_64-macos', '5631003d84d03a572804bb7e2396d141b1512d09c2571ed83ad8368cf8a9fa34'],
  'darwin-arm64': ['aarch64-macos', '6b45f77a990d68713b5bbc3b36e0e2624cd5b67db8e3f7374b63983e58be0f75'],
}

function assetFor(platform: string, arch: string) {
  const build = BUILDS[`${platform}-${arch}`]
  if (!build) return
  const [target, hash] = build
  const windows = platform === 'win32'
  const name = `obscura-${target}-stealth.${windows ? 'zip' : 'tar.gz'}`
  return { url: `${RELEASE}/${name}`, hash, binary: windows ? 'obscura.exe' : 'obscura' }
}

type Asset = NonNullable<ReturnType<typeof assetFor>>

async function unpack(bytes: Uint8Array<ArrayBuffer>, asset: Asset, folder: string) {
  if (fileHash(bytes) !== asset.hash) throw new Error('Obscura download failed its checksum')
  if (asset.url.endsWith('.zip')) {
    const zip = new Zip(bytes, { entryBytes: 200 * 1024 ** 2, totalBytes: 400 * 1024 ** 2 })
    for (const file of ['obscura.exe', 'obscura-worker.exe', 'msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll']) {
      await Bun.write(join(folder, file), await zip.bytes(file))
    }
    return
  }
  const files = await new Bun.Archive(bytes).files()
  for (const name of ['obscura', 'obscura-worker']) {
    const file = files.get(name)
    if (!file) throw new Error(`Obscura archive is missing ${name}`)
    await Bun.write(join(folder, name), file)
    await chmod(join(folder, name), 0o755)
  }
}

async function install(folder: string, asset: Asset, signal: AbortSignal) {
  const staging = `${folder}.installing`
  try {
    await mkdir(staging)
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') throw error
    const lock = await stat(staging).catch(error => {
      if (errorCode(error) !== 'ENOENT') throw error
    })
    if (lock && Date.now() - lock.mtimeMs > DOWNLOAD_MS * 2) await removeFolder(staging)
    return
  }
  try {
    if (await Bun.file(join(folder, asset.binary)).exists()) return await removeFolder(staging)
    const response = await fetch(asset.url, { signal: AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_MS)]) })
    if (!response.ok) throw new Error(`Obscura download returned HTTP ${response.status}`)
    await unpack(new Uint8Array(await response.arrayBuffer()), asset, staging)
    signal.throwIfAborted()
    await moveFresh(staging, folder)
  } catch (error) {
    await removeFolder(staging)
    throw error
  }
}

class Installer {
  readonly #folder: string
  readonly #asset = assetFor(process.platform, process.arch)
  readonly #stop = new AbortController()
  readonly #report: (error: unknown) => void
  #pending?: Promise<void>
  #retryAt = 0

  constructor(home: string, report: (error: unknown) => void) {
    this.#folder = join(home, 'web', 'obscura', VERSION)
    this.#report = report
  }

  async executable() {
    if (!this.#asset) return
    const path = join(this.#folder, this.#asset.binary)
    if (await Bun.file(path).exists()) return path
    if (this.#pending || Date.now() < this.#retryAt || this.#stop.signal.aborted) return
    const asset = this.#asset
    this.#pending = mkdir(dirname(this.#folder), { recursive: true })
      .then(() => install(this.#folder, asset, this.#stop.signal))
      .catch(error => {
        this.#retryAt = Date.now() + 60_000
        if (!this.#stop.signal.aborted) this.#report(error)
      })
      .finally(() => { this.#pending = undefined })
  }

  async close() {
    this.#stop.abort()
    await this.#pending
  }
}

export { assetFor, install, Installer }
