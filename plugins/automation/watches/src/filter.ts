import { type Change, type Filter, patternProblem } from './contract'

const FLAGS = 'im'

const patternOf = (source: string | undefined) => (source ? new RegExp(source, FLAGS) : undefined)

const textOf = ({ summary, detail }: Change) => (detail ? `${summary}\n${detail}` : summary)

export const checkFilter = ({ include, exclude }: Filter = {}) => {
  const problem = [include, exclude].map(source => source && patternProblem(source)).find(Boolean)
  if (problem) throw new Error(problem)
}

export const matcherOf = ({ include, exclude }: Filter = {}) => {
  const wanted = patternOf(include)
  const unwanted = patternOf(exclude)
  return (change: Change) => {
    const text = textOf(change)
    return (wanted?.test(text) ?? true) && !unwanted?.test(text)
  }
}
