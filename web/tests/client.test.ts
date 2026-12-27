// The browser's Google client and store, talking to the real Code.gs on fake Google services.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { loadEngine, engine } from '../src/engine.ts'
import { makeApi } from '../src/data/google.ts'
import { createStore, googleBackend } from '../src/data/store.ts'
import { toWorld } from '../src/data/model.ts'
import { demoOps } from '../src/data/demo.ts'
import { fakeGoogle } from './gas.ts'

beforeAll(() => loadEngine(readFileSync(new URL('../public/engine.wasm', import.meta.url))))

function connect() {
  const g = fakeGoogle()
  g.context.setup()
  const fetcher = (async (_url: string, init: RequestInit) => {
    const reply = g.post(JSON.parse(init.body as string))
    return { ok: true, json: async () => reply }
  }) as unknown as typeof fetch
  const client = async (email: string) => { const api = makeApi('https://script.invalid/exec', fetcher); api.restore(g.signIn(email) as never); const store = createStore(googleBackend(api)); await store.load(); return { api, store } }
  return { g, client }
}

describe('client and backend together', () => {
  it('saves the sample household and reads the same figures back on a second device', async () => {
    const { client } = connect()
    const owner = await client('owner@example.test')
    await owner.store.apply(demoOps('2026-12-27'), 'seed', false)
    const other = await client('viewer@example.test')
    const figures = (s: typeof owner.store) => { const a = engine('analyze', toWorld(s.db, '2026-12-27', '2026-12')); return [a.balances, a.wealth.totals, a.budget.baseline] }
    expect(figures(other.store)).toEqual(figures(owner.store))
    await expect(other.store.apply([{ c: 'projects', id: 'p', v: { id: 'p', name: 'x' } }], 'x')).rejects.toThrow(/role/)
  })
  it('reports a conflict and keeps the other person\'s change', async () => {
    const { client } = connect()
    const a = await client('owner@example.test'), b = await client('editor@example.test')
    await a.store.apply([{ c: 'projects', id: 'p', v: { id: 'p', name: 'first' } }], 'x')
    await expect(b.store.apply([{ c: 'projects', id: 'p', v: { id: 'p', name: 'second' } }], 'x')).rejects.toThrow(/changed this first/)
    expect(b.store.db.projects.get('p')?.name).toBe('first')
  })
  it('picks up the other person\'s changes and will not undo over them', async () => {
    const { client } = connect()
    const a = await client('owner@example.test'), b = await client('editor@example.test')
    await a.store.apply([{ c: 'projects', id: 'p', v: { id: 'p', name: 'first' } }], 'Add')
    expect(await b.store.refresh(() => true)).toBe(false)
    expect(b.store.db.projects.has('p')).toBe(false)
    expect(await b.store.refresh()).toBe(true)
    expect(await b.store.refresh()).toBe(false)
    await b.store.apply([{ c: 'projects', id: 'p', v: { id: 'p', name: 'second' } }], 'Edit')
    await a.store.refresh()
    expect(a.store.db.projects.get('p')?.name).toBe('second')
    expect(a.store.undoLabel).toBe('')
  })
})
