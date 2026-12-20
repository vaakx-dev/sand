import { isRecord } from '@sand/util'
import { type Dispose, service } from 'drydock'

type AppMessage =
  | { kind: 'voice-start' | 'voice-stop' | 'voice-cancel'; id: string }
  | { kind: 'voice-active'; active: boolean }
  | { kind: 'routes'; routes: string[] }
  | { kind: 'allow-notices' }
  | { kind: 'listen'; token: string }
  | { kind: 'unlisten' }
  | { kind: 'install'; url: string; sha256?: string }
  | { kind: 'save'; name: string; data: string }
  | { kind: 'take-share' }

interface AppFile {
  url: string
  name: string
  type: string
}

type AppReply =
  | { kind: 'voice-ready' | 'voice-stopped'; id: string }
  | { kind: 'voice-frame'; id: string; pcm: string }
  | { kind: 'voice-error'; id: string; reason: string }
  | { kind: 'notices-allowed' }
  | { kind: 'notices-refused'; reason: string }
  | { kind: 'network' }
  | { kind: 'install-progress'; fraction: number }
  | { kind: 'install-failed'; reason: string }
  | { kind: 'install-opened' }
  | { kind: 'share-waiting' }
  | { kind: 'share'; text: string; files: AppFile[] }

interface AppStart {
  routes: string[]
  versionCode?: number
  voice?: boolean
}

interface AndroidApp extends AppStart {
  send(message: AppMessage): void
  on(listener: (reply: AppReply) => void): Dispose
  onBack(close: () => boolean): Dispose
}

const appProtocol = 2

const webUrl = (value: unknown): value is string => typeof value === 'string' && /^https?:$/.test(URL.parse(value)?.protocol ?? '')

const appVersion = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined)

const appStartOf = (value: unknown): AppStart | undefined => {
  if (!isRecord(value) || !Array.isArray(value.routes)) return undefined
  const routes = value.routes.filter(webUrl)
  const versionCode = appVersion(value.versionCode)
  if (!routes.length || routes.length !== value.routes.length) return undefined
  if (value.versionCode !== undefined && versionCode === undefined) return undefined
  return { routes, versionCode, ...(value.voice === true && { voice: true }) }
}

const filled = (value: unknown): value is string => typeof value === 'string' && value.length > 0

const isAppFile = (value: unknown): value is AppFile =>
  isRecord(value) && typeof value.url === 'string' && value.url.startsWith('/') && filled(value.name) && filled(value.type)

const isFraction = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 1

const appReplyOf = (value: unknown): AppReply | undefined => {
  if (!isRecord(value)) return undefined
  switch (value.kind) {
    case 'voice-ready':
    case 'voice-stopped':
      return filled(value.id) ? { kind: value.kind, id: value.id } : undefined
    case 'voice-frame':
      return filled(value.id) && filled(value.pcm) ? { kind: value.kind, id: value.id, pcm: value.pcm } : undefined
    case 'voice-error':
      return filled(value.id) && filled(value.reason) ? { kind: value.kind, id: value.id, reason: value.reason } : undefined
    case 'notices-allowed':
    case 'network':
    case 'install-opened':
    case 'share-waiting':
      return { kind: value.kind }
    case 'notices-refused':
    case 'install-failed':
      return typeof value.reason === 'string' ? { kind: value.kind, reason: value.reason } : undefined
    case 'install-progress':
      return isFraction(value.fraction) ? { kind: value.kind, fraction: value.fraction } : undefined
    case 'share':
      return typeof value.text === 'string' && Array.isArray(value.files) && value.files.every(isAppFile) ? { kind: value.kind, text: value.text, files: value.files } : undefined
    default:
      return undefined
  }
}

const androidApp = service<AndroidApp>('androidApp')

const dataUrlOf = async (blob: Blob) => `data:${blob.type || 'application/octet-stream'};base64,${(await blob.bytes()).toBase64()}`

const saveInApp = async (app: AndroidApp, name: string, blob: Blob) => app.send({ kind: 'save', name, data: await dataUrlOf(blob) })

const saveInBrowser = (name: string, blob: Blob) => {
  const href = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = href
  link.download = name
  link.click()
  URL.revokeObjectURL(href)
}

const saveFile = async (app: AndroidApp | undefined, name: string, blob: Blob) => (app ? saveInApp(app, name, blob) : saveInBrowser(name, blob))

export { androidApp, type AndroidApp, type AppFile, type AppMessage, appProtocol, type AppReply, appReplyOf, appStartOf, saveFile }
