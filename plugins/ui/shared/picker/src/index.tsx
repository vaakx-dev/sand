import { media, owned } from '@sand/reactive'
import { Button, EmptyState, Input, ListRow, useSandTheme } from '@sand/ui'
import { shell, type Shell } from '@sand/ui-shell/contract'
import { matching } from '@sand/util'
import { definePlugin } from 'drydock'
import { useEffect, useMemo, useRef, useState } from 'react'
import { picker, type Picked, type Picker, type PickItem } from './contract'

function InputSheetBody({
  title,
  initialValue,
  onCancel,
  onSubmit,
}: {
  title: string
  initialValue: string
  onCancel: () => void
  onSubmit: (value: string) => void
}) {
  const { tokens } = useSandTheme()
  const [value, setValue] = useState(initialValue)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  return (
    <form
      style={{ display: 'flex', minHeight: 0, flexDirection: 'column' }}
      onSubmit={event => {
        event.preventDefault()
        onSubmit(value)
      }}
    >
      <div style={{ padding: '0 16px 16px 16px' }}>
        <Input
          ref={inputRef}
          aria-label={title}
          value={value}
          onChange={event => setValue(event.target.value)}
        />
      </div>
      <div
        style={{
          display: 'flex',
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: 8,
          borderTop: `1px solid ${tokens.borderColor}`,
          padding: '12px 16px',
        }}
      >
        <Button type="button" variant="default" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary">
          Save
        </Button>
      </div>
    </form>
  )
}

function ChooseSheetBody<T>({
  items,
  autoFocus,
  onPick,
  onCancel,
}: {
  items: PickItem<T>[]
  autoFocus: boolean
  onPick: (picked: Picked<T>) => void
  onCancel: () => void
}) {
  const { tokens } = useSandTheme()
  const [filter, setFilter] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const texts = useMemo(() => items.map(item => [item.label, item.detail].filter(Boolean).join(' ')), [items])
  const shown = useMemo(() => matching(texts, filter), [texts, filter])

  useEffect(() => {
    setActive(0)
  }, [filter])

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus()
  }, [autoFocus])

  const take = (position: number) => {
    const item = items[shown[position] ?? -1]
    if (item) onPick({ value: item.value })
  }

  return (
    <div
      style={{ display: 'flex', minHeight: 0, flex: 1, flexDirection: 'column' }}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          event.preventDefault()
          onCancel()
        } else if (event.key === 'ArrowDown') {
          event.preventDefault()
          setActive(prev => (shown.length ? (prev + 1) % shown.length : 0))
        } else if (event.key === 'ArrowUp') {
          event.preventDefault()
          setActive(prev => (shown.length ? (prev - 1 + shown.length) % shown.length : 0))
        } else if (event.key === 'Enter') {
          event.preventDefault()
          take(active)
        }
      }}
    >
      <div style={{ padding: '0 12px 8px 12px' }}>
        <Input
          ref={inputRef}
          placeholder="Search…"
          value={filter}
          onChange={event => setFilter(event.target.value)}
        />
      </div>
      <div role="listbox" style={{ minHeight: 0, flex: 1, overflowY: 'auto', padding: '0 8px 8px 8px' }}>
        {shown.map((itemIndex, position) => {
          const item = items[itemIndex]!
          const isSelected = position === active
          return (
            <div
              key={itemIndex}
              role="option"
              aria-selected={isSelected}
              onMouseEnter={() => setActive(position)}
            >
              <ListRow
                active={isSelected}
                title={item.label}
                subtitle={item.detail}
                style={item.tone === 'error' ? { color: tokens.danger } : undefined}
                onClick={() => take(position)}
              />
            </div>
          )
        })}
        {shown.length === 0 ? (
          <div style={{ padding: '0 8px' }}>
            <EmptyState title="Nothing matches." />
          </div>
        ) : null}
      </div>
    </div>
  )
}

const ask = (frame: Shell, cancels: Set<() => void>, title: string, value = '') =>
  new Promise<string | undefined>(resolve => {
    let settled = false
    const finish = (answer?: string) => {
      if (settled) return
      settled = true
      cancels.delete(cancel)
      handle.close()
      resolve(answer)
    }
    const cancel = () => finish()
    cancels.add(cancel)
    const handle = frame.sheet({
      label: title,
      title,
      look: 'bare',
      size: 'md',
      onClose: cancel,
      onKeyDown: event => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          cancel()
        }
      },
      body: () => <InputSheetBody title={title} initialValue={value} onCancel={cancel} onSubmit={next => finish(next)} />,
    })
  })

const choose = <T,>(frame: Shell, cancels: Set<() => void>, fine: () => boolean, title: string, items: PickItem<T>[]) =>
  new Promise<Picked<T> | undefined>(resolve => {
    let settled = false
    const finish = (picked?: Picked<T>) => {
      if (settled) return
      settled = true
      cancels.delete(cancel)
      handle.close()
      resolve(picked)
    }
    const cancel = () => finish()
    cancels.add(cancel)
    const handle = frame.sheet({
      label: title,
      title,
      look: 'bare',
      size: 'lg',
      onClose: cancel,
      body: () => <ChooseSheetBody items={items} autoFocus={fine()} onPick={finish} onCancel={cancel} />,
    })
  })

export default definePlugin({
  name: 'picker',
  description: 'Pick and input sheets for page prompts, with fuzzy search',
  apply(ctx) {
    let queue: Promise<unknown> = Promise.resolve()
    const cancels = new Set<() => void>()
    const fine = owned(ctx, () => media('(pointer: fine)'))
    let closed = false

    const turn = <T,>(open: (frame: Shell) => Promise<T | undefined>) => {
      const next = queue.then(() => {
        const frame = ctx.get(shell)
        return closed || !frame ? undefined : open(frame)
      })
      queue = next.catch(() => {})
      return next
    }

    const host: Picker = {
      choose: (title, items) => turn(frame => choose(frame, cancels, () => fine.get(), title, items)),
      input: (title, value) => turn(frame => ask(frame, cancels, title, value)),
    }

    ctx.effect(() => () => {
      closed = true
      for (const cancel of [...cancels]) cancel()
    })
    ctx.provide(picker, host)
  },
})
