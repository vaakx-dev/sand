import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openVault, type Keychain } from '../src/vault'

interface Data {
  clients: Record<string, { id: string }>
}

const fakeKeychain = () => {
  const saved = new Map<string, string>()
  const name = ({ service, name }: { service: string; name: string }) => `${service}/${name}`
  const keychain: Keychain = {
    get: async options => saved.get(name(options)) ?? null,
    set: async options => void saved.set(name(options), options.value),
    delete: async options => saved.delete(name(options)),
  }
  return { saved, keychain }
}

test('tests never reach the real keychain', () => {
  expect(Bun.env.SAND_KEYCHAIN).toBe('off')
})

test('the vault key lives in the keychain only while the vault holds something', async () => {
  const home = mkdtempSync(join(tmpdir(), 'sand-vault-'))
  const { saved, keychain } = fakeKeychain()
  try {
    const vault = await openVault<Data>(home, 'connections', keychain)
    expect(saved.size).toBe(0)
    await vault.write({ clients: { google: { id: 'client-1' } } })
    expect(vault.keychain()).toBe(true)
    expect([...saved.keys()]).toEqual([`sand/connections ${home}`])
    expect(await Bun.file(join(home, 'connections.key')).exists()).toBe(false)
    expect(await (await openVault<Data>(home, 'connections', keychain)).read()).toEqual({ clients: { google: { id: 'client-1' } } })
    await vault.clear()
    expect(saved.size).toBe(0)
    expect(await Bun.file(join(home, 'connections.vault')).exists()).toBe(false)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('without a keychain the key goes in an owner-only file named after the vault', async () => {
  const home = mkdtempSync(join(tmpdir(), 'sand-vault-'))
  try {
    const vault = await openVault<Data>(home, 'logins', 'off')
    await vault.write({ clients: {} })
    expect(vault.keychain()).toBe(false)
    expect(await Bun.file(join(home, 'logins.key')).exists()).toBe(true)
    expect(await (await openVault<Data>(home, 'logins', 'off')).read()).toEqual({ clients: {} })
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('default system keychain respects SAND_KEYCHAIN=off and serializes concurrent writes', async () => {
  const home = mkdtempSync(join(tmpdir(), 'sand-vault-serial-'))
  try {
    const vault = await openVault<Data>(home, 'serial')
    await Promise.all([
      vault.write({ clients: { first: { id: '1' } } }),
      vault.write({ clients: { second: { id: '2' } } }),
      vault.write({ clients: { third: { id: '3' } } }),
    ])
    expect(vault.keychain()).toBe(false)
    expect(await vault.read()).toEqual({ clients: { third: { id: '3' } } })
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
