import { type Theme, theme as themeService } from '@sand/ui-theme/contract'
import { el, mount, setStyle, theme } from '@vaakx-dev/vrui'
import { type Context, inspector } from 'drydock'

interface NativeBridge {
  postMessage(message: string): void
}

const syncThemeColorMeta = (background: string) => {
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
  if (metas.length > 0) {
    for (const meta of metas) meta.content = background
    return
  }
  mount(document.head, el('meta', { name: 'theme-color', content: background }))
}

const syncNativeBars = (background: string, mode: Theme['mode']) => {
  const bridge = (window as { sandApp?: NativeBridge }).sandApp
  bridge?.postMessage(JSON.stringify({ kind: 'theme', background, mode }))
}

const syncSystemBars = (background: string, mode: Theme['mode']) => {
  syncThemeColorMeta(background)
  syncNativeBars(background, mode)
  setStyle(document.documentElement, { colorScheme: mode, backgroundColor: background })
  setStyle(document.body, { backgroundColor: background })
}

const paint = ({ palette, mode, page }: Theme) => {
  const colors = theme(palette)
  const background = colors.colors.neutral?.['900']
  if (background) syncSystemBars(background, mode)
  else setStyle(document.documentElement, { colorScheme: mode })
  return mount(document.body, { theme: colors, mode, class: page })
}

const report = (ctx: Context, error: unknown) => {
  const provider = ctx.get(inspector)?.services().find(service => service.id === themeService.id && service.active)?.provider ?? 'theme'
  console.error(`[${provider}]`, error)
}

const paintPage = (ctx: Context) =>
  ctx.watch(themeService, current => {
    if (!current) return
    try {
      return paint(current)
    } catch (error) {
      report(ctx, error)
    }
  })

export { paintPage }
