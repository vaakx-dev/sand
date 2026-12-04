import { lazy } from '@sand/util'
import type { z } from 'zod'

type Zod = typeof z

const withoutEval = (zod: Zod) => {
  zod.config({ jitless: true })
  return zod
}

const zod = lazy(() => import('zod').then(module => module.z))

const pageZod = lazy(() => zod().then(withoutEval))

const schema = <S>(build: (zod: Zod) => S) => {
  let built: { value: S } | undefined
  return (zod: Zod) => (built ??= { value: build(zod) }).value
}

export { pageZod, schema, type Zod, zod }
