import type { Markdown } from '@sand/markdown/contract'

export type Highlight = (code: string) => ReturnType<Markdown['highlight']>

const languageOf = (path: string) => {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

export const highlighter = (markdown: Markdown | undefined, path: string): Highlight | undefined => {
  const language = languageOf(path)
  return markdown && language ? code => markdown.highlight(code, language) : undefined
}
