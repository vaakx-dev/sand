import type { ReactNode } from 'react'
import { service, type Dispose } from 'drydock'

export const independentBlocks = (source: string) => !/\r(?!\n)|^ {0,3}\[[^\]\n]+\]:/m.test(source)

export interface StreamingCode {
  node: Node
  append(source: string): boolean
}

export interface SettledMarkdown {
  length: number
  settled: Node[]
  open: Node[]
  code?: StreamingCode
}

export type MarkdownImage = (src: string, alt: string) => ReactNode

export type MarkdownSize = 'reading' | 'compact'

export interface MarkdownFiles {
  link(target: string, label: (Node | string)[]): Node | undefined
  mention(text: string, label: Node): Node | undefined
}

export interface NodeOptions {
  loadCode?(language: string): Promise<void> | undefined
  image?: MarkdownImage
  files?: MarkdownFiles
  size?: MarkdownSize
}

export interface Markdown {
  nodes(source: string, options?: NodeOptions): Node[]
  settle(source: string, options?: NodeOptions): SettledMarkdown | undefined
  inline(source: string): (Node | string)[]
  highlight(code: string, language: string): (Node | string)[]
}

export const markdown = service<Markdown>('markdown')

export interface LinkScheme {
  scheme: string
  render(target: string, label: (Node | string)[]): ReactNode
}

export interface MarkdownLinks {
  scheme(scheme: LinkScheme): Dispose
}

export const markdownLinks = service<MarkdownLinks>('markdownLinks')

export interface CodeRenderer {
  language: string
  render(code: string): ReactNode
}

export interface MarkdownCode {
  language(renderer: CodeRenderer): Dispose
}

export const markdownCode = service<MarkdownCode>('markdownCode')
