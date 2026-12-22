import type { Tool } from '@sand/tools/contract'
import { z } from 'zod'
import type { Check, CheckOutcome } from './read'
import { type TargetGit, watchedOf } from './target'
import { type Timing, waitChecks } from './wait'
import { type Logs, whyFailed } from './why'

interface ChecksDeps {
  git: TargetGit
  client: Logs
  timing: Timing
  settled(conversation: string, sha: string, outcome: CheckOutcome): void
}

const timeoutMs = 1_200_000
const settleGrace = 60_000

const input = z.object({
  target: z
    .union([z.number().int().positive(), z.string().trim().min(1)])
    .optional()
    .describe(
      "What to wait on: a PR number, URL or owner/name#number; a branch, tag or commit SHA in this folder's repo; or an Actions run URL or run:<id>. URLs work from any folder. Default: the commit this folder's branch last pushed, which is its PR's head.",
    ),
})

const checksTool = (deps: ChecksDeps): Tool<typeof input> => ({
  name: 'pr_checks',
  description:
    "Wait for a GitHub Actions workflow or release run (run:<id> or run URL), or all checks on a PR, branch, tag or commit. Defaults to this branch's last pushed commit. Returns early on the first failure with failing tests or steps and error logs, on timeout or when a message arrives. No background process, sleep or gh watch needed.",
  input,
  effect: 'read',
  needs: ['folder'],
  timeoutMs: timeoutMs + settleGrace,
  async run({ target }, { cwd, conversation, signal, messaged, progress }) {
    const watched = await watchedOf(deps, cwd, target)
    const explain = (failed: Check) => whyFailed(deps.client, watched.repo, failed)
    const settled = (outcome: CheckOutcome) => {
      if (watched.kind === 'commit') deps.settled(conversation.id, watched.sha, outcome)
    }
    return `${watched.title}: ${await waitChecks({ read: watched.read, explain, settled, progress, signal, messaged, timeoutMs, timing: deps.timing })}`
  },
})

export { type ChecksDeps, checksTool }
