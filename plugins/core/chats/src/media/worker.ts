import { Database } from 'bun:sqlite'
import { backfill } from './used'

self.onmessage = async ({ data }: MessageEvent<string>) => {
  try {
    using db = new Database(data, { readwrite: true })
    db.run('pragma synchronous = normal')
    await backfill(db)
    postMessage(null)
  } catch (error) {
    postMessage(String(error))
  }
}
