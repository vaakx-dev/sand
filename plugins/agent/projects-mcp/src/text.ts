import type { CreatedProject, ProjectRow, RemovedProject } from '@sand/project/contract'

const detailsOf = ({ folder, remote, pinned, archived, otherPcs = [] }: ProjectRow) =>
  [
    folder ? `in ${folder}` : 'no folder on this PC',
    remote && `remote ${remote}`,
    pinned && 'pinned',
    archived && 'archived',
    ...otherPcs.map(other => `on ${other.pc} in ${other.folder}`),
  ]
    .filter(Boolean)
    .join(', ')

const projectLine = (row: ProjectRow) => `${row.project} "${row.name}": ${detailsOf(row)}`

const projectsText = (rows: ProjectRow[]) => (rows.length ? rows.map(row => `- ${projectLine(row)}`).join('\n') : 'No projects.')

const createdText = ({ sameRemote, ...row }: CreatedProject) => {
  const added = `Added project ${projectLine(row)}`
  return sameRemote?.length ? `${added}\nSame remote as project ${sameRemote.join(', ')}.` : added
}

const removedText = (result: ProjectRow | RemovedProject) =>
  'removed' in result ? `Removed project ${result.project}.` : `Forgot that folder; project ${projectLine(result)}`

export { createdText, projectLine, projectsText, removedText }
