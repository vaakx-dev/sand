import { paletteCss, utilityCandidates } from '@sand/ui/tailwind'
import type { BuildArtifact } from 'bun'
import { join } from 'node:path'
import { compile } from 'tailwindcss'

const themePath = Bun.resolveSync('tailwindcss/theme.css', import.meta.dir)
const utilitiesPath = join(import.meta.dir, 'utilities.css')
const prosePath = join(import.meta.dir, 'prose.css')

export const styleInputs = [themePath, utilitiesPath, prosePath]

const utilityTokensFromChunks = async (outputs: BuildArtifact[]) => {
  const tokens = new Set<string>()
  for (const output of outputs) {
    if (!output.path.endsWith('.js')) continue
    const source = await output.text()
    for (const candidate of utilityCandidates(source)) tokens.add(candidate)
  }
  return [...tokens]
}

export async function stylesheet(outputs: BuildArtifact[]) {
  const [utilities, prose] = await Promise.all([Bun.file(utilitiesPath).text(), Bun.file(prosePath).text()])
  const compiler = await compile(`${utilities}\n${paletteCss}\n${prose}\n@tailwind utilities;`, {
    loadStylesheet: async (id, base) => {
      if (id !== 'tailwindcss/theme.css') throw new Error(`Unknown stylesheet: ${id}`)
      return { path: themePath, base, content: await Bun.file(themePath).text() }
    },
  })
  return new TextEncoder().encode(compiler.build(await utilityTokensFromChunks(outputs)))
}
