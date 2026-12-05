import { notificationText } from '@sand/chats/contract'
import type { ProjectJob } from '@sand/projects/contract'
import { timestamp } from '@sand/util'
import type { Change, Watch } from '@sand/watches/contract'
import { contentOf } from './view'

const GUIDE = [
  'Look into what changed, as far as you need to understand it.',
  'If action or escalation is needed, act on it clearly. If not, reply in one line.',
].join('\n')

const changeText = ({ at, from, summary, detail }: Change) => [`${timestamp(at)} ${from}: ${summary}`, ...(detail ? [detail] : [])].join('\n')

const jobLine = (job: ProjectJob | undefined) => (job ? [`This wake is for your job "${job.title}" (job ${job.id}).${job.goal ? ` Goal: ${job.goal}` : ''}`] : [])

const wakePrompt = (watch: Watch, changes: Change[], job: ProjectJob | undefined) =>
  notificationText({
    from: 'watch',
    id: watch.id,
    kind: watch.kind,
    label: watch.label,
    status: 'changed',
    at: Math.max(...changes.map(change => change.at)),
    result: [...changes.map(changeText), ...jobLine(job), `<instructions>\n${contentOf(watch).instructions}\n</instructions>`, GUIDE].join('\n\n'),
  })

export { wakePrompt }
