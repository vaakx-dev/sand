import type { ChatRef, Suggestion } from '@sand/composer/contract'
import type { Wire } from '@sand/devices-contract'
import { sig, type Sig } from '@sand/reactive'
import { type Guess, guessChange, guessRead } from '../contract'

export const createGuesses = (wire: Pick<Wire, 'call' | 'on'>) => {
  const known = new Map<string, Sig<Guess | null>>()
  const suggestions = new WeakMap<Guess, Suggestion>()
  const dismissed = new Set<string>()
  const asked = new Set<string>()
  const versions = new Map<string, number>()
  const reset = sig(0)
  let version = 0
  let resetAt = 0

  const slot = (id: string) => {
    const found = known.get(id)
    if (found) return found
    const value = sig<Guess | null>(null)
    known.set(id, value)
    return value
  }

  const put = (id: string, guess: Guess | null) => {
    const next = guess && !dismissed.has(guess.turn) ? guess : null
    if (next === null && !known.has(id)) return
    slot(id).update(old => {
      if (old?.turn === next?.turn && old?.text === next?.text) return old
      return next
    })
  }

  const load = ({ id, pc }: ChatRef) => {
    if (asked.has(id)) return
    asked.add(id)
    const startedAt = version
    void wire.call(guessRead, { session: id }, pc).then(
      guess => {
        if (resetAt <= startedAt && (versions.get(id) ?? 0) <= startedAt) put(id, guess)
      },
      () => {
        if (resetAt <= startedAt) asked.delete(id)
      },
    )
  }

  return {
    listen: () =>
      wire.on(
        guessChange,
        ([session, guess]) => {
          versions.set(session, ++version)
          put(session, guess)
        },
        { from: 'all' },
      ),
    reset() {
      resetAt = ++version
      versions.clear()
      asked.clear()
      known.clear()
      reset.set(resetAt)
    },
    of(chat: ChatRef) {
      reset.get()
      load(chat)
      const guess = slot(chat.id).get()
      if (!guess) return
      const previous = suggestions.get(guess)
      if (previous) return previous
      const suggestion = {
        text: guess.text,
        dismiss() {
          dismissed.add(guess.turn)
          if (known.get(chat.id)?.get()?.turn === guess.turn) put(chat.id, null)
        },
      }
      suggestions.set(guess, suggestion)
      return suggestion
    },
  }
}
