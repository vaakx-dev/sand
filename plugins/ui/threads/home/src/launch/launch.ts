import { palette } from '@sand/palette/contract'
import { chosen } from '../integrations/chosen'
import { projectPage } from '../palette/projects'
import { moveDraft, openDraft, type StartParts } from './start'

export const lastPlace = ({ folders, threads }: StartParts) => {
  const last = chosen.get()
  const device = last?.device ?? threads.device()
  const path = last?.path ?? ''
  const kept = Boolean(path && folders.active().some(folder => folder.folders[device] === path))
  return { path: kept ? path : '', device }
}

export const newThread = (parts: StartParts) => {
  const { path, device } = lastPlace(parts)
  return openDraft(parts, path, device)
}

export const chooseDraftPlace = (parts: StartParts, draft: string) => parts.ctx.get(palette)?.open(projectPage(parts, moveDraft(parts, draft)))
