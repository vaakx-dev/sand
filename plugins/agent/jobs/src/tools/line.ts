import type { Job } from '../contract'

const group = 'jobs'

function jobLine(job: Job) {
  return [job.id, job.status, job.label, ...(job.note ? [`note: ${job.note}`] : [])].join(' · ')
}

export { group, jobLine }
