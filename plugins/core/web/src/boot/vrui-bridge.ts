import { registerReactiveBridge } from '@sand/reactive'
import { collectScope, disposeAll, effect, sig, type Sig } from '@vaakx-dev/vrui'

export function installVruiBridge(): () => void {
  const mirrors = new WeakMap<object, Sig<number>>()

  const mirrorOf = (signal: object) => {
    let found = mirrors.get(signal)
    if (!found) {
      found = sig(0)
      mirrors.set(signal, found)
    }
    return found
  }

  return registerReactiveBridge({
    track(signal) {
      mirrorOf(signal).get()
    },
    notify(signal) {
      mirrors.get(signal)?.update(value => value + 1)
    },
    dispose(signal) {
      mirrors.get(signal)?.dispose()
      mirrors.delete(signal)
    },
    collectScope(fn) {
      const { value, scope } = collectScope(fn)
      return { value, dispose: () => disposeAll(scope) }
    },
    observe(fn, onInvalidate) {
      let initialized = false
      let value!: ReturnType<typeof fn>
      const { value: stop } = collectScope(() =>
        effect(() => {
          if (!initialized) {
            initialized = true
            value = fn()
            return
          }
          onInvalidate()
        }),
      )
      return { value, dispose: stop }
    },
  })
}
