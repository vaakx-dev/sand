import { messageProblem } from '@sand/bots/contract'
import { expect, test } from 'bun:test'

const bot = (id: string, parent: string | null, projects: string[]) => ({ id, name: id, parent, projects })

const roster = [
  bot('errands', null, []),
  bot('garden', null, []),
  bot('atlas', null, ['atlas-app']),
  bot('borealis', null, ['borealis-site']),
  bot('docs', 'atlas', ['atlas-app']),
  bot('release', 'atlas', ['atlas-app']),
  bot('infra', 'borealis', ['borealis-site']),
]

const reach: Record<string, string[]> = {
  errands: ['garden', 'atlas', 'borealis'],
  garden: ['errands', 'atlas', 'borealis'],
  atlas: ['borealis', 'docs', 'release'],
  borealis: ['atlas', 'infra'],
  docs: ['atlas', 'release'],
  release: ['atlas', 'docs'],
  infra: ['borealis'],
}

test('a plain bot reaches top-level bots, a Project Lead its own Team Leads and other Project Leads, a Team Lead its Project Lead and the Team Leads beside it', () => {
  const reached = Object.fromEntries(roster.map(from => [from.id, roster.filter(to => to.id !== from.id && !messageProblem(from, to)).map(to => to.id)]))

  expect(reached).toEqual(reach)
})

test('no bot messages itself, and threads and the user message any bot', () => {
  const [errands] = roster

  expect(messageProblem(errands, errands)).toBeTruthy()
  expect(roster.filter(to => messageProblem(undefined, to))).toEqual([])
})
