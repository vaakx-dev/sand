export const defaultModel = 'parakeet'

export const modelIds = ['nano', 'cohere', 'parakeet'] as const

export type ModelId = (typeof modelIds)[number]

export const models = {
  nano: {
    name: 'Cohere Transcribe 2 Nano',
    detail: 'Fastest',
    file: 'cohere-transcribe-2.0-nano-Q8_0.gguf',
    revision: 'e964315c3683c5c767418452ccce0819f455ac11',
    bytes: 527_797_280,
    sha256: '2afb16bce03e75f2c25aefc3dbc0eaba8734a98a6ddb3bba50147d6b6fcbcd89',
  },
  cohere: {
    name: 'Cohere Transcribe 2',
    detail: 'Best accuracy',
    file: 'cohere-transcribe-2.0-Q8_0.gguf',
    revision: 'c5ee570b152bafdede71a08da15a10526d889209',
    bytes: 2_352_361_856,
    sha256: '5541edf296d1c2eac72aa299d653ad750dc1161c8986e1a3df560c3f1507d9ca',
  },
  parakeet: {
    name: 'Parakeet TDT 0.6B v2',
    detail: 'English',
    file: 'parakeet-tdt-0.6b-v2-Q8_0.gguf',
    revision: '58239cf6d0ecb0af921e7936c1e5e0a8dba91dbb',
    bytes: 729_574_912,
    sha256: 'f0d0e99cebb6d3b83f1f7069b82b5d3c2e39a54545b0da039cb4bafd9c4e5caa',
  },
}
