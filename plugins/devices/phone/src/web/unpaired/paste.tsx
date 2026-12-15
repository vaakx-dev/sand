import { pageLinkKeys } from '@sand/devices-contract'
import { Button, Input } from '@sand/ui'
import { useState } from 'react'

const tokenOf = (text: string) => {
  try {
    const url = new URL(text.trim())
    const token = new URLSearchParams(url.hash.slice(1)).get(pageLinkKeys.pair)
    return token ? { url, token } : undefined
  } catch {
    return undefined
  }
}

const follow = (text: string) => {
  const found = tokenOf(text)
  if (!found) return false
  if (found.url.origin === location.origin) location.hash = `${pageLinkKeys.pair}=${encodeURIComponent(found.token)}`
  else location.assign(found.url.href)
  return true
}

export function PasteLink() {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [wrong, setWrong] = useState(false)
  return (
    <div className="flex flex-col gap-3 pt-2">
      <div className="flex items-center justify-between gap-2">Have a link?{!open && <Button onClick={() => setOpen(true)}>Paste it</Button>}</div>
      {open && (
        <form
          className="flex gap-2"
          onSubmit={event => {
            event.preventDefault()
            const followed = follow(text)
            setWrong(!followed)
            if (followed) setText('')
          }}
        >
          <Input
            placeholder="Paste the pairing link"
            aria-label="Pairing link"
            value={text}
            autoFocus
            onChange={e => {
              setWrong(false)
              setText(e.target.value)
            }}
          />
          <Button type="submit" disabled={!text.trim()}>
            Pair
          </Button>
        </form>
      )}
      {wrong && (
        <p role="alert" className="text-danger-400">
          That isn’t a pairing link. It ends in #pair=…
        </p>
      )}
    </div>
  )
}
