import { chmod, writeFile } from 'node:fs/promises'
import { removeQuietly } from './exists'
import { replaceFile } from './replace'

async function writePrivateAtomic(path: string, data: string | Uint8Array) {
  const temporary = `${path}.${Bun.randomUUIDv7()}.tmp`
  try {
    await writeFile(temporary, data, { mode: 0o600 })
    if (process.platform !== 'win32') await chmod(temporary, 0o600)
    await replaceFile(temporary, path)
  } catch (error) {
    await removeQuietly(temporary)
    throw error
  }
}

function writePrivateJson(path: string, value: unknown) {
  return writePrivateAtomic(path, `${JSON.stringify(value, null, 2)}\n`)
}

export { writePrivateAtomic, writePrivateJson }
