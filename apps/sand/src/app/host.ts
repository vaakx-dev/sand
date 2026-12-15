import { errorCode } from '@sand/util/fs'
import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

function lockHost(home: string) {
  mkdirSync(home, { recursive: true })
  const lock = new Database(join(home, 'host.lock'))
  try {
    lock.run('BEGIN EXCLUSIVE')
  } catch (error) {
    lock.close()
    if (errorCode(error) === 'SQLITE_BUSY') throw new Error('A sand host is already running in this home')
    throw error
  }
  return () => lock.close()
}

export { lockHost }
