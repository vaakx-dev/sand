import type { Snapshot, Use } from './contract'

const MB = 1024 * 1024
const GB = 1024 * MB
const SHARE_STEPS = 1000

const bytesStep = (bytes: number) => (bytes >= 100 * GB ? GB : bytes >= GB ? GB / 10 : MB)

const shownBytes = (bytes: number) => Math.round(Math.round(bytes / bytesStep(bytes)) * bytesStep(bytes))

const stepped = (fraction: number, steps: number) => Math.round(fraction * steps) / steps

const shownUse = <T extends Use>(use: T): T => ({ ...use, bytes: shownBytes(use.bytes), cpu: stepped(use.cpu, SHARE_STEPS) })

const shown = (report: Snapshot): Snapshot => ({
  ...report,
  totalBytes: shownBytes(report.totalBytes),
  freeBytes: shownBytes(report.freeBytes),
  cpu: stepped(report.cpu, SHARE_STEPS),
  chats: report.chats.map(chat => ({ ...shownUse(chat), trees: chat.trees.map(shownUse) })),
  sand: { ...shownUse(report.sand), parts: report.sand.parts.map(shownUse) },
  other: shownUse(report.other),
})

export { GB, MB, SHARE_STEPS, shown }
