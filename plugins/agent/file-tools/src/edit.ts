import type { Tool } from '@sand/tools/contract'
import { plural } from '@sand/util'
import { resolve } from 'node:path'
import { z } from 'zod'
import { atLine } from './at-line'
import { decode, encode, exclusive, readBytes, type Text } from './files'

const change = z.object({
  path: z.string().describe('File path, absolute or relative to the working directory'),
  old_string: z.string().min(1).describe('Exact text to replace'),
  new_string: z.string().describe('Replacement text'),
  replace_all: z.boolean().optional().describe('Replace every occurrence instead of requiring a unique match'),
})

const input = z
  .object({
    edits: z
      .array(change)
      .min(1)
      .optional()
      .describe('Every change, across any files; changes to one file apply in order'),
    path: z.string().optional().describe('Single-edit shorthand: file path, absolute or relative to the working directory'),
    old_string: z.string().min(1).optional().describe('Single-edit shorthand: exact text to replace'),
    new_string: z.string().optional().describe('Single-edit shorthand: replacement text'),
    replace_all: z.boolean().optional().describe('Single-edit shorthand: replace every occurrence instead of requiring a unique match'),
  })
  .superRefine((value, ctx) => {
    const hasTopLevel = value.path !== undefined || value.old_string !== undefined || value.new_string !== undefined
    if (value.edits && !hasTopLevel) return
    if (!value.edits && value.path !== undefined && value.old_string !== undefined && value.new_string !== undefined) return
    ctx.addIssue({
      code: 'custom',
      message: 'Provide either edits: [{ path, old_string, new_string, replace_all? }] or top-level { path, old_string, new_string, replace_all? }',
    })
  })

type EditItem = z.infer<typeof change>
type Change = EditItem & { full: string }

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
  original: Uint8Array
}

const matchEndings = (text: string, content: string) =>
  content.includes('\r\n') ? (text.includes('\r\n') ? text : text.replaceAll('\n', '\r\n')) : text.replaceAll('\r\n', '\n')

const lineAt = (content: string, index: number) => content.slice(0, index).split('\n').length

const problem = (count: number, { path, replace_all }: Change) => {
  if (count === 0) return `old_string not found in ${path}`
  if (count > 1 && !replace_all) return `old_string matches ${count} times in ${path}; add context or set replace_all`
}

const replaceIn = (content: string, edit: Change) => {
  const target = matchEndings(edit.old_string, content)
  const count = content.split(target).length - 1
  const error = problem(count, edit)
  if (error) return { error }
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
  changes.map((edit, index) => {
    const file = files.get(edit.full)!
    const result = replaceIn(file.content, edit)
    if (result.error === undefined) {
      file.content = result.next
      return result.summary
    }
    const which = changes.length > 1 ? `Edit ${index + 1} of ${changes.length}: ` : ''
    throw new Error(`${which}${result.error}. No files were changed.`)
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
    'Replace exact text in files. Pass edits: [{ path, old_string, new_string, replace_all? }] for one or more changes across any files, or top-level { path, old_string, new_string, replace_all? } for a single edit.',
    'Each old_string must match exactly once unless replace_all is set; all changes apply or none do. Read the files first.',
  ].join(' '),
  input,
  needs: ['pc'],
  act: given => {
    const paths = [...new Set(changesOf(given).map(item => item.path))]
    return { effect: 'write', paths, summary: `Edit ${paths.join(', ')}` }
  },
  run(given, { cwd }) {
    const changes = changesOf(given).map(item => ({ ...item, full: resolve(cwd, item.path) }))
    const paths = [...new Set(changes.map(item => item.full))]
    return holdingAll(paths, () => editAll(changes, paths))
  },
}
