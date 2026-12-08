import type { Json } from '@sand/app-plan'
import { expect, test } from 'bun:test'
import { codexAccount } from '../src/account/account'
import type { Pool } from '../src/server/pool'

const effortEntry = (reasoningEffort: string) => ({ reasoningEffort, description: reasoningEffort })

const listedModel = (model: string, displayName: string, efforts: string[], extra: Json = {}): Json => ({
  id: model,
  model,
  displayName,
  hidden: false,
  defaultReasoningEffort: 'medium',
  supportedReasoningEfforts: efforts.map(effortEntry),
  inputModalities: ['text', 'image'],
  ...extra,
})

const poolWith = (models: Json[]): Pool => ({
  request: async method => (method === 'model/list' ? { data: models } : {}),
  open: async () => {
    throw new Error('unused')
  },
  listen: () => () => true,
  close() {},
})

test('optional-reasoning Codex models expose none while mandatory-reasoning models do not', async () => {
  const levels = ['low', 'medium', 'high', 'xhigh', 'max']
  const pool = poolWith([
    listedModel('gpt-6-luna', 'GPT-6-Luna', levels),
    listedModel('gpt-5.6-luna', 'GPT-5.6-Luna', levels),
    listedModel('gpt-6-astra', 'GPT-6-Astra', levels),
    listedModel('gpt-6.2-sol', 'GPT-6.2-Sol', levels),
    listedModel('gpt-hidden', 'Hidden', levels, { hidden: true }),
  ])

  const found = await codexAccount(pool).models()

  expect(found.map(({ name, efforts, defaultEffort }) => ({ name, efforts, defaultEffort }))).toEqual([
    { name: 'gpt-6-luna', efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium' },
    { name: 'gpt-5.6-luna', efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium' },
    { name: 'gpt-6-astra', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium' },
    { name: 'gpt-6.2-sol', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium' },
  ])
})
