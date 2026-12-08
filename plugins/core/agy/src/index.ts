import { llmPlans, type ProviderCapabilities } from '@sand/accounts/contract'
import { appPlan, type Provider } from '@sand/app-plan'
import { cli } from '@sand/config/contract'
import { media, type Media } from '@sand/media/contract'
import { definePlugin } from 'drydock'
import { join } from 'node:path'
import { listModels, readStatus, signIn, signOut } from './account'
import { startAcp } from './acp'
import { agy } from './binary'
import { blankConversation } from './blank'
import { conversationFile } from './conversation'
import { agyHistory } from './history'
import { readLimits } from './limits'
import { askAside, openSession } from './session'
import { type AcpPool, createAcpPool } from './pool'

const CAPS: ProviderCapabilities = {
  native: true,
  resume: true,
  inject: false,
  reconfigure: ['effort'],
  processScope: 'shared',
  cacheTtlMs: 60 * 60_000,
}

function antigravity(media: Media, workspace: string, pool: AcpPool): Provider {
  return {
    id: 'agy',
    label: 'Antigravity',
    name: 'Gemini',
    detail: 'Uses your sign-in from the Antigravity CLI (agy) on this PC',
    logo: 'antigravity',
    caps: CAPS,
    toolLoading: 'reopen',
    binary: agy,
    account({ folder }, report) {
      return {
        status: () => readStatus(folder),
        signIn: signal => signIn(signal, folder),
        signOut: () => signOut(folder),
        models: () => listModels(folder),
        usage: () => readLimits(folder),
        history: agyHistory(folder),
        blank: (session, values) => blankConversation(conversationFile(folder, session), values),
        open: (setup, output, resume) => openSession(setup, output, { media, folder, workspace, report, connect: startAcp, pool }, resume),
        aside: (setup, ask, signal) => askAside(setup, ask, { media, folder, workspace, report, connect: startAcp, pool }, signal),
      }
    },
  }
}

export default definePlugin({
  name: 'agy',
  description: 'Adds Antigravity (agy) to Settings → Accounts so sand can run Gemini models with sand’s own tools and prompt',
  inject: { cli, media },
  apply(ctx) {
    const workspace = join(ctx.cli.home, 'apps', 'agy')
    const pool = createAcpPool(startAcp)
    ctx.effect(() => () => void pool.close())
    ctx.watch(llmPlans, plans => plans?.register(appPlan(antigravity(ctx.media, workspace, pool), plans)))
  },
})
