import { Button, Input } from '@sand/ui'
import { useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { useTask } from '../task'

export const Field = ({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) => (
  <label className="flex flex-col gap-1">
    {label}
    <Input {...props} />
  </label>
)

interface FormParts {
  save: string
  ready(values: Record<string, string>): boolean
  submit(values: Record<string, string>): Promise<unknown>
  done?: () => void
  cancel?: () => void
  children: ReactNode
}
export function EditForm({ save, ready, submit, done, cancel, children }: FormParts) {
  const { busy, failure, run } = useTask()
  const [valid, setValid] = useState(false)
  const values = (form: HTMLFormElement) => Object.fromEntries(Array.from(new FormData(form), ([key, value]) => [key, String(value)])) as Record<string, string>
  return (
    <form
      className="flex max-w-md flex-col gap-3 px-3 pb-2"
      ref={node => {
        if (node) setValid(ready(values(node)))
      }}
      onChange={event => setValid(ready(values(event.currentTarget)))}
      onSubmit={async event => {
        event.preventDefault()
        const data = values(event.currentTarget)
        if (ready(data) && (await run(() => submit(data)))) done?.()
      }}
    >
      {children}
      {failure && (
        <p role="alert" className="text-danger-400">
          {failure}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" type="submit" variant="primary" disabled={busy || !valid}>
          {save}
        </Button>
        {cancel && (
          <Button size="sm" type="button" onClick={cancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  )
}
