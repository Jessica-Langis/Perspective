import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { engine, loadEngine } from '../src/engine.ts'
import { demoOps } from '../src/data/demo.ts'
import { memoryBackend, createStore } from '../src/data/store.ts'
import { toWorld, type Txn } from '../src/data/model.ts'

const TODAY = '2026-12-27'
export const demoStore = async () => { const s = createStore(memoryBackend(demoOps(TODAY))); await s.load(); return s }
beforeAll(() => loadEngine(readFileSync(new URL('../public/engine.wasm', import.meta.url))))

describe('engine through the web facade', () => {
  it('analyses the sample household', async () => {
    const s = await demoStore()
    const a = engine('analyze', toWorld(s.db, TODAY, '2026-12'))
    const sum = [...s.db.txns.values()].reduce((n, t) => n + (t as Txn).postings.filter((p) => p.accountId === 'chk').reduce((m, p) => m + p.amount, 0), 0)
    expect(a.balances.chk).toBe(sum)
    expect(a.budget.baseline).toBe((268500 + 214000) * 2) // the supplemental job is left out
    expect(a.plan.totalDebt).toBe(-[a.balances.visa, a.balances.car, a.balances.mtg].filter((b) => b < 0).reduce((n, b) => n + b, 0))
    expect(a.wealth.totals.net).toBe(a.wealth.totals.liquid + a.wealth.totals.retirement + a.wealth.totals.property - a.wealth.totals.debts)
    expect(a.scenarios.results).toHaveLength(3)
    expect(a.guidance.recommendations.length).toBeGreaterThan(0)
    expect(a.tax.supported).toBe(true)
  })
  it('projects retirement', async () => {
    const s = await demoStore()
    const r = engine('retirement', toWorld(s.db, TODAY, ''))
    expect(r.expected.rows.length).toBeGreaterThan(20)
    expect(r.monteCarlo.successBp).toBeGreaterThanOrEqual(0)
  })
  it('keeps unknown values unknown', async () => {
    const s = createStore(memoryBackend([])); await s.load()
    const a = engine('analyze', toWorld(s.db, TODAY, ''))
    expect(a.budget.baseline).toBeNull()
    expect(a.plan.spendingKnown).toBe(false)
    expect(a.dataGaps).toContain('Baseline take-home is unknown')
  })
  it('refuses what the engine refuses', async () => {
    const s = await demoStore()
    await expect(s.apply([{ c: 'txns', id: 'bad', v: { id: 'bad', date: '2027-01-01', description: 'x', postings: [{ accountId: 'chk', amount: 5 }, { accountId: 'dining', amount: 5 }] } }], 'x'))
      .rejects.toThrow(/add up to zero/)
    expect(s.db.txns.has('bad')).toBe(false)
  })
})
