interface Controls {
  ready(): boolean
  press(): void
  finish(): void
  discard(): void
}

function gesture({ ready, press, finish, discard }: Controls) {
  let held: { id: number; since: number } | undefined
  let consumed = false
  return {
    onPointerDown(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0) return
      consumed = ready()
      if (!consumed) return
      held = { id: event.pointerId, since: event.timeStamp }
      if (event.currentTarget instanceof HTMLElement) event.currentTarget.setPointerCapture(event.pointerId)
      press()
    },
    onPointerUp(event: PointerEvent) {
      if (held?.id !== event.pointerId) return
      if (event.timeStamp - held.since >= 300) finish()
      held = undefined
    },
    onPointerCancel(event: PointerEvent) {
      if (held?.id !== event.pointerId) return
      held = undefined
      discard()
    },
    onContextMenu(event: MouseEvent) {
      if (held) event.preventDefault()
    },
    onClick(event: MouseEvent) {
      if (!consumed || !event.detail) press()
      consumed = false
    },
  }
}

export { gesture }
