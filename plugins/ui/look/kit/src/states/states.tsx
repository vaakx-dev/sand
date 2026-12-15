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
  withProps(props, ['flex flex-col gap-2 rounded-lg bg-neutral-800 px-3 py-2 text-sm text-neutral-100'], attrs => (
    <div role={tone === 'danger' ? 'alert' : 'status'} {...attrs}>
      <div className="flex items-start gap-2">
        <span className={`inline-flex h-6 shrink-0 items-center ${toneText[tone]}`}>{glyph === 'spinner' ? spinner('md') : icon(glyph)}</span>
        <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-3 gap-y-2">
          <div className="flex min-w-0 grow flex-col">
            <span className="flex min-h-6 items-center leading-5 wrap-anywhere">{content(title)}</span>
            {detail && <div className="wrap-anywhere whitespace-pre-wrap">{secondaryText(detail)}</div>}
          </div>
          {actions.length > 0 && <div className="flex flex-wrap items-center gap-2">{content(actions)}</div>}
        </div>
        {dismiss && closeButton({ title: 'Dismiss', size: 'sm', surface: 'raised', onClick: dismiss })}
      </div>
      {below.length > 0 && <div className="flex flex-col pl-6">{content(below)}</div>}
    </div>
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
  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2 text-sm text-neutral-400">
    <span className="min-w-0">{content(text)}</span>
    {action && secondaryAction({ size: 'sm', onClick: () => action.run() }, action.label)}
  </div>
)
export const errorState = ({ text, retry, ...where }: ErrorProps) => (
  <div role="alert" className={classes(padOf(where), 'flex flex-wrap items-center gap-3')}>
    <span className="inline-flex shrink-0 text-danger-400">{icon('alert')}</span>
    <div className="min-w-0 flex-1 text-sm wrap-anywhere text-neutral-100">{content(text)}</div>
    {retry && secondaryAction({ size: 'sm', onClick: retry }, 'Retry')}
  </div>
)
