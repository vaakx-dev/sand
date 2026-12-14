import type { Markdown } from '@sand/markdown/contract'
import { Button, DomBridge, Icon, useSandTheme } from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import { Check, Copy } from 'lucide'
import { useCallback, useState } from 'react'
import { extensionOf, type FileFormat, type OpenFile } from '../contract'
import { PictureStage } from './picture'

export interface BuiltinParts {
  kit: Kit
  markdown(): Markdown | undefined
}

const SHOWN_LINES = 20_000

const TEXT_EXTENSIONS = [
  'txt', 'log', 'csv', 'tsv', 'json', 'jsonc', 'json5', 'jsonl', 'ndjson', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env', 'xml', 'html', 'htm', 'css', 'scss', 'less',
  'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'php', 'lua', 'sh', 'bash', 'zsh',
  'ps1', 'sql', 'r', 'dart', 'scala', 'zig', 'nix', 'ex', 'exs', 'hs', 'elm', 'vue', 'svelte', 'graphql', 'gql', 'proto', 'sol', 'diff', 'patch', 'tex', 'gradle', 'lock',
]
const MARKDOWN_EXTENSIONS = ['md', 'markdown', 'mdx']
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'bmp', 'ico']
const AUDIO_EXTENSIONS = ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus', 'weba']
const VIDEO_EXTENSIONS = ['mp4', 'webm', 'mov', 'm4v', 'ogv']

const numbered = (text: string) => {
  const lines = text.split(/\r?\n/)
  const shown = lines.slice(0, SHOWN_LINES)
  return { shown, hidden: lines.length - shown.length }
}

function CodeBlockView({ kit, markdown, file, text }: { kit: Kit; markdown: Markdown | undefined; file: OpenFile; text: string }) {
  const { tokens } = useSandTheme()
  const [copied, setCopied] = useState(false)
  const { shown, hidden } = numbered(text)
  const code = shown.join('\n')
  const highlighted = markdown?.highlight(code, extensionOf(file.name))

  const copy = () => {
    kit.copyText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 12 }}>
      <div
        style={{
          position: 'relative',
          borderRadius: 6,
          border: `1px solid ${tokens.borderColor}`,
          backgroundColor: tokens.backgroundElevated,
          overflow: 'hidden',
        }}
      >
        <div style={{ position: 'absolute', top: 6, right: 6, zIndex: 2 }}>
          <Button
            size="sm"
            variant="ghost"
            icon={<Icon node={copied ? Check : Copy} size={12} />}
            onClick={copy}
            aria-label="Copy code"
          >
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <div
          style={{
            display: 'flex',
            gap: 12,
            overflowX: 'auto',
            padding: 12,
            whiteSpace: 'pre',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
            fontSize: 12,
            lineHeight: '18px',
          }}
        >
          <span
            style={{
              flexShrink: 0,
              userSelect: 'none',
              textAlign: 'right',
              color: tokens.colorSubtle,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {shown.map((_, index) => index + 1).join('\n')}
          </span>
          {highlighted ? (
            <span style={{ flexShrink: 0 }} dangerouslySetInnerHTML={{ __html: highlighted }} />
          ) : (
            <span style={{ flexShrink: 0, color: tokens.color }}>{code}</span>
          )}
        </div>
      </div>
      {hidden > 0 ? <div style={{ fontSize: 12, color: tokens.colorMuted }}>{hidden} more lines not shown</div> : null}
    </div>
  )
}

function MarkdownFileView({ kit, markdown, file, text }: { kit: Kit; markdown: Markdown; file: OpenFile; text: string }) {
  const mount = useCallback(
    (container: HTMLDivElement) => {
      const files = { link: (target: string, label: (Node | string)[]) => file.link(target, label), mention: () => undefined }
      container.replaceChildren(kit.prose(...markdown.nodes(text, { files, size: 'reading' })))
      return () => container.replaceChildren()
    },
    [kit, markdown, file, text],
  )
  return <DomBridge mount={mount} style={{ padding: 16 }} />
}

function ImageFileView({ src, name }: { src: string; name: string }) {
  const [actual, setActual] = useState(false)
  return (
    <PictureStage
      picture={{
        actual: () => actual,
        toggle: () => setActual(value => !value),
        element: look => <img src={src} alt={name} style={look.style} onClick={look.onClick} />,
      }}
    />
  )
}

export const textFormat = (parts: BuiltinParts): FileFormat => ({
  id: 'text',
  extensions: TEXT_EXTENSIONS,
  render: async file => {
    const text = await file.content()
    return <CodeBlockView kit={parts.kit} markdown={parts.markdown()} file={file} text={text} />
  },
})

const markdownFormat = (parts: BuiltinParts): FileFormat => ({
  id: 'markdown',
  extensions: MARKDOWN_EXTENSIONS,
  async render(file) {
    const text = await file.content()
    const found = parts.markdown()
    if (!found) return <CodeBlockView kit={parts.kit} markdown={undefined} file={file} text={text} />
    return <MarkdownFileView kit={parts.kit} markdown={found} file={file} text={text} />
  },
})

const imageFormat = (): FileFormat => ({
  id: 'image',
  extensions: IMAGE_EXTENSIONS,
  async render(file) {
    const src = await file.source()
    return <ImageFileView src={src} name={file.name} />
  },
})

const audioFormat = (): FileFormat => ({
  id: 'audio',
  extensions: AUDIO_EXTENSIONS,
  render: async file => {
    const src = await file.source()
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: 16 }}>
        <audio src={src} controls preload="metadata" style={{ width: '100%' }} />
      </div>
    )
  },
})

const videoFormat = (): FileFormat => ({
  id: 'video',
  extensions: VIDEO_EXTENSIONS,
  render: async file => {
    const src = await file.source()
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: 16 }}>
        <video src={src} controls preload="metadata" playsInline style={{ width: '100%', borderRadius: 6 }} />
      </div>
    )
  },
})

export const builtinFormats = (parts: BuiltinParts) => [markdownFormat(parts), imageFormat(), audioFormat(), videoFormat()]
