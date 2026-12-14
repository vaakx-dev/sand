import { agoText } from '../format'
import type { Notice } from '../model'

export const noticeText = ({ pc, failure, at }: Notice) => {
  if (failure) return `${pc.name} didn't answer`
  return at ? `${pc.name} is offline · usage from ${agoText(at)}` : `${pc.name} is offline · no usage yet`
}
