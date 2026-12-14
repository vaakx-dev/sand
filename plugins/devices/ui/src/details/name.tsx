import { Input } from '@sand/ui'
import { errorMessage, oneLine } from '@sand/util'
import { useState } from 'react'
import type { Ui } from '../ui'

export function NameField({ ui, pc }: { ui: Ui; pc: string }) {
  const current = () => ui.data.nameOf(pc)
  const [value, setValue] = useState(current)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const commit = async () => {
    const name = oneLine(value).trim()
    if (!name) return setValue(current())
    if (name === current() || busy) return
    setBusy(true)
    setError('')
    try {
      await ui.data.devices.rename(pc, name)
      await ui.data.devices.refresh()
    } catch (error) {
      setError(`Couldn’t rename it: ${errorMessage(error)}`)
    } finally {
      setBusy(false)
    }
  }
  return (
    <label>
      Name
      <Input
        value={value}
        disabled={busy}
        onChange={event => setValue(event.target.value)}
        onBlur={commit}
        onKeyDown={event => {
          if (event.key !== 'Escape' && event.key !== 'Enter') return
          event.stopPropagation()
          event.preventDefault()
          if (event.key === 'Escape') setValue(current())
          else void commit()
        }}
      />
      {error && (
        <span role="alert" className="text-danger-400">
          {error}
        </span>
      )}
    </label>
  )
}
