import { sandDarkPalette, sandLightPalette } from '@sand/ui'

export type Appearance = 'system' | 'light' | 'dark'

type Look = 'light' | 'dark'

const WIDTH = 160
const HEIGHT = 100

const colorsOf = (look: Look) => {
  const { neutral, accent } = look === 'dark' ? sandDarkPalette : sandLightPalette
  return {
    page: neutral[900],
    side: neutral[950],
    line: neutral[700],
    text: neutral[300],
    bubble: neutral[800],
    accent: accent[500],
  }
}

function Sketch({ look, viewBox }: { look: Look; viewBox: string }) {
  const colors = colorsOf(look)
  return (
    <svg viewBox={viewBox} preserveAspectRatio="none" aria-hidden="true" style={{ display: 'block', width: '100%', height: '100%' }}>
      <rect width={WIDTH} height={HEIGHT} fill={colors.page} />
      <rect width={40} height={HEIGHT} fill={colors.side} />
      <rect x={7} y={14} width={24} height={4} rx={2} fill={colors.line} />
      <rect x={7} y={24} width={20} height={4} rx={2} fill={colors.line} />
      <rect x={7} y={34} width={26} height={4} rx={2} fill={colors.line} />
      <rect x={100} y={12} width={48} height={9} rx={4.5} fill={colors.bubble} />
      <rect x={52} y={30} width={84} height={4} rx={2} fill={colors.text} opacity={0.45} />
      <rect x={52} y={39} width={70} height={4} rx={2} fill={colors.text} opacity={0.45} />
      <rect x={48} y={78} width={104} height={14} rx={7} fill={colors.bubble} stroke={colors.line} />
      <circle cx={144} cy={85} r={4} fill={colors.accent} />
    </svg>
  )
}

export function AppearancePreview({ appearance }: { appearance: Appearance }) {
  return (
    <div style={{ display: 'flex', width: '100%', aspectRatio: `${WIDTH} / ${HEIGHT}` }}>
      {appearance === 'system' ? (
        <>
          <div style={{ height: '100%', width: '50%' }}>
            <Sketch look="light" viewBox={`0 0 ${WIDTH / 2} ${HEIGHT}`} />
          </div>
          <div style={{ height: '100%', width: '50%' }}>
            <Sketch look="dark" viewBox={`${WIDTH / 2} 0 ${WIDTH / 2} ${HEIGHT}`} />
          </div>
        </>
      ) : (
        <Sketch look={appearance} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} />
      )}
    </div>
  )
}
