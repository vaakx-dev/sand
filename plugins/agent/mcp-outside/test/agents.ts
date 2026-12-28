import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { startSand } from '@sand/harness'
import { provideTools } from '../src/registry'
import { mcpServer } from '../src/server'

export async function startAgents() {
  const replies = ['Started', 'Finished'].map(text => [{ type: 'text' as const, text }])
  const sand = await startSand([{ id: 'fake', models: ['m'], replies }], { plugins: ['core/agents', 'agent/builtin-tools'] })
  const tools = provideTools(sand.app)
  await sand.app.settled()
  return { sand, tools }
}

if (import.meta.main) {
  const { sand, tools } = await startAgents()
  const call = sand.askAs({ device: 'local', kind: 'cli' })
  const server = mcpServer(work => work(call), tools(), { access: 'operate', here: sand.home })
  server.server.onclose = () => void sand.stop()
  await server.connect(new StdioServerTransport())
}
