interface Ask {
  id: number
  pcm: Float32Array
  vocabulary: string[]
  prompt?: string
}

type Reply =
  | { kind: 'loaded'; device: string; loadMs: number }
  | { kind: 'failed'; error: string }
  | { kind: 'text'; id: number; text: string }
  | { kind: 'error'; id: number; error: string }

export type { Ask, Reply }
