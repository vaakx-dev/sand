import type { ReactNode } from 'react'
import type { Session } from '@sand/chats/contract'
import { helloField, request, type, wireEvent } from '@sand/host-hub/contract'
import { event, service } from 'drydock'

export const newJobId = () => `job_${Bun.randomUUIDv7().slice(-8)}`

export type JobStatus = 'running' | 'done' | 'failed' | 'cancelled'

export interface Job {
  id: string
  label: string
  command: string
  cwd: string
  parent: string
  origin?: string
  status: JobStatus
  started: number
  ended?: number
  note?: string
  cancel(): void
}

export type JobWork = (signal: AbortSignal, job: Job) => Promise<string>

export interface JobSpec {
  id?: string
  started?: number
  parent: Session
  label: string
  command: string
  cwd: string
  origin?: string
  work: JobWork
  stopped?: Promise<unknown>
  outlives(): boolean
  read(cursor?: number): string | Promise<string>
  output(length: number): string
}

export interface BackgroundJobs {
  start(spec: JobSpec): Job
  list(parent?: string): Job[]
  stopAll(parent: string, reason?: string): boolean
  failAll(parent: string, reason: string): boolean
}

export type WireJob = Omit<Job, 'cancel'>

export interface JobNote {
  id: string
  label: string
  text: string
}

export const backgroundJobs = service<BackgroundJobs>('backgroundJobs')

export const jobStart = event<(job: Job) => void>('job.start')
export const jobEnd = event<(job: Job, output: string) => void>('job.end')
export const jobNote = event<(note: JobNote) => void>('job.note')
export const jobOutput = event<(id: string, text: string) => void>('job.output')

export const jobStartWire = wireEvent<WireJob>('job.start')
export const jobEndWire = wireEvent<[job: WireJob, output: string]>('job.end')
export const jobNoteWire = wireEvent<JobNote>('job.note')

export const helloJobs = helloField<WireJob[]>('jobs')

export const jobTail = request('job.tail', { input: z => z.object({ job: z.string(), parent: z.string() }), output: type<string>() })

export const jobCancel = request('job.cancel', { input: z => z.object({ job: z.string() }), output: type<boolean>() })

export interface Jobs {
  list(parent?: string): WireJob[]
  detail(job: WireJob): ReactNode
  cancel(id: string): Promise<void>
}

export const jobs = service<Jobs>('jobs')
export const jobsChange = event<() => void>('jobs.change')
