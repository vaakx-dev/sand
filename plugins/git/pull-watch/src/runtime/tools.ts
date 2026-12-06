import type { Tool, Tools } from '@sand/tools/contract'
import { z } from 'zod'
import type { Follows } from './follows'

const ACTIONS = ['follow', 'unfollow'] as const

const GROUP = 'github'

const input = z.object({
  action: z.enum(ACTIONS).describe('follow or unfollow'),
  pull: z.string().trim().min(1).describe('Pull request URL or owner/name#number'),
})

function listed(follows: Follows, thread: string) {
  const pulls = follows.list(thread)
  if (!pulls.length) return 'This chat follows no pull requests now.'
  return `This chat follows: ${pulls.map(pull => `${pull.repo}#${pull.number}`).join(', ')}.`
}

function pullFollowTool(follows: Follows): Tool<typeof input> {
  return {
    name: 'pr_follow',
    description: 'Follow or unfollow a GitHub pull request in this chat so CI results, reviews, comments, and merge state wake it up.',
    input,
    needs: ['thread'],
    group: GROUP,
    act: () => ({ effect: 'read' }),
    async run({ action, pull }, { conversation }) {
      if (action === 'follow') {
        const followed = await follows.followText(conversation.id, pull)
        return `Following ${followed.repo}#${followed.number}. ${listed(follows, conversation.id)}`
      }
      const removed = follows.unfollow(conversation.id, pull)
      return `${removed ? 'Stopped following it.' : "This chat wasn't following it."} ${listed(follows, conversation.id)}`
    },
  }
}

function registerTools(tools: Tools, follows: Follows) {
  return tools.register(pullFollowTool(follows))
}

export { registerTools }
