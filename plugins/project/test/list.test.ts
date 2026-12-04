import { expect, test } from 'bun:test'
import type { Project, ProjectPlace } from '../src/contract'
import { createProjectLister } from '../src/registry/list'

const place: ProjectPlace = { device: 'pc-a', home: '/home/user', sep: '/', root: '/home/user/projects' }

const project = (id: string, path: string): Project => ({
  id,
  name: id,
  copies: { 'pc-a': { path, added: 1, updated: 1 } },
  updated: 1,
})

test('createProjectLister caches existence checks within TTL and refreshes on expiry or invalidation', () => {
  let clock = 1_000
  const present = new Set(['/work/alpha'])
  const checked: string[] = []
  const lister = createProjectLister({
    ttlMs: 5_000,
    now: () => clock,
    exists: path => {
      checked.push(path)
      return present.has(path)
    },
  })
  const projects = [project('alpha', '/work/alpha'), project('beta', '/work/beta')]

  expect(lister.list(projects, place).missing).toEqual(['beta'])
  expect(checked).toEqual(['/work/alpha', '/work/beta'])

  clock = 3_000
  present.add('/work/beta')
  expect(lister.list(projects, place).missing).toEqual(['beta'])
  expect(checked).toHaveLength(2)

  lister.invalidate()
  expect(lister.list(projects, place).missing).toEqual([])
  expect(checked).toHaveLength(4)

  clock = 8_000
  present.delete('/work/alpha')
  expect(lister.list(projects, place).missing).toEqual(['alpha'])
  expect(checked).toHaveLength(6)
})
