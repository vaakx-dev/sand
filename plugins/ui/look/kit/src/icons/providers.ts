import { colorVar, defs, icon, path, rect, span, svg, svgEl, textEl, type Child } from '@vaakx-dev/vrui'
import { Server, Sparkles } from 'lucide'

interface Mark {
  d: string
  color: string
  viewBox?: string
  fillRule?: 'evenodd'
}

interface Monogram {
  text: string
  color: string
}

interface RadialBlob {
  suffix: string
  cx: string
  cy: string
  r: string
  color: string
  stop: string
}

const ANTIGRAVITY_COLOR = '#3186ff'
const ANTIGRAVITY_VIEWBOX = '10 11 92 92'
const ANTIGRAVITY_PATH =
  'M89.6992 93.695C94.3659 97.195 101.366 94.8617 94.9492 88.445C75.6992 69.7783 79.7825 18.445 55.8659 18.445C31.9492 18.445 36.0325 69.7783 16.7825 88.445C9.78251 95.445 17.3658 97.195 22.0325 93.695C40.1159 81.445 38.9492 59.8617 55.8659 59.8617C72.7825 59.8617 71.6159 81.445 89.6992 93.695Z'

const ANTIGRAVITY_BLOBS: RadialBlob[] = [
  { suffix: 'green', cx: '32%', cy: '40%', r: '44%', color: '#00b95c', stop: '0.85' },
  { suffix: 'yellow', cx: '46%', cy: '10%', r: '38%', color: '#fbbc04', stop: '1' },
  { suffix: 'red', cx: '70%', cy: '28%', r: '42%', color: '#fc413d', stop: '0.95' },
  { suffix: 'blue', cx: '50%', cy: '72%', r: '45%', color: ANTIGRAVITY_COLOR, stop: '0.9' },
]

let nextGradientId = 0

const series = [colorVar('accent', 400), colorVar('sky', 400), colorVar('success', 400), colorVar('warning', 400), colorVar('neutral', 400)]

const marks: Record<string, Mark> = {
  openai: {
    color: colorVar('neutral', 100),
    viewBox: '100 100 411 411',
    fillRule: 'evenodd',
    d: 'M252.794 108.802C289.191 99.0484 326.265 110.305 351.148 135.135C385.113 126.072 422.85 134.862 449.492 161.505C476.136 188.149 484.925 225.888 475.862 259.85V259.854C500.696 284.735 511.95 321.81 502.198 358.207C492.447 394.602 464.161 421.084 430.215 430.217C421.083 464.162 394.603 492.448 358.206 502.199C321.812 511.951 284.734 500.693 259.852 475.864C225.887 484.927 188.15 476.137 161.507 449.495C134.864 422.851 126.073 385.111 135.136 351.149C110.304 326.266 99.0496 289.192 108.801 252.795C118.552 216.4 146.84 189.918 180.784 180.785C189.917 146.841 216.396 118.553 252.794 108.802ZM374.292 407.145C374.292 411.271 372.092 415.086 368.517 417.148L283.723 466.102C302.487 480.585 327.555 486.459 352.217 479.852C386.997 470.532 410.068 439.312 410.555 405.006V317.717C410.555 315.08 409.125 312.621 406.843 311.303L374.292 292.509V407.145ZM251.868 415.897C248.296 417.959 243.893 417.959 240.317 415.897L155.526 366.942C152.366 390.436 159.811 415.08 177.866 433.136H177.863C203.325 458.594 241.896 462.962 271.85 446.232L347.449 402.586C349.735 401.268 351.148 398.8 351.148 396.163V358.579L251.868 415.897ZM368.602 220.628C366.319 219.309 363.474 219.318 361.191 220.637L328.641 239.431L427.921 296.749C431.496 298.811 433.697 302.627 433.697 306.752V404.661C455.622 395.654 473.244 376.881 479.851 352.218C489.169 317.442 473.668 281.85 444.201 264.274L368.602 220.628ZM177.303 206.34C155.377 215.348 137.756 234.122 131.148 258.783C121.832 293.561 137.331 329.153 166.799 346.727L242.398 390.373C244.68 391.692 247.525 391.684 249.807 390.366L282.357 371.572L183.078 314.253C179.504 312.189 177.303 308.375 177.303 304.251V206.34ZM259.849 279.145V331.858L305.5 358.213L351.15 331.858V279.145L305.5 252.789L259.849 279.145ZM327.276 144.9C308.512 130.418 283.445 124.543 258.782 131.15C224.002 140.471 200.931 171.691 200.445 205.995V293.286C200.445 295.923 201.875 298.381 204.158 299.7L236.707 318.493V203.856C236.707 199.731 238.909 195.916 242.483 193.853L327.276 144.9ZM433.137 177.867C407.675 152.407 369.103 148.038 339.149 164.769L263.55 208.415C261.265 209.734 259.852 212.202 259.852 214.838V252.423L359.132 195.105C362.703 193.041 367.108 193.041 370.682 195.105L455.473 244.06C458.635 220.567 451.189 195.922 433.135 177.867H433.137Z',
  },
  anthropic: {
    color: '#d97757',
    d: 'm4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z',
  },
}

