import { chmod, link, writeFile } from 'node:fs/promises'
import { errorCode } from './errors'
import { removeQuietly } from './exists'
import { replaceFile } from './replace'

async function publishPrivate(path: string, data: string | Uint8Array, publish: typeof replaceFile) {
  const temporary = `${path}.${Bun.randomUUIDv7()}.tmp`
  try {
    await writeFile(temporary, data, { mode: 0o600 })
    if (process.platform !== 'win32') await chmod(temporary, 0o600)
    await publish(temporary, path)
  } catch (error) {
    await removeQuietly(temporary)
    throw error
  }
}

function writePrivateAtomic(path: string, data: string | Uint8Array) {
  return publishPrivate(path, data, replaceFile)
}

async function createPrivateJson(path: string, value: unknown) {
  try {
    await publishPrivate(path, JSON.stringify(value), async (temporary, target) => {
      await link(temporary, target)
      await removeQuietly(temporary)
    })
    return true
  } catch (error) {
    if (errorCode(error) === 'EEXIST') return false
    throw error
  }
}

function writePrivateJson(path: string, value: unknown) {
  return writePrivateAtomic(path, `${JSON.stringify(value, null, 2)}\n`)
}

export { createPrivateJson, writePrivateAtomic, writePrivateJson }
