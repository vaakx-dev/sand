import type { InputOf } from '@sand/host-hub/contract'
import { loginAdd, loginChange, loginKinds, loginRemove, loginsState, loginsToolGroup, loginUses } from '@sand/logins/contract'
import type { McpTool } from '@sand/mcp-server/contract'
import { z } from 'zod'
import { group, loginId, name, secret, site } from './fields'
import { changedText, loginsText, usesText } from './text'

type Added = InputOf<typeof loginAdd>

const listInput = z.object({})

const addInput = z.object({
  kind: z.enum(loginKinds).describe('website for a sign-in with a username and password, key for an API key or token'),
  name,
  site: site.optional().describe("A website login's domain, such as bank.com"),
  username: secret.optional().describe("A website login's username"),
  password: secret.optional().describe("A website login's password"),
  totp: secret.optional().describe("A website login's authenticator secret or otpauth:// link, so login_code fills its codes"),
  value: secret.optional().describe("A key's value"),
})

const changeInput = z.object({
  id: loginId,
  name: name.optional(),
  site: site.optional(),
  username: secret.optional().describe('A new username for a website login'),
  password: secret.optional().describe('A new password for a website login'),
  value: secret.optional().describe('A new value for a key'),
  totp: secret.nullable().optional().describe('A new authenticator secret or otpauth:// link for a website login, or null to remove it'),
  bots: z.array(z.string().min(1)).optional().describe('The ids of every bot that may use it, replacing the list'),
  threads: z.array(z.string().min(1)).optional().describe('The ids of every thread that may use it, replacing the list'),
  ask: z.boolean().optional().describe('True to keep it for the user only ("Ask me every time"): no agent may use it'),
})

const idInput = z.object({ id: loginId })

const addedOf = ({ kind, name, site, username, password, totp, value }: z.output<typeof addInput>): Added => {
  if (kind === 'key') {
    if (!value) throw new Error('A key needs its value')
    return { kind, name, value }
  }
  if (!site || !username || !password) throw new Error('A website login needs its site, username and password')
  return { kind, name, site, username, password, ...(totp && { totp }) }
}

const listTool: McpTool<typeof listInput> = {
  name: 'login_list',
  description:
    "List the user's saved logins and keys, who may use each, your access and the connected password managers. Values stay hidden: use login_fill, a shell command's logins parameter, or request_secret for a new one",
  input: listInput,
  access: 'read',
  group: loginsToolGroup,
  run: async (input, { call }) => loginsText(await call(loginsState, input)),
}

const addTool: McpTool<typeof addInput> = {
  name: 'login_add',
  description:
    'Save a website login or a key, encrypted. The thread or bot that saves it may use it at once; share it further with login_change',
  input: addInput,
  secret: ['username', 'password', 'totp', 'value'],
  access: 'operate',
  group: group.name,
  run: async (input, { call }) => changedText('Saved', await call(loginAdd, addedOf(input))),
}

const changeTool: McpTool<typeof changeInput> = {
  name: 'login_change',
  description:
    'Change a saved login: its name, site, values, or who may use it. Values of password manager logins change in the manager',
  input: changeInput,
  secret: ['username', 'password', 'value', 'totp'],
  access: 'operate',
  group: group.name,
  run: async (input, { call }) => changedText('Changed', await call(loginChange, input)),
}

const removeTool: McpTool<typeof idInput> = {
  name: 'login_remove',
  description: 'Delete a saved login. A password manager item stays in the manager',
  input: idInput,
  access: 'operate',
  group: group.name,
  run: async (input, { call }) => {
    await call(loginRemove, input)
    return `Removed login ${input.id}.`
  },
}

const usesTool: McpTool<typeof idInput> = {
  name: 'login_uses',
  description: 'Show when, where and by whom a saved login was used, newest first',
  input: idInput,
  access: 'read',
  group: group.name,
  run: async (input, { call }) => usesText(input.id, await call(loginUses, input)),
}

const loginTools: McpTool[] = [listTool, addTool, changeTool, removeTool, usesTool]

export { loginTools }
