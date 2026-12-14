import { modelsPrice } from '@sand/accounts/contract'
import type { McpGroup, McpTool, McpToolContext, McpTools } from '@sand/mcp-server/contract'
import { modelsList } from '@sand/model/contract'
import { joinDisposers } from '@sand/util'
import { z } from 'zod'
import { modelList } from './model'

type ModelInput = z.output<typeof modelInput>

const ACTIONS = ['list', 'set_price'] as const

const READ_ACTIONS = new Set<ModelInput['action']>(['list'])

const GROUP: McpGroup = { name: 'models', label: 'Models', summary: 'list the models you can use and set the price of a model' }

const dollars = (what: string) => z.number().nonnegative().optional().describe(`For set_price, US dollars per million ${what}`)

const modelInput = z.object({
  action: z.enum(ACTIONS).describe('The model operation to perform'),
  thread: z.string().optional().describe('For list, mark the model this thread uses (default: current thread)'),
  query: z.string().trim().min(1).optional().describe('For list, filter models by id, label, or provider substring (case-insensitive)'),
  provider: z.string().trim().min(1).optional().describe('For list, filter models to a provider or source prefix'),
  model: z.string().min(1).optional().describe('For set_price, the model id from list or the Usage page'),
  input: dollars('input tokens'),
  output: dollars('output tokens'),
  cache_read: dollars('cached input tokens read (default: input price)'),
  cache_write: dollars('input tokens written to the cache (default: input price)'),
})

function required<T>(value: T | undefined, field: string): T {
  if (value === undefined) throw new Error(`Missing required field: ${field}`)
  return value
}

async function runModel(given: ModelInput, { call }: McpToolContext) {
  if (given.action === 'list') {
    return modelList(await call(modelsList, { thread: given.thread }), { query: given.query, provider: given.provider })
  }
  const model = required(given.model, 'model')
  const input = required(given.input, 'input')
  const output = required(given.output, 'output')
  const cacheRead = given.cache_read ?? input
  const cacheWrite = given.cache_write ?? input
  await call(modelsPrice, { model, price: { input, output, cacheRead, cacheWrite } })
  return `${model} now costs $${input} per million input tokens and $${output} per million output tokens`
}

const modelTool: McpTool<typeof modelInput> = {
  name: 'model',
  description: 'List available models and configure per-million-token pricing.',
  input: modelInput,
  access: 'operate',
  act: ({ action }) => ({ effect: READ_ACTIONS.has(action) ? 'read' : 'run' }),
  group: GROUP.name,
  run: runModel,
}

const offerModelTools = (tools: McpTools) => joinDisposers(tools.group(GROUP), tools.register(modelTool))

export { modelTool, offerModelTools }