const monograms: Record<string, Monogram> = {
  openrouter: { text: 'OR', color: colorVar('accent', 400) },
  ollama: { text: 'Ol', color: colorVar('neutral', 200) },
  lmstudio: { text: 'LM', color: colorVar('sky', 400) },
}

const serverColor = colorVar('neutral', 400)

const frame = (child: Child) => span({ class: 'inline-flex shrink-0', 'aria-hidden': 'true' }, child)

const markIcon = (mark: Mark, size: number) =>
  frame(svg({ viewBox: mark.viewBox ?? '0 0 24 24', width: size, height: size }, path({ d: mark.d, fill: mark.color, ...(mark.fillRule && { fillRule: mark.fillRule }) })))

const gradientStop = (offset: number, stopColor: string, stopOpacity: string) =>
  svgEl('stop', { stopColor, stopOpacity, ref: el => { el.offset.baseVal = offset } })

const antigravityGradient = (prefix: string, blob: RadialBlob) =>
  svgEl(
    'radialGradient',
    { id: `${prefix}-${blob.suffix}`, cx: blob.cx, cy: blob.cy, r: blob.r },
    gradientStop(0, blob.color, blob.stop),
    gradientStop(1, blob.color, '0'),
  )

const antigravityIcon = (size: number) => {
  const prefix = `ag-${++nextGradientId}`
  return frame(
    svg(
      { viewBox: ANTIGRAVITY_VIEWBOX, width: size, height: size },
      defs(...ANTIGRAVITY_BLOBS.map(blob => antigravityGradient(prefix, blob))),
      path({ d: ANTIGRAVITY_PATH, fill: ANTIGRAVITY_COLOR }),
      ...ANTIGRAVITY_BLOBS.map(blob => path({ d: ANTIGRAVITY_PATH, fill: `url(#${prefix}-${blob.suffix})` })),
    ),
  )
}

const monogramIcon = ({ text, color }: Monogram, size: number) =>
  frame(
    svg(
      { viewBox: '0 0 24 24', width: size, height: size },
      rect({ x: 1, y: 1, width: 22, height: 22, rx: 6, fill: color }),
      textEl({ x: 12, y: 12.5, textAnchor: 'middle', dominantBaseline: 'central', fontSize: 10, fontWeight: 700, fill: colorVar('neutral', 950) }, text),
    ),
  )

const serverIcon = (size: number) => span({ class: 'inline-flex shrink-0 text-neutral-400', 'aria-hidden': 'true' }, icon(Server, size, 1.8))

const knownColor = (provider: string) => {
  if (provider === 'antigravity') return ANTIGRAVITY_COLOR
  if (provider === 'server') return serverColor
  return marks[provider]?.color ?? monograms[provider]?.color
}

export const providerIcon = (name: string | undefined, size = 16) => {
  if (!name) return null
  if (name === 'antigravity') return antigravityIcon(size)
  const mark = marks[name]
  if (mark) return markIcon(mark, size)
  const monogram = monograms[name]
  if (monogram) return monogramIcon(monogram, size)
  return name === 'server' ? serverIcon(size) : null
}

export const modelLogo = (provider: string | undefined, size = 16) => providerIcon(provider, size) ?? icon(Sparkles, size, 1.8)

export const providerColor = (name: string, order = 0) => knownColor(name) ?? series[order % series.length]!
