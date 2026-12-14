import { sandDarkPalette, sandLightPalette } from '@sand/ui/theme'
import type { BuildArtifact } from 'bun'
import { join } from 'node:path'
import { compile } from 'tailwindcss'

export const styleInputs = [
  Bun.resolveSync('tailwindcss/theme.css', import.meta.dir),
  join(import.meta.dir, 'utilities.css'),
  join(import.meta.dir, 'prose.css'),
]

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
  const [theme, utilities, prose] = await Promise.all(styleInputs.map(path => Bun.file(path).text()))
  const compiler = await compile(`${theme}\n${palette}\n${utilities}\n${prose}\n@scope (:root) { @tailwind utilities; }`)
  return new TextEncoder().encode(compiler.build(await utilityTokensFromChunks(outputs)))
}
