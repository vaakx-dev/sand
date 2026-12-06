import type { ImageBlock } from '@sand/chats/contract'
import { matchesText, type Box, type Computer, type Computers, type Found, type Outcome, type UiElement } from '@sand/computers/contract'
import type { Media } from '@sand/media/contract'
import type { Effect, Tool, ToolContext } from '@sand/tools/contract'
import { clip } from '@sand/util'
import { z } from 'zod'
import { actionInput, resolveAction } from './action'
import type { Chooser } from './chosen'
import { Listed, type Owner } from './listed'

interface Search {
  text: string
  match: number
}

const ACTIONS = ['list', 'screenshot', 'elements', 'read', 'act'] as const

type Action = (typeof ACTIONS)[number]

const EFFECTS: Record<Action, Effect> = {
  list: 'read',
  screenshot: 'read',
  elements: 'read',
  read: 'read',
  act: 'run',
}

const GROUP = 'computer'
const MAX_ELEMENTS = 400
const PREVIEW_CHARS = 120
const READ_CHARS = 20_000
const SCREENSHOT_FIT = { width: 1568, height: 1568 }

const input = z.object({
  action: z.enum(ACTIONS).describe('list, screenshot, elements, read or act'),
  computer: z
    .string()
    .optional()
    .describe("Computer id from list (default: last named in this chat, bot's chosen one, or the only browser)"),
  find: z
    .string()
    .min(1)
    .optional()
    .describe('Browsers only: text to find and scroll into view, listing matching elements and their row, for elements'),
  match: z.number().int().min(1).optional().describe('Which match of find (default 1), for elements'),
  ref: z.string().optional().describe('Element ref from elements (default: main page text), for read'),
  offset: z.number().int().min(0).optional().describe('Characters to skip (default 0), for read'),
  step: actionInput.optional().describe('Interaction to perform (click, hold, move, drag, scroll, type, key, wait or open), for act'),
  screenshot: z.boolean().optional().describe('Return a screenshot after acting (default true), for act'),
})

function round(value: number) {
  return value.toFixed(3)
}

function boxText(box: Box) {
  return `[${round(box.left)}, ${round(box.top)}, ${round(box.right)}, ${round(box.bottom)}]`
}

function preview(text: string) {
  return clip(text, PREVIEW_CHARS)
}

function elementLine({ ref, role, name, value, href, box }: UiElement) {
  return [ref, role, name && `"${preview(name)}"`, value && `= ${JSON.stringify(preview(value))}`, href && `→ ${href}`, boxText(box)].filter(Boolean).join(' ')
}

function elementLines(elements: UiElement[]) {
  const more = elements.length > MAX_ELEMENTS ? [`…and ${elements.length - MAX_ELEMENTS} more.`] : []
  return [...elements.slice(0, MAX_ELEMENTS).map(elementLine), ...more]
}

function matches(count: number) {
  return `${count} match${count === 1 ? '' : 'es'}`
}

function searchNote(computer: Computer, { text, match }: Search, found: Found | undefined, hit: UiElement | undefined) {
  if (!found) return `This ${computer.info.kind} cannot find text, so nothing was scrolled. Scroll to look for "${text}".`
  if (match > found.count) return `${matches(found.count)} for "${text}"${found.count ? `; there is no match ${match}` : ''}.`
  return `Match ${match} of ${found.count} for "${text}", scrolled into view${hit ? ` as ${hit.ref}` : ''}.`
}

function sameRow(box: Box, other: Box) {
  return box.top < other.bottom && box.bottom > other.top
}

function searchLines(computer: Computer, search: Search, found: Found | undefined, elements: UiElement[]) {
  const hit = elements.find(element => element.ref === found?.ref)
  const shown = elements.filter(element => matchesText(element, search.text) || (hit && sameRow(element.box, hit.box)))
  const summary = `${shown.length} of ${elements.length} elements on screen match "${search.text}" or share a row with the match; leave out find to list them all.`
  return [searchNote(computer, search, found, hit), summary, ...elementLines(shown)]
}

