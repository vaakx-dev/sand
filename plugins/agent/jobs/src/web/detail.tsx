import { errorMessage } from '@sand/util'
import { useEffect, useRef, useState } from 'react'
import type { WireJob } from '../contract'

function JobDetail({ job, read }: { job: WireJob; read(): Promise<string> }) {
  const [output, setOutput] = useState('')
  const [error, setError] = useState('')
  const tail = useRef<HTMLPreElement>(null)
  const follow = useRef(true)
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      try {
        const text = await read()
        if (stopped) return
        setOutput(text)
        setError('')
      } catch (error) {
        if (stopped) return
        setError(errorMessage(error))
      }
      timer = setTimeout(refresh, 1000)
    }
    void refresh()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [read])
  useEffect(() => {
    if (tail.current && follow.current) tail.current.scrollTop = tail.current.scrollHeight
  }, [output])
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg bg-neutral-800 p-3 text-xs whitespace-pre-wrap wrap-anywhere">
      <code>{'$ '}{job.command}</code>
      <pre ref={tail} className="max-h-60 overflow-auto whitespace-pre-wrap wrap-anywhere text-neutral-300" onScroll={({ currentTarget: node }) => {
        follow.current = node.scrollTop + node.clientHeight >= node.scrollHeight - 8
      }}>{output || (error ? null : 'Waiting for output…')}</pre>
      {error && <span className="text-danger-400">{error}</span>}
    </div>
  )
}

export const jobDetail = (job: WireJob, read: () => Promise<string>) => <JobDetail job={job} read={read} />
