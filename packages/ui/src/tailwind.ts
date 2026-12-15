import { sandDarkPalette, sandLightPalette } from './theme'

const colors = (palette: Record<string, Record<string, string>>, rule: (name: string, value: string) => string) =>
  Object.entries(palette).flatMap(([role, shades]) => Object.entries(shades).map(([shade, value]) => rule(`${role}-${shade}`, value))).join('')

const declarations = (name: string, value: string) => `--sand-color-${name}:${value};`
export const paletteCss = `
@theme inline { ${colors(sandDarkPalette, name => `--color-${name}:var(--sand-color-${name});`)} }
:root { ${colors(sandDarkPalette, declarations)} }
:root[data-sand-theme=light] { ${colors(sandLightPalette, declarations)} }
`

export const utilityCandidates = (source: string) => source.match(/(?<=["'`\s])-?[a-z0-9][a-z0-9.:/-]*(?=["'`\s])/g) ?? []
