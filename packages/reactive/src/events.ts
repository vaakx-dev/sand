export type KeyMap = Record<string, (event: KeyboardEvent) => void>

export function prevent<E extends Event = Event>(fn?: (event: E) => void): (event: E) => void {
  return event => {
    event.preventDefault()
    fn?.(event)
  }
}

export function preventThen<E extends Event = Event>(fn: (event: E) => void): (event: E) => void {
  return event => {
    event.preventDefault()
    event.stopPropagation()
    fn(event)
  }
}

function matchKey(pattern: string, event: KeyboardEvent): boolean {
  const parts = pattern.split('+').map(part => part.trim())
  const target = parts.pop()
  if (!target) return false
  const needMod = parts.includes('Mod')
  const needCtrl = parts.includes('Ctrl') || parts.includes('Control')
  const needMeta = parts.includes('Meta') || parts.includes('Cmd')
  const needAlt = parts.includes('Alt')
  const needShift = parts.includes('Shift')
  const hasMod = event.metaKey || event.ctrlKey
  if (needMod && !hasMod) return false
  if (!needMod && needCtrl !== event.ctrlKey) return false
  if (!needMod && needMeta !== event.metaKey) return false
  if (needAlt !== event.altKey) return false
  if (needShift !== event.shiftKey) return false
  return event.key.toLowerCase() === target.toLowerCase()
}

export function keys(map: KeyMap): (event: KeyboardEvent) => void {
  const entries = Object.entries(map)
  return event => {
    for (const [pattern, handler] of entries) {
      if (matchKey(pattern, event)) {
        handler(event)
        return
      }
    }
  }
}
