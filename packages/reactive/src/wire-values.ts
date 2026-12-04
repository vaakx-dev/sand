import { wireHello, type Wire } from '@sand/devices-contract'
import type { WireEvent } from '@sand/host-hub/contract'
import { sig, type Sig } from '@vaakx-dev/vrui'
import type { Context } from 'drydock'

export interface WireValuesSpec<I, T, P> {
  key(input: I): string
  read(input: I): Promise<T | undefined>
  change: WireEvent<P>
  changed(payload: P): [key: string, value: T]
}

export const wireValues = <I, T, P>(ctx: Context, wire: Wire, spec: WireValuesSpec<I, T, P>) => {
  const asked = new Map<string, I>()
  const values = new Map<string, Sig<T | undefined>>()

  const slotOf = (key: string) => {
    let slot = values.get(key)
    if (!slot) {
      slot = sig<T | undefined>(undefined)
      values.set(key, slot)
    }
    return slot
  }

  const keep = (key: string, value: T | undefined) => {
    if (value !== undefined && asked.has(key)) slotOf(key).set(value)
  }

  const load = (input: I) =>
    void spec.read(input).then(
      value => keep(spec.key(input), value),
      error => ctx.report(error),
    )

  ctx.on(wireHello, () => asked.forEach(load))
  ctx.effect(() => wire.on(spec.change, payload => keep(...spec.changed(payload))))
  ctx.effect(() => () => {
    for (const slot of values.values()) slot.dispose()
    values.clear()
  })

  return (input: I) => {
    const key = spec.key(input)
    if (!asked.has(key)) {
      asked.set(key, input)
      if (wire.ready()) load(input)
    }
    return slotOf(key).get()
  }
}
