import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Routed } from '../src/contract'
import { loadRouting } from '../src/host/routing'

let home: string | undefined

afterEach(() => {
  if (home) rmSync(home, { recursive: true, force: true })
  home = undefined
})

const routed = (id: string, title: string): Routed => ({ source: { owner: 'bot', id }, moment: { kind: 'needs', title, text: `${title} needs a login` } })

test('a moment with a source waits while no runtime is up, survives a host restart, and goes out in order once a runtime is up', async () => {
  home = mkdtempSync(join(tmpdir(), 'sand-notify-routing-'))
  const told: Routed[] = []
  let up = false
  const tell = (moment: Routed) => up && Boolean(told.push(moment))

  const first = await loadRouting(home, tell)
  await first.route(routed('docs', 'Docs'))
  await first.route(routed('errands', 'Errands'))
  expect(told).toEqual([])

  const restarted = await loadRouting(home, tell)
  up = true
  await restarted.flush()
  expect(told).toEqual([routed('docs', 'Docs'), routed('errands', 'Errands')])

  await restarted.route(routed('atlas', 'Atlas'))
  await (await loadRouting(home, tell)).flush()
  expect(told.map(moment => moment.source.id)).toEqual(['docs', 'errands', 'atlas'])
})
