import { lazy } from '@sand/util'
import type { members } from './zod-members'

type Zod = typeof members

const withoutEval = (zod: Zod) => {
  zod.config({ jitless: true })
  return zod
}

const zod = lazy(() => import('./zod-members').then(module => module.members))

const pageZod = lazy(() => zod().then(withoutEval))

const schema = <S>(build: (zod: Zod) => S) => {
  let built: { value: S } | undefined
  return (zod: Zod) => (built ??= { value: build(zod) }).value
}

export { pageZod, schema, type Zod, zod }
