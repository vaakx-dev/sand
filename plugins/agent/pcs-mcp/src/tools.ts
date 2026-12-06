import { peersList, type PeerView } from '@sand/devices-contract'
import type { McpGroup, McpTool, McpToolContext, McpTools } from '@sand/mcp-server/contract'
import { type Copied, transfersCopy } from '@sand/transfers/contract'
import { bytes, joinDisposers } from '@sand/util'
import { isAbsolute, resolve } from 'node:path'
import { z } from 'zod'

type PcInput = z.output<typeof pcInput>

const ACTIONS = ['list', 'copy'] as const

const READ_ACTIONS = new Set<PcInput['action']>(['list'])

const COPY_TIMEOUT_MS = 60 * 60_000

const GROUP: McpGroup = { name: 'pcs', label: 'PCs', summary: 'list your PCs and copy files and folders between them' }

const pcInput = z.object({
  action: z.enum(ACTIONS).describe('The PC operation to perform'),
  from: z.string().min(1).optional().describe('For copy, the file or folder to copy; a full path when on another PC'),
  to: z.string().min(1).optional().describe('For copy, the destination path; files are overwritten and folders merged'),
  fromPc: z.string().min(1).optional().describe('For copy, the source PC name (default: this PC)'),
  toPc: z.string().min(1).optional().describe('For copy, the destination PC name (default: this PC)'),
})

function required<T>(value: T | undefined, field: string): T {
  if (value === undefined) throw new Error(`Missing required field: ${field}`)
  return value
}

const pcLine = ({ name, platform, status }: PeerView) =>
  `- ${name}${platform ? ` (${platform})` : ''}: ${status.phase === 'connected' ? 'reachable' : `not reachable, ${status.phase}`}`

const pcsText = (pcs: PeerView[]) => (pcs.length ? pcs.map(pcLine).join('\n') : 'No other PCs are paired.')

const copiedText = ({ folder, size, to, pc }: Copied) => `Copied the ${folder ? 'folder' : 'file'} (${bytes(size)}) to ${to}${pc ? ` on ${pc}` : ''}.`

const pathOn = (pc: string | undefined, path: string, here: string | undefined) => (pc || !here || isAbsolute(path) ? path : resolve(here, path))

async function runPc(input: PcInput, { call, here }: McpToolContext) {
  if (input.action === 'list') return pcsText(await call(peersList, {}))
  const from = pathOn(input.fromPc, required(input.from, 'from'), here)
  const to = pathOn(input.toPc, required(input.to, 'to'), here)
  return copiedText(await call(transfersCopy, { from, to, fromPc: input.fromPc, toPc: input.toPc }, { timeout: COPY_TIMEOUT_MS }))
}

const pcTool: McpTool<typeof pcInput> = {
  name: 'pc',
  description: 'List paired PCs and copy files or folders between them.',
  input: pcInput,
  access: 'operate',
  act: ({ action }) => ({ effect: READ_ACTIONS.has(action) ? 'read' : 'run' }),
  group: GROUP.name,
  run: runPc,
}

const offerPcTools = (tools: McpTools) => joinDisposers(tools.group(GROUP), tools.register(pcTool))

export { offerPcTools, pcTool }
