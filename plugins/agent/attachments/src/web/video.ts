const VIDEO_EXTENSION = /\.(?:mp4|m4v|webm|mov|mkv|3gp)$/i

const pad = (value: number) => String(value).padStart(2, '0')

function isVideoName(name: string): boolean {
  return VIDEO_EXTENSION.test(name)
}

function isVideoFile(file: File): boolean {
  return file.type.startsWith('video/') || isVideoName(file.name)
}

function formatVideoDuration(seconds: number): string | undefined {
  if (!Number.isFinite(seconds) || seconds < 0) return undefined
  const total = Math.round(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const remaining = total % 60
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(remaining)}` : `${minutes}:${pad(remaining)}`
}

export { formatVideoDuration, isVideoFile, isVideoName }
