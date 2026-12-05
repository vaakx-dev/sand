import { jobCreate, jobDelete, jobPatch, jobReport, jobUpdate, newJob, runReport } from '@sand/bots/contract'
import type { McpGroup, McpTool, McpTools } from '@sand/mcp-server/contract'
import { joinDisposers } from '@sand/util'
import { z } from 'zod'
import { jobHead, reportText } from './text'

const group: McpGroup = { name: 'jobs', label: 'Jobs', summary: "set up, change, pause and remove a bot's jobs, and report a job's runs" }

const always: McpTool['always'] = ['bot']

const job = z.string().describe('The job id, from bot_list')

const createInput = newJob(z)
const updateInput = jobPatch(z).extend({ job })
const deleteInput = z.object({ job })
const reportInput = runReport(z)

export const jobTools: McpTool[] = [
  {
    name: 'job_create',
    description: "Give a bot a job: standing work with a goal and a done-right line, shown as a card on its screen. Set when it runs with routine_create or watch_create. A bot leaves out bot to give itself one.",
    input: createInput,
    access: 'operate',
    group: group.name,
    always,
    run: async (input, { call }) => {
      const job = await call(jobCreate, input)
      return `Made job ${jobHead(job)} for bot ${job.bot}.`
    },
  } satisfies McpTool<typeof createInput>,
  {
    name: 'job_update',
    description: "Change a job's title, goal or done-right line, or pause it so its schedules and watches don't run it. Only when the user asks.",
    input: updateInput,
    access: 'operate',
    group: group.name,
    always,
    run: async ({ job, ...patch }, { call }) => `Updated job ${jobHead(await call(jobUpdate, { job, patch }))}.`,
  } satisfies McpTool<typeof updateInput>,
  {
    name: 'job_delete',
    description: 'Delete a job with the schedules and watches that run it. Its past runs stay in the chat. Only when the user asks.',
    input: deleteInput,
    access: 'operate',
    group: group.name,
    always,
    run: async ({ job }, { call }) => ((await call(jobDelete, { job })) ? `Deleted job ${job}.` : `No job ${job}.`),
  } satisfies McpTool<typeof deleteInput>,
  {
    name: 'job_report',
    description:
      "Record one run of a job: call it once at the end of every run. It shows on the job's card and in the morning summary. When the user answers a needs question, finish the work and report again.",
    input: reportInput,
    access: 'operate',
    group: group.name,
    always,
    run: async (input, { call }) => reportText(await call(jobReport, input), input),
  } satisfies McpTool<typeof reportInput>,
]

export const offerJobTools = (found: McpTools) => joinDisposers(found.group(group), ...jobTools.map(tool => found.register(tool)))
