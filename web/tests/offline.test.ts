import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeApi } from '../src/data/google.ts'

const lost = (async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch
afterEach(() => vi.unstubAllGlobals())

describe('no connection', () => {
  it('says you are offline and that records need a connection', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    await expect(makeApi('https://script.invalid/exec', lost).nonce()).rejects.toThrow('You’re offline. Your records need a connection')
  })
  it('does not claim you are offline when only Google is unreachable', async () => {
    vi.stubGlobal('navigator', { onLine: true })
    const error = await makeApi('https://script.invalid/exec', lost).call('load').catch((e) => e)
    expect(error.code).toBe('unreachable')
    expect(error.message).toContain('Google could not be reached')
  })
})
