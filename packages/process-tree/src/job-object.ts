import { dlopen, FFIType, ptr } from 'bun:ffi'

type ProcessPriority = 'normal' | 'below-normal'

interface JobOptions {
  killOnClose: boolean
  priority?: ProcessPriority
}

const TERMINATE_AND_ASSIGN = 0x0101
const BASIC_PROCESS_ID_LIST = 3
const EXTENDED_LIMIT_INFORMATION = 9
const CPU_RATE_CONTROL_INFORMATION = 15
const PROCESS_IDS_OFFSET = 8
const PID_BYTES = 8
const LIMIT_PRIORITY_CLASS = 0x0020
const KILL_ON_JOB_CLOSE = 0x2000
const BELOW_NORMAL_PRIORITY_CLASS = 0x4000
const LIMIT_FLAGS_OFFSET = 16
const PRIORITY_CLASS_OFFSET = 56
const EXTENDED_LIMIT_SIZE = 144
const CPU_RATE_CONTROL_ENABLE = 0x0001
const CPU_RATE_CONTROL_HARD_CAP = 0x0004
const CPU_RATE_CONTROL_SIZE = 8
const DEFAULT_POOL_CPU_RATE = 8000
const MIN_CPU_RATE = 100
const MAX_CPU_RATE = 10_000
const PERCENT_TO_RATE = 100

const load = () =>
  dlopen('kernel32.dll', {
    CreateJobObjectW: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.ptr },
    SetInformationJobObject: { args: [FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.bool },
    OpenProcess: { args: [FFIType.u32, FFIType.bool, FFIType.u32], returns: FFIType.ptr },
    AssignProcessToJobObject: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.bool },
    TerminateJobObject: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.bool },
    QueryInformationJobObject: { args: [FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32, FFIType.ptr], returns: FFIType.bool },
    CloseHandle: { args: [FFIType.ptr], returns: FFIType.bool },
  }).symbols

type Kernel32 = ReturnType<typeof load>

type Job = NonNullable<ReturnType<Kernel32['CreateJobObjectW']>>

let kernel32: Kernel32 | undefined
let sharedPool: Job | null | undefined
let configuredRate: number | undefined

const clampCpuRate = (rate: number) => Math.max(MIN_CPU_RATE, Math.min(MAX_CPU_RATE, Math.round(rate)))

const poolRate = () => {
  if (configuredRate !== undefined) return configuredRate
  const percent = Number(process.env.SAND_CPU_CAP)
  return Number.isFinite(percent) && percent > 0 ? clampCpuRate(percent * PERCENT_TO_RATE) : DEFAULT_POOL_CPU_RATE
}

const cpuRateControl = (rate: number) => {
  const info = new Uint8Array(CPU_RATE_CONTROL_SIZE)
  const view = new DataView(info.buffer)
  view.setUint32(0, CPU_RATE_CONTROL_ENABLE | CPU_RATE_CONTROL_HARD_CAP, true)
  view.setUint32(4, clampCpuRate(rate), true)
  return info
}

const poolJob = (api: Kernel32) => {
  if (sharedPool !== undefined) return sharedPool
  const job = api.CreateJobObjectW(null, null)
  if (!job) {
    sharedPool = null
    return null
  }
  const info = cpuRateControl(poolRate())
  if (!api.SetInformationJobObject(job, CPU_RATE_CONTROL_INFORMATION, ptr(info), CPU_RATE_CONTROL_SIZE)) {
    api.CloseHandle(job)
    sharedPool = null
    return null
  }
  sharedPool = job
  return job
}

const assignHandleToPool = (api: Kernel32, process: Job) => {
  const pool = poolJob(api)
  return pool !== null && api.AssignProcessToJobObject(pool, process)
}

const assignToPool = (pid: number) => {
  if (process.platform !== 'win32') return false
  const api = (kernel32 ??= load())
  const handle = api.OpenProcess(TERMINATE_AND_ASSIGN, false, pid)
  if (!handle) return false
  const assigned = assignHandleToPool(api, handle)
  api.CloseHandle(handle)
  return assigned
}

const setPoolCpuRate = (rate: number) => {
  configuredRate = clampCpuRate(rate)
  if (process.platform !== 'win32' || !sharedPool || !kernel32) return false
  const info = cpuRateControl(configuredRate)
  return kernel32.SetInformationJobObject(sharedPool, CPU_RATE_CONTROL_INFORMATION, ptr(info), CPU_RATE_CONTROL_SIZE)
}

const extendedLimits = ({ killOnClose, priority }: JobOptions) => {
  const belowNormal = priority === 'below-normal'
  const flags = (killOnClose ? KILL_ON_JOB_CLOSE : 0) | (belowNormal ? LIMIT_PRIORITY_CLASS : 0)
  if (flags === 0) return undefined
  const limits = new Uint8Array(EXTENDED_LIMIT_SIZE)
  const view = new DataView(limits.buffer)
  view.setUint32(LIMIT_FLAGS_OFFSET, flags, true)
  if (belowNormal) view.setUint32(PRIORITY_CLASS_OFFSET, BELOW_NORMAL_PRIORITY_CLASS, true)
  return limits
}

const processIdsIn = (api: Kernel32, job: Job): number[] => {
  for (let room = 64; ; ) {
    const list = new Uint8Array(PROCESS_IDS_OFFSET + room * PID_BYTES)
    const listed = api.QueryInformationJobObject(job, BASIC_PROCESS_ID_LIST, ptr(list), list.byteLength, null)
    const view = new DataView(list.buffer)
    const assigned = view.getUint32(0, true)
    if (listed) return Array.from({ length: view.getUint32(4, true) }, (_, index) => Number(view.getBigUint64(PROCESS_IDS_OFFSET + index * PID_BYTES, true)))
    if (assigned <= room) return []
    room = assigned
  }
}

const jobObject = (pid: number, options: JobOptions) => {
  const api = (kernel32 ??= load())
  const job = api.CreateJobObjectW(null, null)
  if (!job) return undefined
  const limits = extendedLimits(options)
  const process = api.OpenProcess(TERMINATE_AND_ASSIGN, false, pid)
  if (process) assignHandleToPool(api, process)
  const held =
    process !== null &&
    (!limits || api.SetInformationJobObject(job, EXTENDED_LIMIT_INFORMATION, limits, EXTENDED_LIMIT_SIZE)) &&
    api.AssignProcessToJobObject(job, process)
  if (process) api.CloseHandle(process)
  if (!held) {
    api.CloseHandle(job)
    return undefined
  }
  let open = true
  return {
    kill: () => open && api.TerminateJobObject(job, 1),
    pids: () => (open ? processIdsIn(api, job) : []),
    close() {
      if (open) api.CloseHandle(job)
      open = false
    },
  }
}

type JobObject = NonNullable<ReturnType<typeof jobObject>>

export { assignToPool, jobObject, setPoolCpuRate, type JobObject, type ProcessPriority }
