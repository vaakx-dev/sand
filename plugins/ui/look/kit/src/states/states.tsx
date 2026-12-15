import { Banner, EmptyState } from '@sand/ui'
import { useEffect, useState } from 'react'
import { closeButton, secondaryAction } from '../buttons/button'
import { secondaryText } from '../heads/text'
import { icon, type IconName } from '../icons/lucide'
import { withProps, classes, content, type Child, type Props } from '../live'
import { spinner } from '../marks/marks'
import { toneText } from '../marks/tones'
import type { Surface } from '../surface'

export type BannerTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

type BannerProps = Omit<Props<HTMLDivElement>, 'title'> & {
  tone?: BannerTone
  icon?: IconName | 'spinner'
  title: Child
  detail?: Child
  actions?: Child[]
  dismiss?: () => void
}

const toneIcons: Record<BannerTone, IconName> = {
  neutral: 'info',
  accent: 'info',
  success: 'check',
  warning: 'alert',
  danger: 'alert',
}

export const banner = (
  { tone = 'neutral', icon: glyph = toneIcons[tone], title, detail, actions = [], dismiss, ...props }: BannerProps,
  ...below: Child[]
) =>
  withProps(props, '', attrs => (
    <Banner
      wrap
      tone={tone === 'accent' ? 'info' : tone}
      icon={<span className={`inline-flex ${toneText[tone]}`}>{glyph === 'spinner' ? spinner('md') : icon(glyph)}</span>}
      title={content(title)}
      action={actions.length > 0 && <div className="flex flex-wrap items-center gap-2">{content(actions)}</div>}
      dismissButton={dismiss && closeButton({ title: 'Dismiss', size: 'sm', surface: 'raised', onClick: dismiss })}
      below={below.length > 0 && content(below)}
      {...attrs}
    >
      {detail && secondaryText(detail)}
    </Banner>
  ))

interface StateProps {
  surface?: Surface
  flush?: boolean
}

export interface EmptyAction {
  label: string
  run(): void
}

interface EmptyProps {
  text: Child
  action?: EmptyAction
}

interface ErrorProps extends StateProps {
  text: Child
  retry?: () => void
}

const pads: Record<Surface, string> = { page: 'px-2 py-2', raised: 'px-2 py-2', group: 'min-h-12 py-3' }

const padOf = ({ surface = 'page', flush = false }: StateProps) => (flush ? 'py-2' : pads[surface])
function Loading({ text = 'Loading…', ...where }: StateProps & { text?: Child }) {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 400)
    return () => clearTimeout(timer)
  }, [])
  return shown ? (
    <div role="status" className={classes(padOf(where), 'text-sm text-neutral-500')}>
      {content(text)}
    </div>
  ) : null
}
export const loadingState = (props: StateProps & { text?: Child } = {}) => <Loading {...props} />
export const emptyState = ({ text, action }: EmptyProps) => (
  <EmptyState inline title={content(text)} action={action && secondaryAction({ size: 'sm', onClick: () => action.run() }, action.label)} />
)
export const errorState = ({ text, retry, ...where }: ErrorProps) => (
  <div role="alert" className={classes(padOf(where), 'flex flex-wrap items-center gap-3')}>
    <span className="inline-flex shrink-0 text-danger-400">{icon('alert')}</span>
    <div className="min-w-0 flex-1 text-sm wrap-anywhere text-neutral-100">{content(text)}</div>
    {retry && secondaryAction({ size: 'sm', onClick: retry }, 'Retry')}
  </div>
)
