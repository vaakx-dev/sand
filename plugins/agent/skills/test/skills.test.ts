import { agentCreate } from '@sand/agents/contract'
import { startSand, type Sand } from '@sand/harness'
import { modelSettings } from '@sand/model/contract'
import { paths } from '@sand/paths/contract'
import { skills, skillsList } from '@sand/skills/contract'
import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'

let sand: Sand

afterEach(() => sand.stop())

const said = (text: string) => ({ type: 'text', text }) as const

const noBuiltins = { skills: { builtins: false } }

const start = async (load?: string) => {
  const call = { type: 'call', id: 'load', name: 'skill', input: { name: load } } as const
  const replies = [...(load ? [[call]] : []), [said('ok')], [said('ok')]]
  sand = await startSand([{ id: 'fake', api: 'anthropic', models: ['m'], replies }], {
    plugins: ['core/watch', 'core/agents', 'agent/skills'],
    options: noBuiltins,
  })
  const dir = join(sand.home, 'contributed', 'verify')
  await Bun.write(join(dir, 'SKILL.md'), '---\nname: verify\ndescription: Check that a change works\n---\nRun it.')
  sand.app.get(skills)!.register(dir)
  while (!(await sand.app.get(skills)!.list()).length) await Bun.sleep(10)
}

const botChat = async () => {
  const bot = await sand.ask(agentCreate, { role: 'bot', name: 'Helper' })
  const chat = sand.sessions.require(bot.id)
  sand.app.get(modelSettings)!.change(chat, { model: 'fake/m' })
  return { bot, chat }
}

const fromThreadAndBot = async (prompt: string) => {
  await start()
  await sand.turns.run(sand.chat('fake/m'), prompt)
  await sand.turns.run((await botChat()).chat, prompt)
  return sand.requests('fake').map(body => JSON.parse(body))
}

const skillTool = (request: { tools?: { name: string; description: string }[] }) => request.tools?.find(tool => tool.name === 'skill')

const systemText = (request: { system?: string | { text: string }[] }) =>
  typeof request.system === 'string' ? request.system : (request.system ?? []).map(part => part.text).join('\n')

const firstBlock = (request: { messages: { content: { text: string }[] }[] }) => request.messages.at(-1)!.content[0]!.text

test('threads and bots both list the skills a plugin registers after start in the system prompt without duplicating them on the skill tool', async () => {
  const [thread, fromBot] = await fromThreadAndBot('Hi')

  expect(systemText(thread)).toContain('## Skills')
  expect(systemText(thread)).toContain('- verify: Check that a change works')
  expect(systemText(fromBot)).toContain('- verify: Check that a change works')
  expect(skillTool(thread)?.description).not.toContain('- verify:')
  expect(skillTool(fromBot)?.description).toEqual(skillTool(thread)!.description)
})

test('a follow-up keeps one copy of the skill loaded in the previous turn', async () => {
  await start('verify')
  const { chat } = await botChat()
  await sand.turns.run(chat, 'Check the edit')
  await sand.turns.run(chat, 'Check the next edit')
  const followUp = JSON.parse(sand.requests('fake').at(-1)!)
  expect(JSON.stringify(followUp.messages).match(/Run it\./g)).toHaveLength(1)
})

test('omits the Skills section and skill tool when no skills are available', async () => {
  sand = await startSand([{ id: 'fake', api: 'anthropic', models: ['m'], replies: [[said('ok')]] }], {
    plugins: ['core/watch', 'agent/skills'],
    options: noBuiltins,
  })
  await sand.turns.run(sand.chat('fake/m'), 'Hi')
  const [request] = sand.requests('fake').map(body => JSON.parse(body))

  expect(systemText(request)).not.toContain('## Skills')
  expect(skillTool(request)).toBeUndefined()
})

test('a $mention loads the skill into the prompt for threads and bots alike', async () => {
  const [thread, fromBot] = (await fromThreadAndBot('Fix it, then $verify')).map(firstBlock)

  expect(thread).toStartWith('<skill name="verify"')
  expect(thread).toContain('Run it.')
  expect(fromBot).toEqual(thread!)
})

const skillIn = (folder: string, name: string) =>
  Bun.write(join(folder, '.sand', 'skills', name, 'SKILL.md'), `---
name: ${name}
description: ${name} here
---
Do ${name}.`)

const names = (list: { name: string }[]) => list.map(skill => skill.name)

test("a bot's skill list is the one its $mentions load from, not the open thread's", async () => {
  await start()
  const thread = sand.chat('fake/m')
  const { bot, chat } = await botChat()
  await skillIn(sand.app.get(paths)!.projectFolder(thread.cwd, thread.project), 'deploy')
  await skillIn(chat.cwd, 'notes')

  const forThread = names(await sand.ask(skillsList, { session: thread.id }))
  const forBot = names(await sand.ask(skillsList, { bot: bot.id }))
  expect(forThread).toEqual(['deploy', 'verify'])
  expect(forBot).toEqual(['notes', 'verify'])

  await sand.turns.run(chat, 'Take $notes')
  expect(firstBlock(JSON.parse(sand.requests('fake').at(-1)!))).toStartWith('<skill name="notes"')
})
