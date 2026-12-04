export type DiffKind = 'add' | 'del' | 'ctx' | 'gap' | 'empty'

export interface DiffSpan {
  start: number
  end: number
}

export interface DiffLine {
  kind: DiffKind
  text: string
  old?: number
  new?: number
  marks?: DiffSpan[]
}
