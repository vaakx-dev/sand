const CHUNK_SIZE = 0x8000
const hasFromBase64 = typeof Uint8Array.fromBase64 === 'function'

const decodeWithAtob = (text: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

export const encodeBase64 = (bytes: Uint8Array): string => {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64()
  let binary = ''
  for (let start = 0; start < bytes.length; start += CHUNK_SIZE) binary += String.fromCharCode(...bytes.subarray(start, start + CHUNK_SIZE))
  return btoa(binary)
}

export const decodeBase64 = (text: string): Uint8Array<ArrayBuffer> => (hasFromBase64 ? Uint8Array.fromBase64(text) : decodeWithAtob(text))
