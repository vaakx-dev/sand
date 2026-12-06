import type { SceneId } from '../../contract'

interface Frost {
  main: number
  side: number
  panel: number
  head: number
}

const frost = (main: number, panel = 70): Frost => ({ main, side: 74, panel, head: 50 })

const SCENE_FROST: Record<SceneId, Frost> = {
  blueprint: frost(30),
  halftone: frost(55, 74),
  skyline: frost(20),
  sunset: frost(25),
}

export { SCENE_FROST, type Frost }
