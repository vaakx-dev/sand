interface Envelope {
  id: string
  trace: string
  hop: number
}

type Held = { kind: 'none' } | { kind: 'held'; envelope: Envelope } | { kind: 'forged' }

const ENVELOPE = /<envelope>([^<]*)<\/envelope>/g

const TAG = /<\/?envelope>/gi

const encode = (text: string) => Buffer.from(text).toString('base64url')

const decode = (text: string) => Buffer.from(text, 'base64url').toString()

const deepest = (envelopes: Envelope[]) => envelopes.reduce((deep, envelope) => (envelope.hop > deep.hop ? envelope : deep))

const envelopeTag = (token: string) => `<envelope>${token}</envelope>`

const withoutEnvelopes = (text: string) => text.replace(TAG, '')

const createSeal = (secret: Uint8Array) => {
  const mac = (payload: string) => new Bun.CryptoHasher('sha256', secret).update(payload).digest('base64url')

  const seal = (envelope: Envelope) => {
    const payload = encode(JSON.stringify({ id: envelope.id, trace: envelope.trace, hop: envelope.hop }))
    return `${payload}.${mac(payload)}`
  }

  const open = (token: string): Envelope | undefined => {
    const [payload = '', signature] = token.split('.')
    return signature === mac(payload) ? (JSON.parse(decode(payload)) as Envelope) : undefined
  }

  const held = (texts: string[]): Held => {
    const tokens = texts.flatMap(text => [...text.matchAll(ENVELOPE)].map(([, token = '']) => token))
    const opened = tokens.map(open)
    if (opened.includes(undefined)) return { kind: 'forged' }
    const envelopes = opened.filter(envelope => envelope !== undefined)
    return envelopes.length ? { kind: 'held', envelope: deepest(envelopes) } : { kind: 'none' }
  }

  return { seal, held }
}

type Seal = ReturnType<typeof createSeal>

export { createSeal, envelopeTag, withoutEnvelopes, type Envelope, type Held, type Seal }
