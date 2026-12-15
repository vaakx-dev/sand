import { collectScope, onRaf, type Sig } from '@sand/reactive'
import type { SandThemeMode } from '@sand/ui'
import { sandLightPalette, sandPalette, type Theme, theme as themeService } from '@sand/ui-theme/contract'
import { type Context, inspector } from 'drydock'
import { systemBars } from '../contract'

interface NativeBridge {
  postMessage(message: string): void
}

type SurfaceReader = () => string | undefined

const HEX_6 = /^#[0-9a-f]{6}$/i
const HEX_3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i
const RGB = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)$/i
const MAX_RESOLVED_CACHE = 64

const resolvedCache = new Map<string, string | undefined>()

const hexChannel = (value: number) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')

const rgbHex = (red: number, green: number, blue: number) => `#${hexChannel(red)}${hexChannel(green)}${hexChannel(blue)}`

let sampler: CanvasRenderingContext2D | null | undefined

const sampleContext = () => {
  if (sampler !== undefined) return sampler
  const canvasEl = document.createElement('canvas')
  canvasEl.width = 1
  canvasEl.height = 1
  sampler = canvasEl.getContext('2d', { willReadFrequently: true })
  return sampler
}

const compositeHex = (color: string, base: string | undefined) => {
  const context = sampleContext()
  if (!context) return base
  context.clearRect(0, 0, 1, 1)
  if (base) {
    context.fillStyle = base
    context.fillRect(0, 0, 1, 1)
  }
  context.fillStyle = color
  context.fillRect(0, 0, 1, 1)
  const [red = 0, green = 0, blue = 0, alpha = 0] = context.getImageData(0, 0, 1, 1).data
  return alpha === 0 ? base : rgbHex(red, green, blue)
}

const resolveHex = (color: string, base: string | undefined): string | undefined => {
  const trimmed = color.trim()
  if (!trimmed || trimmed === 'transparent') return base
  if (HEX_6.test(trimmed)) return trimmed.toLowerCase()
  const short = HEX_3.exec(trimmed)
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase()
  const rgb = RGB.exec(trimmed)
  if (rgb) {
    const alpha = rgb[4] === undefined ? 1 : Number(rgb[4])
    if (alpha === 0) return base
    if (alpha >= 1) return rgbHex(Number(rgb[1]), Number(rgb[2]), Number(rgb[3]))
  }
  const cacheKey = `${base ?? ''}\0${trimmed}`
  if (resolvedCache.has(cacheKey)) return resolvedCache.get(cacheKey)
  const resolved = compositeHex(trimmed, base)
  if (resolvedCache.size >= MAX_RESOLVED_CACHE) resolvedCache.clear()
  resolvedCache.set(cacheKey, resolved)
  return resolved
}

const syncThemeColorMeta = (background: string) => {
  const metas = document.head.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
  if (metas.length > 0) {
    for (const meta of metas) meta.content = background
    return
  }
  const meta = document.createElement('meta')
  meta.name = 'theme-color'
  meta.content = background
  document.head.appendChild(meta)
}

const syncNativeBars = (background: string, mode: Theme['mode']) => {
  const bridge = (window as { sandApp?: NativeBridge }).sandApp
  bridge?.postMessage(JSON.stringify({ kind: 'theme', background, mode }))
}

const syncSystemBars = (background: string, mode: Theme['mode'], modeChanged: boolean) => {
  syncThemeColorMeta(background)
  syncNativeBars(background, mode)
  if (modeChanged) document.documentElement.style.colorScheme = mode
  document.documentElement.style.backgroundColor = background
  document.body.style.backgroundColor = background
}

const report = (ctx: Context, error: unknown) => {
  const provider = ctx.get(inspector)?.services().find(service => service.id === themeService.id && service.active)?.provider ?? 'theme'
  console.error(`[${provider}]`, error)
}

const applyPalette = ({ palette, mode, page }: Theme) => {
  const root = document.documentElement
  const classes = page.split(/\s+/).filter(name => name && !document.body.classList.contains(name))
  const defaults: Record<string, Record<string, string>> = mode === 'light' ? sandLightPalette : sandPalette
  const properties: string[] = []
  root.dataset.sandTheme = mode
  document.body.classList.add(...classes)
  for (const [role, shades] of Object.entries(palette)) {
    for (const [shade, value] of Object.entries(shades)) {
      if (defaults[role]?.[shade] === value) continue
      const property = `--sand-color-${role}-${shade}`
      root.style.setProperty(property, value)
      properties.push(property)
    }
  }
  return () => {
    for (const property of properties) root.style.removeProperty(property)
    document.body.classList.remove(...classes)
  }
}

const paintPage = (ctx: Context, themeMode?: Sig<SandThemeMode>) => {
  let baseBackground: string | undefined
  let currentMode: Theme['mode'] | undefined
  let lastBackground: string | undefined
  let lastMode: Theme['mode'] | undefined
  let cancelSync: (() => void) | undefined
  const surfaces: SurfaceReader[] = []

  const overrideColor = () => {
    for (let index = surfaces.length - 1; index >= 0; index -= 1) {
      const color = surfaces[index]?.()
      const resolved = color ? resolveHex(color, baseBackground) : undefined
      if (resolved) return resolved
    }
    return baseBackground
  }

  const sync = () => {
    cancelSync?.()
    cancelSync = undefined
    if (!currentMode) return
    const background = overrideColor()
    if (!background) {
      document.documentElement.style.colorScheme = currentMode
      return
    }
    if (background === lastBackground && currentMode === lastMode) return
    const modeChanged = currentMode !== lastMode
    lastBackground = background
    lastMode = currentMode
    syncSystemBars(background, currentMode, modeChanged)
  }

  const scheduleSync = () => {
    cancelSync ??= collectScope(() =>
      onRaf(() => {
        cancelSync = undefined
        sync()
      }),
    ).value
  }

  ctx.effect(() => () => {
    cancelSync?.()
    cancelSync = undefined
  })

  ctx.provide(systemBars, {
    surface(read) {
      surfaces.push(read)
      scheduleSync()
      return () => {
        const index = surfaces.lastIndexOf(read)
        if (index >= 0) surfaces.splice(index, 1)
        scheduleSync()
      }
    },
  })

  return ctx.watch(themeService, current => {
    if (!current) return
    try {
      baseBackground = current.palette.neutral[900]
      currentMode = current.mode
      themeMode?.set(current.mode)
      const unmount = applyPalette(current)
      sync()
      return unmount
    } catch (error) {
      report(ctx, error)
    }
  })
}

export { paintPage, resolveHex }