function textPage(text: string, offset: number) {
  if (!text) return 'No text.'
  const end = Math.min(text.length, offset + READ_CHARS)
  if (offset === 0 && end === text.length) return text
  const more = end < text.length ? ` Pass offset ${end} for more.` : ''
  return `${text.slice(offset, end)}\n\n[Characters ${offset}–${end} of ${text.length}.${more}]`
}

function outcomeText(outcome: Outcome | undefined) {
  switch (outcome?.type) {
    case 'navigated':
      return ` The URL changed from ${outcome.from} to ${outcome.to}.`
    case 'unchanged':
      return ' Nothing changed: the URL, the page and the screen are as before.'
    case 'changed':
    case undefined:
      return ''
  }
}

function listComputers(computers: Computers) {
  return (
    computers
      .list()
      .map(({ id, label, kind, os }) => `${id}: ${label} (${kind}, ${os})`)
      .join('\n') || 'No computers are available.'
  )
}

async function capture(media: Media, id: string, computer: Computer) {
  const shot = await computer.screenshot(SCREENSHOT_FIT)
  const image: ImageBlock = { ...media.put(shot.png, 'image/png'), type: 'image', mediaType: 'image/png', name: `${id}.png` }
  return [{ type: 'text' as const, text: [`${shot.width}×${shot.height} pixels.`, shot.note].filter(Boolean).join('\n') }, image]
}

function computerTool(computers: Computers, media: Media, chooser: Chooser): Tool<typeof input> {
  const listed = new Listed()

  function ownerOf(computer: string, { conversation }: ToolContext): Owner {
    return { computer, chat: conversation.id }
  }

  function locate(computer: Computer, owner: Owner) {
    return async (ref: string) => {
      const element = listed.element(owner, ref)
      return computer.locate ? computer.locate(element) : element.box
    }
  }

  function targetOf(given: string | undefined, { conversation }: ToolContext) {
    return chooser.target(given, conversation)
  }

  async function listElements(id: string, target: Computer, context: ToolContext) {
    const found = await target.elements()
    listed.remember(ownerOf(id, context), found)
    return found
  }

  async function runElements(computer: string | undefined, find: string | undefined, match: number, context: ToolContext) {
    const { id, computer: target } = targetOf(computer, context)
    if (find === undefined) {
      const found = await listElements(id, target, context)
      return found.length ? elementLines(found).join('\n') : 'No elements found.'
    }
    const found = await target.find?.(find, match)
    return searchLines(target, { text: find, match }, found, await listElements(id, target, context)).join('\n')
  }

  async function runRead(computer: string | undefined, ref: string | undefined, offset: number, context: ToolContext) {
    const { computer: target } = targetOf(computer, context)
    if (!target.read) return `This ${target.info.kind} cannot read text. Take a screenshot instead.`
    return textPage(await target.read(ref), offset)
  }

  async function runAct(
    computer: string | undefined,
    step: z.output<typeof actionInput> | undefined,
    withScreenshot: boolean,
    context: ToolContext,
  ) {
    if (!step) throw new Error('act requires step.')
    const { id, computer: target } = targetOf(computer, context)
    const outcome = await target.act(await resolveAction(step, locate(target, ownerOf(id, context))))
    const done = `Done: ${step.type}.${outcomeText(outcome)}`
    if (!withScreenshot) return done
    return [{ type: 'text' as const, text: done }, ...(await capture(media, id, target))]
  }

  return {
    name: 'computer',
    group: GROUP,
    description: 'List browsers and desktops, take screenshots, inspect UI elements, read page text, or interact with them.',
    input,
    needs: ['computer'],
    act: ({ action }) => ({ effect: EFFECTS[action] }),
    run({ action, computer, find, match = 1, ref, offset = 0, step, screenshot = true }, context) {
      if (action === 'list') return listComputers(computers)
      if (action === 'screenshot') {
        const { id, computer: target } = targetOf(computer, context)
        return capture(media, id, target)
      }
      if (action === 'elements') return runElements(computer, find, match, context)
      if (action === 'read') return runRead(computer, ref, offset, context)
      return runAct(computer, step, screenshot, context)
    },
  }
}

export { computerTool, GROUP as group }
