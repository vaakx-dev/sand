import { readServerInfo, serverInfoFile } from '@sand/boot'
import { writePrivateJson } from '@sand/util/fs'
import { rm } from 'node:fs/promises'
import type { ServerInfo } from './contract'

export const writeServerInfo = (home: string, urls: string[]) => {
  const info: ServerInfo = { url: urls[0]!, urls, pid: process.pid }
  return writePrivateJson(serverInfoFile(home), info)
}

export async function removeServerInfo(home: string) {
  const info = await readServerInfo(home)
  if (info?.pid === process.pid) await rm(serverInfoFile(home), { force: true })
}
