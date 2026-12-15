import type { CodeRenderer, MarkdownCode } from '../contract'

export type FindCode = (language: string) => CodeRenderer | undefined

export const codeRenderers = () => {
  let registered: CodeRenderer[] = []
  const language: MarkdownCode['language'] = renderer => {
    registered = [renderer, ...registered]
    return () => {
      registered = registered.filter(other => other !== renderer)
    }
  }
  const find: FindCode = name => registered.find(renderer => renderer.language === name.toLowerCase())
  return { language, find }
}
