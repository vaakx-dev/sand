import type { Message, ModelContent, StopReason, ToolResultBlock } from '@sand/chats/contract'
import type { HandoffBlock, ProviderCapabilities, ToolSpec } from './llm'
import type { Effort, LimitWindow, ModelPrice } from './models'
import type { ContextReport, Usage } from './usage'

export interface PlanTokens {
  access: string
  refresh: string
  expires: number
  email?: string
  plan?: string
  accountId?: string
}

export type SignInFlow<T> =
  | { kind: 'paste'; url: string; finish(code: string): Promise<T>; wait?(): Promise<T> }
  | { kind: 'device'; url: string; code: string; expires: number; wait(): Promise<T> }
  | { kind: 'browser'; url: string; wait(): Promise<T> }

export type PlanSignIn = SignInFlow<PlanTokens>

export type Payload = Record<string, unknown>

export interface PlanCall {
  url: string
  payload: Payload
  headers(fast: boolean): Record<string, string>
  original?(name: string): string
}

export interface PlanModel {
  name: string
  label: string
  context?: number
  maxOutput?: number
  efforts?: Effort[]
  defaultEffort?: Effort
  fast?: boolean
  images?: boolean
  price?: ModelPrice
}

export interface PlanLimits {
  windows: LimitWindow[]
  status?: string
}

export type PlanApi = 'anthropic' | 'openai'

interface PlanInfo {
  id: string
  label: string
  name: string
  detail: string
  logo: string
}

export interface Plan extends PlanInfo {
  api: PlanApi
  signIn(signal: AbortSignal): Promise<PlanSignIn>
  refresh(tokens: PlanTokens): Promise<PlanTokens>
  call(tokens: PlanTokens, payload: Payload): PlanCall
  models(tokens: PlanTokens): Promise<PlanModel[]>
  limits?(response: Response): PlanLimits | undefined | Promise<PlanLimits | undefined>
  usage?(tokens: PlanTokens): Promise<PlanLimits>
}

export interface AppStatus {
  installed: boolean
  signedIn: boolean
  email?: string
  plan?: string
  problem?: string
}

export interface AppSetup {
  model: string
  effort?: Effort
  system: string
  tools: ToolSpec[]
  cwd: string
  persist: boolean
}

export interface AppCall {
  id: string
  name: string
  input: Record<string, unknown>
}

export interface AppExitOptions {
  resumable?: boolean
}

export interface AppOutput {
  text(text: string): void
  thinking(text: string): void
  call(call: AppCall): void
  usage(usage: Partial<Usage>, cacheTtlMs?: number): void
  context(report: ContextReport): void
  pause(): void
  finish(stopReason?: StopReason): void
  fail(error: unknown): void
  exit(error: Error, options?: AppExitOptions): void
}

export interface AppAsk {
  question: string
  messages: Message[]
}

export interface AppAside {
  text: string
  usage: Partial<Usage>
}

export interface AppSession {
  id?: string
  pid?: number
  send(content: ModelContent[], effort?: Effort): void
  steer?(content: ModelContent[]): void
  answer(id: string, result: ToolResultBlock): void
  inject?(handoff: HandoffBlock): Promise<boolean>
  aside?(ask: AppAsk, signal?: AbortSignal): Promise<AppAside>
  interrupt(): Promise<void>
  close(): Promise<void>
}

export interface AppTurn {
  session: string
  at: number
  model: string
  usage: Usage
  cwd?: string
}

export type ToolLoading = 'reopen' | 'fixed' | 'search'

export interface AppPlace {
  id: string
  folder: string
}

export interface AppPlan extends PlanInfo {
  app: string
  install: string
  family?: PlanApi
  caps: ProviderCapabilities
  toolLoading: ToolLoading
  idleForMs?: number
  status(): Promise<AppStatus>
  signIn(signal: AbortSignal): Promise<SignInFlow<void>>
  signOut(): Promise<void>
  models(): Promise<PlanModel[]>
  usage?(): Promise<PlanLimits | undefined>
  open(setup: AppSetup, output: AppOutput, resume?: string): Promise<AppSession>
  aside?(setup: AppSetup, ask: AppAsk, signal?: AbortSignal): Promise<AppAside>
  blank?(id: string, values: string[]): Promise<void>
  history?(since: number, signal?: AbortSignal): Promise<AppTurn[]>
  another?(place: AppPlace): AppPlan
  close?(): void
}

export type AnyPlan = Plan | AppPlan

export interface Plans {
  register(plan: AnyPlan): () => void
  limits(id: string, limits: PlanLimits): void
}
