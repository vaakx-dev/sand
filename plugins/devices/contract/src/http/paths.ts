export const devicePaths = {
  identity: '/identity',
  ticket: '/ticket',
  socket: '/ws',
  pair: '/pair',
  joinRequest: '/pair/request',
  joinCancel: '/pair/request/cancel',
  via: '/via',
  mcp: '/mcp',
} as const

export const deviceParams = {
  nonce: 'nonce',
  ticket: 'ticket',
  key: 'key',
  signature: 'signature',
  challenge: 'challenge',
} as const

export const identityPath = (nonce: string) => `${devicePaths.identity}?${deviceParams.nonce}=${encodeURIComponent(nonce)}`

export const ticketSocketPath = (ticket: string) => `${devicePaths.socket}?${deviceParams.ticket}=${encodeURIComponent(ticket)}`

export const joinRequestPath = (id: string) => `${devicePaths.joinRequest}/${encodeURIComponent(id)}`

export const viaPath = (pc: string, path: string) => `${devicePaths.via}/${encodeURIComponent(pc)}${path}`

export const sessionHeader = (session: string) => `Bearer ${session}`
