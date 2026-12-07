import { listen } from '@vaakx-dev/vrui'
import { openLink } from '../protocol'
import { post } from './post'

type LinkAction = { kind: 'external'; url: string } | { kind: 'block' } | { kind: 'ignore' }

const EXPLICIT_WEB = /^https?:\/\//i
const EXPLICIT_SCHEME = /^[a-z][a-z0-9+.-]*:/i

function linkIn(event: MouseEvent) {
  return event.composedPath().find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement && node.hasAttribute('href'))
}

function linkAction(raw: string): LinkAction {
  const trimmed = raw.trim()
  if (trimmed.startsWith('#')) return { kind: 'ignore' }
  if (EXPLICIT_WEB.test(trimmed)) {
    const parsed = URL.parse(trimmed)
    return parsed ? { kind: 'external', url: parsed.href } : { kind: 'block' }
  }
  if (EXPLICIT_SCHEME.test(trimmed)) return { kind: 'ignore' }
  return { kind: 'block' }
}

function forwardLinks() {
  let asked = 0
  return listen(document, 'click', (event: MouseEvent) => {
    if (event.defaultPrevented || !event.isTrusted) return
    const link = linkIn(event)
    if (!link) return
    const action = linkAction(link.getAttribute('href') ?? '')
    if (action.kind === 'ignore') return
    event.preventDefault()
    if (action.kind === 'external') post(openLink, { url: action.url }, ++asked)
  })
}

export { forwardLinks }
