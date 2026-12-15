import { paletteCss, utilityCandidates } from '@sand/ui/tailwind'
import { join } from 'node:path'
import { compile } from 'tailwindcss'

const entry = join(import.meta.dir, 'entry.ts')
async function pageStyles(source: string) {
  const controls = await Bun.file(Bun.resolveSync('@sand/ui/controls.css', import.meta.dir)).text()
  const [theme, preflight] = await Promise.all(
    ['theme', 'preflight'].map(name => Bun.file(Bun.resolveSync(`tailwindcss/${name}.css`, import.meta.dir)).text()),
  )
  const compiler = await compile(`
    ${theme}
    ${preflight}
    ${paletteCss}
    @custom-variant touch { @media (hover: none) { :root & { @slot; } } }
    @custom-variant aria-current (&[aria-current]:not([aria-current="false"]));
    body { background: var(--ui-canvas); color: var(--ui-text); }
    ${controls}
    @tailwind utilities;
  `)
  return compiler.build([...new Set(utilityCandidates(source))])
}

export const pageScript = async (path = entry) => {
  const { outputs, logs } = await Bun.build({
    entrypoints: [path],
    target: 'browser',
    format: 'iife',
    minify: true,
    throw: false,
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const script = outputs[0]
  if (!script) throw new AggregateError(logs, "Sand's kit page script did not build.")
  const source = await script.text()
  const css = await pageStyles(source)
  return `document.head.appendChild(document.createElement('style')).textContent=${JSON.stringify(css)};\n${source}`
}

export const writePageScript = async (path: string) => Bun.write(path, await pageScript())
