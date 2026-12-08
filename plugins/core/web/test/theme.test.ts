import { describe, expect, test } from 'bun:test'
import { dark, light } from '../src/page/first-paint'
import { page } from '../src/page/page'
import { manifestRoute, schemeHint } from '../src/pwa/manifest'

describe('mobile system bar metadata', () => {
  test('renders matching theme-color metas and html/body first-paint backgrounds', () => {
    const html = page({ entry: '/app.js', preload: [], assets: new Map(), bundled: [], problems: [], failed: {} }, 'test-pc', [])
    expect(html).toContain(`<meta name="theme-color" media="(prefers-color-scheme: light)" content="${light.background}">`)
    expect(html).toContain(`<meta name="theme-color" content="${dark.background}">`)
    expect(html).toContain(`html,body{color-scheme:light dark;background:${dark.background};`)
    expect(html).toContain(`html,body{background:${light.background};`)
  })

  test('serves matching manifest theme_color and background_color for dark and light schemes', async () => {
    const darkRes = await manifestRoute(new Request('https://sand.local/manifest.webmanifest'))
    const darkManifest = (await darkRes.json()) as { theme_color: string; background_color: string }
    expect(darkManifest.theme_color).toBe(dark.background)
    expect(darkManifest.background_color).toBe(dark.background)

    const lightRes = await manifestRoute(new Request('https://sand.local/manifest.webmanifest', { headers: { [schemeHint]: 'light' } }))
    const lightManifest = (await lightRes.json()) as { theme_color: string; background_color: string }
    expect(lightManifest.theme_color).toBe(light.background)
    expect(lightManifest.background_color).toBe(light.background)
  })
})
