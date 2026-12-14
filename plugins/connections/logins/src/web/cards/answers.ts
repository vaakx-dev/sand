import { sig, type Sig } from '@sand/reactive'
import type { AskStatus, AskAnswer } from '../../contract'

export const answerBook = () => {
  const book = new Map<string, Sig<AskStatus | undefined>>()
  const of = (id: string) => {
    const found = book.get(id) ?? sig<AskStatus | undefined>(undefined)
    book.set(id, found)
    return found
  }
  const record = ({ id, status }: AskAnswer) => of(id).set(status)
  return { of, record }
}

export type AnswerBook = ReturnType<typeof answerBook>
