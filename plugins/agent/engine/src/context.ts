import { llm } from '@sand/accounts/contract'
import { cli } from '@sand/config/contract'
import { ledger } from '@sand/ledger/contract'
import { modelSettings } from '@sand/model/contract'
import { context } from '@sand/prompt/contract'
import { tools } from '@sand/tools/contract'
import type { Context } from 'drydock'

const inject = { llm, tools, ledger, cli, modelSettings, context }

type EngineContext = Context<typeof inject>

export { inject }
export type { EngineContext }
