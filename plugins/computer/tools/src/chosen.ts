import type { Agents, ChosenComputer } from '@sand/agents/contract'
import type { Sessions } from '@sand/chats/contract'
import type { Computer, Computers } from '@sand/computers/contract'
import type { ToolContext } from '@sand/tools/contract'

type Conversation = ToolContext['conversation']

interface Sources {
  computers: Computers
  agents: () => Agents | undefined
  sessions: Sessions
}

interface Target {
  id: string
  computer: Computer
}

const ids: Record<Exclude<ChosenComputer, `pc:${string}`>, string> = { own: 'browser', 'this-pc': 'desktop' }

const unnamed = 'Name a computer from computer list; this chat then keeps using it.'

const isPc = (computer: ChosenComputer): computer is `pc:${string}` => computer.startsWith('pc:')

const idOf = (computer: ChosenComputer) => (isPc(computer) ? computer.slice('pc:'.length) : ids[computer])

function chosenComputer(sessions: Sessions, registry: Agents | undefined, id: string): ChosenComputer | undefined {
  if (!registry) return undefined
  for (let current: string | undefined = id; current; current = sessions.open(current)?.parent ?? registry.get(current)?.parent) {
    const choice = registry.get(current)?.computer
    if (choice && choice !== 'none') return choice
  }
  return undefined
}

class Chooser {
  private readonly named = new Map<string, string>()

  constructor(private readonly sources: Sources) {}

  target(given: string | undefined, conversation: Conversation): Target {
    const id = given ?? this.named.get(conversation.id) ?? this.fallback(conversation)
    const computer = this.sources.computers.get(id)
    if (!computer) throw new Error(`No computer "${id}". Call computer with action "list" for the ids.`)
    if (given) this.named.set(conversation.id, given)
    return { id, computer }
  }

  private fallback(conversation: Conversation) {
    const choice = chosenComputer(this.sources.sessions, this.sources.agents(), conversation.id)
    if (choice) return idOf(choice)
    const [browser, ...others] = this.sources.computers.list().filter(info => info.kind === 'browser')
    if (browser && !others.length) return browser.id
    throw new Error(unnamed)
  }
}

export { Chooser, type Target }
