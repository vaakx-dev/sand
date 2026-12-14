const colorVar = (role: string, shade: number) => `var(--vrui-color-${role}-${shade})`
import type { Theme } from '../contract'
import { safeCss } from '../css'
import { SCENE_FROST, type Frost } from './scenes/frost'

const mix = (role: string, shade: number, percent: number) => `color-mix(in oklab, ${colorVar(role, shade)} ${percent}%, transparent)`

const part = (name: string) => `[data-part="${name}"]`

const blur = (px: number) => `backdrop-filter: blur(${px}px) saturate(1.4); -webkit-backdrop-filter: blur(${px}px) saturate(1.4);`

const noBlur = 'backdrop-filter: none; -webkit-backdrop-filter: none;'

const phoneFrost = ({ side, panel }: Frost) => `
@media (pointer: coarse), (max-width: 600px) {
  ${part('sidebar')}, ${part('app')} .bg-neutral-950 { background-color: ${mix('neutral', 950, Math.min(96, side + 18))} !important; ${noBlur} }
  ${part('app')} .bg-neutral-800 { background-color: ${mix('neutral', 800, Math.min(94, panel + 20))} !important; ${noBlur} }
  ${part('aside')} { ${blur(12)} }
  ${part('sheet')}, ${part('main')} > ${part('header')} { ${blur(10)} }
}
`

const frosted = (frost: Frost) => `
${part('app')} { background: transparent !important; }
${part('main')} { background: ${mix('neutral', 900, frost.main)}; }
${part('sidebar')}, ${part('aside')}, ${part('app')} .bg-neutral-950 { background-color: ${mix('neutral', 950, frost.side)} !important; ${blur(24)} }
${part('app')} .bg-neutral-800, ${part('sheet')} { background-color: ${mix('neutral', 800, frost.panel)} !important; ${blur(18)} }
${part('composer')} { box-shadow: 0 0 0 1px ${mix('neutral', 50, 7)} inset, 0 8px 30px -12px rgb(0 0 0 / .35); }
${part('settings')} { background: ${mix('neutral', 900, 62)}; }
${part('main')} > ${part('header')} { background: ${mix('neutral', 900, frost.head)}; ${blur(16)} }
${part('main')} [data-fade] { background: linear-gradient(to top, ${mix('neutral', 900, frost.main)} 55%, transparent) !important; }
${part('main')} [data-fade="top"] { background: linear-gradient(to bottom, ${mix('neutral', 900, frost.main)}, transparent) !important; }
${part('sidebar')} [data-fade], ${part('aside')} [data-fade] { display: none; }
${phoneFrost(frost)}
`

const messages = `${part('user-message')} { background-color: color-mix(in oklab, ${colorVar('accent', 500)} 20%, ${mix('neutral', 800, 72)}) !important; }`

export const sceneCanvasStyle = 'position: fixed; inset: 0; z-index: -1; pointer-events: none; width: 100vw; height: 100vh;'

export const pageCss = (theme: Theme) => [messages, theme.scene ? frosted(SCENE_FROST[theme.scene]) : '', theme.css ? safeCss(theme.css) : ''].join('\n')
