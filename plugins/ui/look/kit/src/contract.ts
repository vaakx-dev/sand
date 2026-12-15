import type { MenuAction } from '@sand/ui-shell/contract'
import { service } from 'drydock'
import type { kit as kitImpl } from './kit'

export {
  alongWay,
  canScrollToward,
  direction,
  editing,
  followDrag as follow,
  fromSystemEdge,
  onSelection,
  selectingIn,
  watchSwipes,
  reportScrollIntent,
  watchScrollWay,
  type Drag,
  type FaceState,
} from '@sand/ui'
export { zoomGesture, type Point, type ZoomChange, type ZoomTarget } from './gesture/zoom'
export { ZoomControl, type ZoomRange } from './zoom/control'

export type Kit = typeof kitImpl

export interface MenuSpec {
  title: string
  subtitle?: string
  actions: MenuAction[]
}

export type { ContextMenu } from './context-menu/menu'
export type { HeadingAction } from './heads/text'
export type { IconName } from './icons/lucide'
export type { Tone } from './marks/tones'
export type { StepState } from './marks/marks'
export type { BannerTone, EmptyAction } from './states/states'
export type { Choice } from './rows/settings'
export type { Surface } from './surface'

export const kit = service<Kit>('kit')
