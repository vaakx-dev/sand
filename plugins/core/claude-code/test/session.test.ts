import type { AppOutput } from '@sand/accounts/contract'
import type { Json } from '@sand/app-plan'
import type { Media } from '@sand/media/contract'
import { expect, test } from 'bun:test'
import type { connect } from '../src/cli/connection'
import { openSession } from '../src/session/session'

const media: Media = { put: () => ({ hash: '', size: 0, mediaType: '' }), putFile: async () => ({ hash: '', size: 0, mediaType: '' }), path: () => '', data: () => undefined, exclude() {}, include() {}, inUse: () => () => {} }
const output: AppOutput = { text() {}, thinking() {}, call() {}, usage() {}, context() {}, pause() {}, finish() {}, fail() {}, exit() {} }

test('Claude Code starts, resumes and forks with one Sand prompt and no native instructions', async () => {
  const system = 'GLOBAL_SAND_ONLY\nREPO_SCOPED_ONLY'
  const setup = { model: 'claude-test', system, tools: [], cwd: '/work', persist: true }
  for (const start of ['new', 'resume', 'fork'] as const) {
    const initialized: Json[] = []
    const launch: typeof connect = async ({ args, env }) => {
      expect(env.CLAUDE_CODE_DISABLE_CLAUDE_MDS).toBe('1')
      expect(args[args.indexOf('--setting-sources') + 1]).toBe('')
      expect(args).toContain(start === 'new' ? '--session-id' : '--resume')
      expect(args.includes('--fork-session')).toBe(start === 'fork')
      return {
        pid: 1,
        async request(method, params = {}) {
          if (method === 'initialize') initialized.push(params)
          return {}
        },
        send() {},
        async close() {},
      }
    }
    const session = await openSession(setup, output, { media, connect: launch, report() {} }, { id: 'saved', start })
    await session.close()
    expect(initialized.map(request => request.systemPrompt)).toEqual([[system]])
    expect(JSON.stringify(initialized).match(/GLOBAL_SAND_ONLY/g)).toHaveLength(1)
  }
})
