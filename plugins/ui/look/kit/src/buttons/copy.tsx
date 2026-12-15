import { useEffect, useState } from 'react'
import { copyText } from '../page/clipboard'
import { icon } from '../icons/lucide'
import { iconButton, quietButton, type ToggleProps } from './button'

type CopyProps = Omit<ToggleProps, 'active'> & { text: () => string; formats?: () => Record<string, string>; label?: string }

function CopyButton({ text, formats, label, size = 'sm', ...props }: CopyProps) {
  const [result, setResult] = useState<{ copied: boolean }>()
  useEffect(() => {
    if (!result) return
    const timer = setTimeout(() => setResult(undefined), 1500)
    return () => clearTimeout(timer)
  }, [result])
  const onClick = async () => setResult({ copied: await copyText(text(), formats?.()) })
  const word = result ? (result.copied ? 'Copied' : 'Copy failed') : label || 'Copy'
  const glyph = icon(result?.copied ? 'check' : 'copy', size)
  if (label) return quietButton({ ...props, size, onClick }, glyph, word)
  return iconButton({ title: word, 'aria-label': word, ...props, size, onClick }, glyph)
}

export const copyButton = (props: CopyProps) => <CopyButton {...props} />
