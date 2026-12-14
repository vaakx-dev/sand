import { bridgeCollectScope } from './bridge'

export type Disposer = () => void

export type ScopedValue<T> = {
  value: T
  scope: Disposer[]
}

const scopeStack: Disposer[][] = []

export function enterScope(): void {
  scopeStack.push([])
}

export function exitScope(): Disposer[] {
  const scope = scopeStack.pop()
  if (!scope) throw new Error('reactive: exitScope called without matching enterScope')
  return scope
}

export function registerInScope(dispose: Disposer): void {
  if (scopeStack.length) scopeStack[scopeStack.length - 1]!.push(dispose)
}

export function hasScope(): boolean {
  return scopeStack.length > 0
}

export function disposeAll(disposers: Iterable<Disposer>): void {
  const errors: unknown[] = []
  for (const dispose of disposers) {
    try {
      dispose()
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length === 1) throw errors[0]
  if (errors.length > 1) throw new AggregateError(errors, 'reactive: multiple disposers failed')
}

export function collectScope<T>(fn: () => T): ScopedValue<T> {
  enterScope()
  try {
    const bridged = bridgeCollectScope(fn)
    const scope = exitScope()
    scope.push(bridged.dispose)
    return { value: bridged.value, scope }
  } catch (error) {
    const errors = [error]
    try {
      disposeAll(exitScope())
    } catch (disposeError) {
      errors.push(disposeError)
    }
    if (errors.length === 1) throw error
    throw new AggregateError(errors, 'reactive: scope creation and cleanup failed')
  }
}

export function once(dispose: Disposer): Disposer {
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    dispose()
  }
}

export function scoped(dispose: Disposer): Disposer {
  if (hasScope()) registerInScope(dispose)
  return dispose
}
