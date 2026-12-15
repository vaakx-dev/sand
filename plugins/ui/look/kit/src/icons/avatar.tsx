import type { ProjectLook } from '@sand/project/contract'
import { duneIcon } from './dunes'

export const appIcon = (size = 20) => (
  <img src={`/icons/${size > 32 ? '128x128@2x.png' : '64x64.png'}`} alt="" width={size} height={size} draggable={false} className="shrink-0" />
)

export const projectIcon = (name: string, look: ProjectLook = {}, size = 16) => {
  if (look.quick)
    return (
      <svg viewBox="0 0 16 16" width={size} height={size} className="shrink-0 text-neutral-400">
        <circle cx={8} cy={8} r={6.25} fill="none" stroke="currentColor" strokeWidth={1.5} pathLength={16} strokeDasharray="1.25 0.75" />
      </svg>
    )
  if (look.app) return appIcon(size)
  return (
    <img
      src={look.file || duneIcon(name, look)}
      alt=""
      width={size}
      height={size}
      draggable={false}
      className={size > 32 ? 'shrink-0 rounded-xl' : 'shrink-0 rounded-sm'}
    />
  )
}
