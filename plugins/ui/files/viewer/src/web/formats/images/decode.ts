import { bytes } from '@sand/util'
import { decoderUrl, type OpenFile } from '../../../contract'
import type { Decoded, Reply } from './decoder/answer'
import { MAX_FILE_BYTES } from './decoder/picture'

const replyOf = (worker: Worker, buffer: ArrayBuffer) =>
  new Promise<Reply>((resolve, reject) => {
    const onMessage = (event: MessageEvent<Reply>) => {
      cleanup()
      resolve(event.data)
    }
    const onError = () => {
      cleanup()
      reject(new Error("the image decoder didn't load"))
    }
    const cleanup = () => {
      worker.removeEventListener('message', onMessage)
      worker.removeEventListener('error', onError)
    }
    worker.addEventListener('message', onMessage)
    worker.addEventListener('error', onError)
    worker.postMessage(buffer, [buffer])
  })

const decoded = async (file: OpenFile): Promise<Decoded> => {
  if (file.size > MAX_FILE_BYTES) throw new Error(`it is ${bytes(file.size)}, and the viewer opens images up to ${bytes(MAX_FILE_BYTES)}`)
  const worker = new Worker(decoderUrl, { type: 'module' })
  const reply = await file
    .blob()
    .then(blob => blob.arrayBuffer())
    .then(buffer => replyOf(worker, buffer))
    .finally(() => worker.terminate())
  if ('error' in reply) throw new Error(reply.error)
  return reply
}

export { decoded }
