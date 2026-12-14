import { sandDarkPalette, sandLightPalette } from '@sand/ui/theme'
import type { BuildArtifact } from 'bun'
import { join } from 'node:path'
import { compile } from 'tailwindcss'

const themePath = Bun.resolveSync('tailwindcss/theme.css', import.meta.dir)
const utilitiesPath = join(import.meta.dir, 'utilities.css')
const prosePath = join(import.meta.dir, 'prose.css')

export const styleInputs = [themePath, utilitiesPath, prosePath]

const colors = (palette: Record<string, Record<string, string>>, rule: (name: string, value: string) => string) =>
  Object.entries(palette).flatMap(([role, shades]) => Object.entries(shades).map(([shade, value]) => rule(`${role}-${shade}`, value))).join('')

const declarations = (name: string, value: string) => `--vrui-color-${name}:${value};`
const palette = `
@theme inline { ${colors(sandDarkPalette, name => `--color-${name}:var(--vrui-color-${name});`)} }
:root, [data-sand-theme=dark] { ${colors(sandDarkPalette, declarations)} }
[data-sand-theme=light] { ${colors(sandLightPalette, declarations)} }
`

const utilityTokensFromChunks = async (outputs: BuildArtifact[]) => {
  const tokens = new Set<string>()
  for (const output of outputs) {
    if (!output.path.endsWith('.js')) continue
    const source = await output.text()
    for (const match of source.matchAll(/(?<=["'`\s])-?[a-z0-9][a-z0-9.:/-]*(?=["'`\s])/g)) tokens.add(match[0])
  }
  return [...tokens]
}

export async function stylesheet(outputs: BuildArtifact[]) {
  const [utilities, prose] = await Promise.all([Bun.file(utilitiesPath).text(), Bun.file(prosePath).text()])
  const compiler = await compile(`${utilities}\n${palette}\n${prose}\n:root { @tailwind utilities; }`, {
    loadStylesheet: async (id, base) => {
      if (id !== 'tailwindcss/theme.css') throw new Error(`Unknown stylesheet: ${id}`)
      return { path: themePath, base, content: await Bun.file(themePath).text() }
    },
  })
  return new TextEncoder().encode(compiler.build(await utilityTokensFromChunks(outputs)))
}
