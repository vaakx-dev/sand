import type { TopLevelAgentRole } from '@sand/agents/contract'
import { pushTargetSchema, type Wire } from '@sand/devices-contract'
import { decodeBase64url } from '@sand/devices-identity'
import { pageZod } from '@sand/host-hub/contract'
import { isRecord } from '@sand/util'
import { listen } from '@vaakx-dev/vrui'
import { type Notice, notifySubscribe, notifyUnsubscribe, type TopLevelAgentRef } from '../contract'
import type { PushChannel, Support } from './channel'

const icon = '/icons/192x192.png'

export const support = (): Support => {
  if (!window.isSecureContext) return 'insecure'
  if ('PushManager' in window && 'serviceWorker' in navigator && 'Notification' in window) return 'ready'
  return /iPhone|iPad/.test(navigator.userAgent) ? 'install' : 'missing'
}

export const permission = () => (support() === 'ready' ? Notification.permission : 'default')

const target = async (key: string) => {
  if ((await Notification.requestPermission()) !== 'granted') return undefined
  const { pushManager } = await navigator.serviceWorker.ready
  await (await pushManager.getSubscription())?.unsubscribe()
  const subscription = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: new Uint8Array(decodeBase64url(key)) })
  return pushTargetSchema(await pageZod()).parse(subscription.toJSON())
}

const forget = async () => {
  const { pushManager } = await navigator.serviceWorker.ready
  await (await pushManager.getSubscription())?.unsubscribe()
}

export const webPush = (wire: Wire): PushChannel => ({
  support,
  blocked: () => permission() === 'denied',
  async subscribe(key) {
    const found = await target(key)
    if (found) await wire.call(notifySubscribe, found)
  },
  async unsubscribe() {
    await forget()
    await wire.call(notifyUnsubscribe, {})
  },
})

export const showNotice = async (notice: Notice) => {
  const registration = await navigator.serviceWorker.ready
  await registration.showNotification(notice.title, { body: notice.body, tag: notice.tag, icon, data: notice })
}

function parseTopLevelRole(value: unknown): TopLevelAgentRole | undefined {
  if (value === 'bot' || value === 'project' || value === 'thread') return value
  return undefined
}

const targetOf = (data: unknown): TopLevelAgentRef | undefined => {
  if (!isRecord(data) || !isRecord(data.notice)) return undefined
  const { agentId, role } = data.notice
  if (typeof agentId !== 'string' || !agentId) return undefined
  const parsedRole = parseTopLevelRole(role)
  return parsedRole ? { agentId, role: parsedRole } : undefined
}

export const onNoticeOpen = (open: (target: TopLevelAgentRef) => void) =>
  listen<MessageEvent>(navigator.serviceWorker, 'message', event => {
    const target = targetOf(event.data)
    if (target) open(target)
  })
