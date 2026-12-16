import type { Tool } from '@sand/tools/contract'
import { isRecord, plural } from '@sand/util'
import { resolve } from 'node:path'
import { z } from 'zod'
import { atLine } from './at-line'
import { decode, encode, exclusive, readBytes, type Text } from './files'
import { matchingLines, nearby } from './matches'

const change = z.strictObject({
  path: z.string().min(1).describe('File path, absolute or relative to the working directory'),
  old_string: z.string().min(1).describe('Exact text to replace'),
  new_string: z.string().describe('Replacement text'),
  replace_all: z.boolean().optional().describe('Replace every occurrence instead of requiring a unique match'),
})

function normalize(value: unknown) {
  if (!isRecord(value) || typeof value.path !== 'string' || !Array.isArray(value.edits)) return value
  const { path, edits, ...rest } = value
  if (!edits.length) return { path, ...rest }
  const items = edits.map(item => isRecord(item) && item.path === undefined ? { ...item, path } : item)
  return { ...value, edits: items }
}

const fields = z
  .strictObject({
    edits: z
      .array(change)
      .min(1)
      .optional()
      .describe('Every change, across any files; changes to one file apply in order'),
    path: z.string().min(1).optional().describe('Single file path or shared path for every item in edits'),
    old_string: z.string().min(1).optional().describe('Single-edit shorthand: exact text to replace'),
    new_string: z.string().optional().describe('Single-edit shorthand: replacement text'),
    replace_all: z.boolean().optional().describe('Single-edit shorthand: replace every occurrence instead of requiring a unique match'),
  })
  .superRefine((value, ctx) => {
    if (value.edits && value.old_string === undefined && value.new_string === undefined && value.replace_all === undefined) {
      value.edits.forEach((item, index) => {
        if (value.path !== undefined && item.path !== value.path) {
          ctx.addIssue({ code: 'custom', path: ['edits', index, 'path'], message: 'Must match the top-level path. Omit the top-level path to edit multiple files.' })
        }
      })
      return
    }
    if (!value.edits && value.path !== undefined && value.old_string !== undefined && value.new_string !== undefined) return
    ctx.addIssue({
      code: 'custom',
      message: 'Provide either edits: [{ path, old_string, new_string, replace_all? }] or top-level { path, old_string, new_string, replace_all? }',
    })
  })

const input = z.preprocess(normalize, fields)

type EditItem = z.infer<typeof change>
type Change = EditItem & { full: string; index?: number }

function changesOf(given: z.output<typeof input>): EditItem[] {
  if (given.edits) return given.edits
  return [
    {
      path: given.path!,
      old_string: given.old_string!,
      new_string: given.new_string!,
      ...(given.replace_all !== undefined && { replace_all: given.replace_all }),
    },
  ]
}

interface File extends Text {
  modified?: boolean
  original: Uint8Array
}

const matchEndings = (text: string, content: string) =>
  content.includes('\r\n') ? (text.includes('\r\n') ? text : text.replaceAll('\n', '\r\n')) : text.replaceAll('\r\n', '\n')

const lineAt = (content: string, index: number) => content.slice(0, index).split('\n').length

const replaceIn = (content: string, edit: Change) => {
  const target = matchEndings(edit.old_string, content)
  const count = content.split(target).length - 1
  if (!count) return { error: `old_string not found in ${edit.path}.`, lines: nearby(content, target) }
  if (count > 1 && !edit.replace_all) {
    return { error: `old_string matches ${count} times in ${edit.path}; add context or set replace_all: true.`, lines: matchingLines(content, target) }
  }
  const replacement = matchEndings(edit.new_string, content)
  const next = edit.replace_all ? content.replaceAll(target, replacement) : content.replace(target, () => replacement)
  const summary =
    count > 1
      ? `Replaced ${plural(count, 'occurrence')} in ${edit.path}`
      : `Replaced 1 occurrence in ${edit.path}${atLine(lineAt(content, content.indexOf(target)))}`
  return { next, summary }
}

const readAll = async (paths: string[]) => {
  const originals = await Promise.all(paths.map(readBytes))
  return new Map(paths.map((path, index): [string, File] => [path, { original: originals[index]!, ...decode(originals[index]!) }]))
}

const applyAll = (changes: Change[], files: Map<string, File>) =>
  changes.map(edit => {
    const file = files.get(edit.full)!
    const result = replaceIn(file.content, edit)
    if (result.error === undefined) {
      file.modified ||= file.content !== result.next
      file.content = result.next
      return result.summary
    }
    const which = edit.index === undefined ? '' : `edits[${edit.index}]: `
    const note = file.modified ? ' An earlier edit in this batch already modified this file.' : ''
    const message = `${which}${result.error}${note} No files were changed.`
    throw new Error([message, ...result.lines].join('\n'))
  })

const encodeAll = (files: Map<string, File>) =>
  [...files].map(([path, file]): [string, Uint8Array] => {
    const encoded = encode(file)
    if (encoded.error === undefined) return [path, encoded.bytes]
    throw new Error(`Can't save ${path}: ${encoded.error}. No files were changed.`)
  })

const writeAll = async (files: Map<string, File>) => {
  const written: string[] = []
  try {
    for (const [path, bytes] of encodeAll(files)) {
      await Bun.write(path, bytes)
      written.push(path)
    }
  } catch (error) {
    await Promise.all(written.map(path => Bun.write(path, files.get(path)!.original)))
    throw error
  }
}

const holdingAll = <T>(paths: string[], task: () => Promise<T>) =>
  paths.toSorted().reduceRight((inner, path) => () => exclusive(path, inner), task)()

const editAll = async (changes: Change[], paths: string[]) => {
  const files = await readAll(paths)
  const summaries = applyAll(changes, files)
  await writeAll(files)
  return summaries.join('\n')
}

export const edit: Tool<typeof input> = {
  name: 'edit',
  description: [
    'Replace exact text in files. Pass edits: [{ path, old_string, new_string, replace_all? }] for one or more changes across files (a shared path may go outside edits), or top-level { path, old_string, new_string, replace_all? } for a single edit.',
    'Each old_string must match exactly once unless replace_all is set; all changes apply or none do. Read the files first.',
  ].join(' '),
  input,
  needs: ['pc'],
  act: given => {
    const paths = [...new Set(changesOf(given).map(item => item.path))]
    return { effect: 'write', paths, summary: `Edit ${paths.join(', ')}` }
  },
  run(given, { cwd }) {
    const changes = changesOf(given).map((item, index) => ({ ...item, full: resolve(cwd, item.path), index: given.edits ? index : undefined }))
    const paths = [...new Set(changes.map(item => item.full))]
    return holdingAll(paths, () => editAll(changes, paths))
  },
}
