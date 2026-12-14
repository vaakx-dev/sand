import type { ReleaseInfo, UpdateState } from '@sand/host-updates/contract'
import { plural } from '@sand/util'
import type { BuildChange, BuildInfo } from '@sand/util/release'

const MAX_CHANGES = 10

const buildText = ({ id, commit }: BuildInfo) => (commit ? `build ${id} (commit ${commit})` : `build ${id}`)

const runsLine = ({ installed, current, channel }: UpdateState, pc: string) => {
  if (!installed) return `${pc} runs sand from source, not an installed build; it follows the ${channel} channel.`
  return `${pc} runs ${current ? buildText(current) : 'an unknown build'} on the ${channel} channel.`
}

const releaseVerdict = ({ available, later }: UpdateState) => {
  if (!available) return 'up to date'
  return later ? 'skipped until a newer one is out' : 'update available'
}

const changeLine = ({ type, scope, summary }: BuildChange) => `- ${type}${scope ? `(${scope})` : ''}: ${summary}`

const changeLines = (changes: BuildChange[]) => {
  const lines = changes.slice(0, MAX_CHANGES).map(changeLine)
  const remaining = changes.length - lines.length
  if (remaining) lines.push(`... and ${remaining} more (see release notes)`)
  return ['Changes:', ...lines]
}

const releaseLines = (state: UpdateState, latest: ReleaseInfo) => [
  `Newest: ${latest.tag} "${latest.name}", ${buildText(latest.build)}: ${releaseVerdict(state)}.`,
  `Notes: ${latest.notesUrl}`,
  ...(state.available && latest.changes?.length ? changeLines(latest.changes) : []),
]

const phaseLine = ({ phase, error, running }: UpdateState) => {
  if (phase === 'idle') return []
  if (phase === 'failed') return [`Update failed: ${error}`]
  if (phase === 'waiting' && running) return [`Update waiting for ${plural(running, 'running thread')} to finish their step.`]
  return [`Update: ${phase}.`]
}

const checkLines = ({ checking, checkError }: UpdateState) => [...(checking ? ['Checking for a newer release now.'] : []), ...(checkError ? [`Last check failed: ${checkError}`] : [])]

const noticeLines = ({ notices }: UpdateState) => (notices.length ? ['Notices:', ...notices.map(notice => `- ${notice.title}: ${notice.summary}`)] : [])

const statusText = (state: UpdateState, pc = 'This PC') =>
  [
    runsLine(state, pc),
    ...(state.latest ? releaseLines(state, state.latest) : ['No release found yet.']),
    ...phaseLine(state),
    ...checkLines(state),
    ...noticeLines(state),
  ].join('\n')

export { statusText }
