import { useSandTheme } from '@sand/ui'
import { type ReactNode, useEffect } from 'react'
import type { OpenFile } from '../../../contract'
import { fontOf } from './font'
import type { FontNames } from './names'

interface Font {
  face: FontFace
  names: FontNames
  fallbackName: string
}

const SAMPLE = 'The quick brown fox jumps over the lazy dog.'
const SIZES = [14, 20, 30, 48]
const CHARACTERS = ['ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz', '0123456789 !?&@#%(){}[]'].join('\n')

function Section({ title, children }: { title: string; children: ReactNode }) {
  const { tokens } = useSandTheme()
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div
        style={{
          padding: '12px 8px 4px',
          fontSize: 11,
          fontWeight: 600,
          textTransform: 'uppercase',
          letterSpacing: '0.04em',
          color: tokens.colorMuted,
        }}
      >
        {title}
      </div>
      {children}
    </div>
  )
}

function FontSpecimenView({ font }: { font: Font }) {
  const { tokens } = useSandTheme()
  const { face, names, fallbackName } = font
  const fontFamily = `"${face.family}"`
  const details = [names.style, names.version].filter(Boolean).join(' · ')

  useEffect(() => {
    document.fonts.add(face)
    return () => {
      document.fonts.delete(face)
    }
  }, [face])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '16px 8px', overflowWrap: 'anywhere' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '0 8px' }}>
        <p style={{ margin: 0, fontSize: 30, color: tokens.color, fontFamily }}>{names.family ?? fallbackName}</p>
        {details ? <div style={{ fontSize: 12, color: tokens.colorMuted }}>{details}</div> : null}
      </div>
      <Section title="Sizes">
        {SIZES.map(size => (
          <div key={size} style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '0 8px' }}>
            <div style={{ fontSize: 12, color: tokens.colorMuted }}>{size} px</div>
            <p style={{ margin: 0, lineHeight: 1.25, color: tokens.color, fontFamily, fontSize: size }}>{SAMPLE}</p>
          </div>
        ))}
      </Section>
      <Section title="Characters">
        <p style={{ margin: 0, padding: '0 8px', fontSize: 24, lineHeight: 1.375, whiteSpace: 'pre-line', color: tokens.color, fontFamily }}>{CHARACTERS}</p>
      </Section>
      {names.copyright ? <span style={{ padding: '16px 8px 0', fontSize: 12, color: tokens.colorSubtle }}>{names.copyright}</span> : null}
    </div>
  )
}

const fileSpecimen = async (file: OpenFile) => {
  const font = await fontOf(file)
  return <FontSpecimenView font={font} />
}

export { fileSpecimen }
