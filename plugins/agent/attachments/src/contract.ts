import type { DocumentBlock, ImageBlock, Prompt, ToolResultContent, UserContent } from '@sand/chats/contract'
import { helloField, type InputOf, request, schema, type } from '@sand/host-hub/contract'
import { service } from 'drydock'

export interface AttachmentLimits {
  uploadBytes: number
}

export interface Attachments {
  isMedia(path: string): boolean
  isVideo(path: string): boolean
  fromFile(path: string): Promise<ImageBlock | DocumentBlock>
  fromBytes(data: Uint8Array, name: string): Promise<ImageBlock | DocumentBlock>
  readVideo(path: string): Promise<ToolResultContent[]>
}

export const attachments = service<Attachments>('attachments')

export const helloAttachments = helloField<AttachmentLimits>('attachments')

export type Uploaded = { added: UserContent } | { refused: string }

export const attachmentsAdd = request('attachments.add', {
  input: z => z.object({ path: z.string().min(1), cwd: z.string().optional() }),
  output: type<UserContent>(),
  callers: 'any',
})

export const attachmentsUpload = request('attachments.upload', {
  input: z => z.object({ transfer: z.string(), name: z.string(), chunks: z.number().int(), size: z.number().int() }),
  output: type<Uploaded>(),
  callers: 'any',
})

type Add = (request: typeof attachmentsAdd, input: InputOf<typeof attachmentsAdd>) => Promise<UserContent>

export const promptOf = (text: string, content: UserContent[]): Prompt => {
  if (!content.length) return text
  return text.trim() ? [...content, { type: 'text', text }] : content
}

export const filesInput = schema(z =>
  z
    .array(z.string().min(1))
    .optional()
    .describe('Files on this PC to attach, by path'),
)

export const promptWithFiles = async (add: Add, text: string, files: string[] = [], cwd?: string) =>
  promptOf(text, await Promise.all(files.map(path => add(attachmentsAdd, { path, ...(cwd && { cwd }) }))))
