import { onIdle, onTimeout } from './browser'

const firstScreenMs = 3000

export const whenSettled = (run: () => void, since = 0) => {
  let stop = onTimeout(() => (stop = onIdle(run)), Math.max(0, since + firstScreenMs - performance.now()))
  return () => stop()
}
