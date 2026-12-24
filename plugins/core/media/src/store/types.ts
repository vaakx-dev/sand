const extensions: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'application/pdf': 'pdf',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/ogg': 'ogv',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'video/3gpp': '3gp',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/webm': 'weba',
  'audio/aac': 'aac',
  'audio/flac': 'flac',
}

const served: Record<string, string> = {
  ...Object.fromEntries(Object.entries(extensions).map(([type, extension]) => [extension, type])),
  txt: 'text/plain; charset=utf-8',
}

export const isText = (mediaType: string) => mediaType.startsWith('text/')

export const extensionOf = (mediaType: string) => extensions[mediaType] ?? (isText(mediaType) ? 'txt' : 'bin')

export const storedExtensions = [...Object.keys(served), 'bin']

export const servedType = (extension: string) => served[extension] ?? 'application/octet-stream'
