import { chmod, writeFile } from 'node:fs/promises'
import { removeQuietly } from './exists'
import { replaceFile } from './replace'

async function writePrivateJson(path: string, value: unknown) {
  const temporary = `${path}.${Bun.randomUUIDv7()}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
    if (process.platform !== 'win32') await chmod(temporary, 0o600)
    await replaceFile(temporary, path)
  } catch (error) {
    await removeQuietly(temporary)
    throw error
  }
}

export { writePrivateJson }
