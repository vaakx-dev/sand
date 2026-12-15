import type { Attempt, RouteEntry } from '@sand/devices-contract'
import { Empty, Mark, type Glyph } from '../shared/parts'
import { DeviceRow, DeviceSection } from '@sand/device-screen/web'
import { routeIcons } from '../details/routes/row'
import { agoWords } from '../shared/time'
import { msWords, routeAddress, routeWords } from '../status/words'
import { type Facts, latestAttempts } from './facts'

type ResultTone = 'ok' | 'bad' | 'warn' | 'none'

interface Outcome {
  tone: ResultTone
  icon?: Glyph
  text: string
  detail?: string
}

const seconds = (ms: number | undefined) => `${Math.max(1, Math.round((ms ?? 0) / 1000))} s`

const outcomeOf = (entry: RouteEntry, attempt: Attempt | undefined): Outcome => {
  if (entry.blocked === 'disabled') return { tone: 'none', text: 'Off' }
  if (entry.blocked === 'blocked-https' || attempt?.result === 'blocked-https')
    return { tone: 'warn', icon: 'lock', text: 'Blocked on secure pages', detail: 'This page is secure and that address isn’t, so the browser won’t use it.' }
  if (!attempt) return { tone: 'none', text: 'Not tried yet' }
  const bad = (text: string, detail?: string): Outcome => ({ tone: 'bad', icon: 'circle-x', text, ...(detail && { detail }) })
  if (attempt.result === 'ok') return { tone: 'ok', icon: 'check', text: ['Connected', msWords(attempt.ms)].filter(Boolean).join(' · ') }
  if (attempt.result === 'timeout') return bad(`No answer in ${seconds(attempt.ms)}`)
  if (attempt.result === 'refused') return bad('Refused')
  if (attempt.result === 'wrong-pc') return bad('A different PC answered')
  if (attempt.result === 'not-allowed') return bad('Not allowed', attempt.error)
  return bad('Failed', attempt.error)
}

export function Attempts({ facts }: { facts: Facts }) {
  const latest = latestAttempts(facts.diagnosis)
  const routes = [...(facts.diagnosis?.routes ?? [])].sort((a, b) => a.rank - b.rank)
  const last = Math.max(0, ...[...latest.values()].map(attempt => attempt.at))
  return (
    <DeviceSection title={last ? `What sand tried · ${agoWords(last)}` : 'What sand tried'}>
      {routes.map(entry => {
        const outcome = outcomeOf(entry, latest.get(entry.route.key))
        return (
          <DeviceRow
            key={entry.route.key}
            lead={<Mark name={routeIcons[entry.route.kind]} />}
            title={routeWords(entry.route, facts.nameOf)}
            detail={outcome.detail ?? routeAddress(entry.route)}
          >
            <span
              className={`inline-flex items-center gap-1 text-xs ${outcome.tone === 'bad' ? 'text-danger-400' : outcome.tone === 'warn' ? 'text-warning-400' : 'text-neutral-400'}`}
            >
              {outcome.icon && <Mark name={outcome.icon} size={14} />}
              {outcome.text}
            </span>
          </DeviceRow>
        )
      })}
      {!routes.length && <Empty>sand doesn’t know any address for it yet.</Empty>}
    </DeviceSection>
  )
}
