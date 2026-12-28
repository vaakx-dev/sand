import { internalNoteBlock, type Message, type Session, sessionEntry, typedByPerson } from '@sand/chats/contract'
import { freshEntry, turnStart } from '@sand/engine/contract'
import type { Context } from 'drydock'

const REMINDER = 'This explicit correction has recurred here. Check for conflicting guidance and address the cause within the current scope. Do not infer a global preference.'

function trackCorrections(ctx: Context) {
  const latest = new WeakMap<Session, string>()
  const key = crypto.getRandomValues(new Uint8Array(32))
  ctx.on(sessionEntry, (session, entry) => {
    if (entry.type === freshEntry) latest.delete(session)
  })
  ctx.on(turnStart, (session, message, turn) => {
    if (turn.origin !== 'user' || message.content.length !== 1 || !typedByPerson(message)) return
    const block = message.content[0]
    if (block?.type !== 'text') return
    const correction = /^correction:[ \t]+(\S.*)$/i.exec((block.typed ?? block.text).trim())?.[1]
    if (!correction) return
    const fingerprint = new Bun.CryptoHasher('sha256', key).update(JSON.stringify([session.project, session.cwd, correction])).digest('hex')
    const previous = latest.get(session)
    latest.set(session, fingerprint)
    if (previous !== fingerprint) return
    const note: Message = { role: 'user', content: [internalNoteBlock('guidance', REMINDER)] }
    session.append('message', note, { turn: turn.id })
  })
}

export { trackCorrections }
