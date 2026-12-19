import { freemem, totalmem } from 'node:os'
import { probe } from './probe'

interface Memory {
  totalBytes: number
  freeBytes: number
}

const memoryLevel = async () => {
  const percent = Number(await probe(['sysctl', '-n', 'kern.memorystatus_level']))
  return percent >= 0 && percent <= 100 ? percent / 100 : undefined
}

const macFreeBytes = async (totalBytes: number) => {
  const level = await memoryLevel()
  return level === undefined ? freemem() : Math.round(level * totalBytes)
}

const memory = async (): Promise<Memory> => {
  const totalBytes = totalmem()
  const freeBytes = process.platform === 'darwin' ? await macFreeBytes(totalBytes) : freemem()
  return { totalBytes, freeBytes }
}

export { memory, type Memory }
