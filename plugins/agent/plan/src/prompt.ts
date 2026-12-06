import { sectionLength } from '@sand/compaction/contract'

const HEADING = '## Your plan\n\nThe user reads and edits it.'
const SECTION_END = /\n<\/plan>|Your plan is empty so far\./

function contentsOf(text: string): string {
  return text.trim() ? `<plan>\n${text.trim()}\n</plan>` : 'Your plan is empty so far.'
}

function planSection(text: string): string {
  return `${HEADING}\n\n${contentsOf(text)}`
}

function planSectionLength(system: string): number {
  return sectionLength(system, HEADING, SECTION_END)
}

export { planSection, planSectionLength }
