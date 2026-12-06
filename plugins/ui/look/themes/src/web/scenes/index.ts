import type { SceneId } from '../../contract'
import { blueprint } from './blueprint'
import type { Scene } from './draw'
import { SCENE_FROST, type Frost } from './frost'
import { halftone } from './halftone'
import { skyline } from './skyline'
import { sunset } from './sunset'

export interface SceneSpec {
  draw: Scene
  frost: Frost
}

export const scenes: Record<SceneId, SceneSpec> = {
  blueprint: { draw: blueprint, frost: SCENE_FROST.blueprint },
  halftone: { draw: halftone, frost: SCENE_FROST.halftone },
  skyline: { draw: skyline, frost: SCENE_FROST.skyline },
  sunset: { draw: sunset, frost: SCENE_FROST.sunset },
}

export type { Colors, Scene } from './draw'
export type { Frost } from './frost'
