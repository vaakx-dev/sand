import { errorMessage } from '@sand/util'
import { useState } from 'react'

export function useTask() {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const run = async (work: () => Promise<unknown>) => {
    if (busy) return false
    setBusy(true)
    setFailure('')
    try {
      await work()
      return true
    } catch (error) {
      setFailure(errorMessage(error))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, failure, run }
}
