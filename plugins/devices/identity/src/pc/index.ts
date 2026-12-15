import type { KeyPair } from '@sand/devices-contract'
import { createPrivateJson, readState } from '@sand/util/fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { deviceIdOf, generateKeyPair, isKeyPair, keysMatch } from '../keys'

interface PcKeys extends KeyPair {
  id: string
}

const inflight = new Map<string, Promise<PcKeys>>()

function pcIdentityFile(home: string) {
  return join(home, 'devices', 'identity.json')
}

function keysOf(saved: unknown): KeyPair | undefined {
  return isKeyPair(saved) && keysMatch(saved) ? { publicKey: saved.publicKey, secretKey: saved.secretKey } : undefined
}

async function createKeys(file: string) {
  const keys = generateKeyPair()
  await mkdir(dirname(file), { recursive: true })
  if (await createPrivateJson(file, keys)) return keys
  const existing = await readState(file, keysOf)
  if (!existing) throw new Error('Could not read the newly created PC identity')
  return existing
}

async function readOrCreate(file: string): Promise<PcKeys> {
  const keys = (await readState(file, keysOf)) ?? (await createKeys(file))
  return { id: deviceIdOf(keys.publicKey), ...keys }
}

function loadPcIdentity(home: string): Promise<PcKeys> {
  const file = pcIdentityFile(home)
  const key = resolve(file)
  const pending = inflight.get(key)
  if (pending) return pending
  const loading = readOrCreate(file).finally(() => {
    inflight.delete(key)
  })
  inflight.set(key, loading)
  return loading
}

export { type PcKeys, loadPcIdentity, pcIdentityFile }
