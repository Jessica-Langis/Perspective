import { describe, expect, it, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import { engine, loadEngine } from '../src/engine.ts'
import { emptyDB, toWorld, UNCAT_OUT, type Op } from '../src/data/model.ts'
import { createStore, memoryBackend,  } from '../src/data/store.ts'
import { buildJob, payDays } from '../src/logic/pay.ts'
import { quickDefaults, quickTxn } from '../src/logic/quick.ts'
import { setupSteps } from '../src/logic/setup.ts'

const TODAY = '2026-12-28'
beforeAll(async () => { await loadEngine(new Uint8Array(readFileSync('public/engine.wasm'))) })

const rec = (c: any, v: any): Op => ({ c, id: v.id, v })
const apply = (ops: Op[]) => { const d = emptyDB(); for (const o of ops) d[o.c].set(o.id, o.v as any); return d }
const person = rec('people', { id: 'p', name: 'Alex', birthYear: 1990 })
const job = (more: object = {}) => rec('jobs', { id: 'j', personId: 'p', employer: 'Test Co', frequency: 'biweekly', firstPayDate: '2027-01-08', grossPerPay: 200_000, plan: 'none', ...more })
const world = async (...ops: Op[]) => { const s = createStore(memoryBackend(ops)); await s.load(); return engine('analyze', toWorld(s.db, TODAY, '2027-02')) }
const raise = { from: '2027-02-01', grossPerPay: 250_000, traditionalBp: 0, rothBp: 0 }

describe('a dated raise', () => {
  const on = (a: any, date: string) => a.expectedPay.find((e: any) => e.date === date)
  it('leaves earlier paychecks alone and raises later ones', async () => {
    const before = await world(person, job())
    const after = await world(person, job({ changes: [raise] }))
    expect(on(after, '2027-01-22')).toEqual(on(before, '2027-01-22'))
    expect(on(after, '2027-02-05').gross).toBe(250_000)
    expect(on(after, '2027-02-05').takeHome).toBeGreaterThan(on(before, '2027-02-05').takeHome)
  })
  it('reaches the forecast from its date on', async () => {
    const after = await world(person, job({ changes: [raise] }))
    const pays = after.cash.events.filter((e: any) => e.label === 'Pay: Test Co')
    expect(pays.find((e: any) => e.date === '2027-02-05').amount).toBeGreaterThan(pays.find((e: any) => e.date === '2027-01-22').amount)
  })
  it('uses the take-home typed for the new pay', async () => {
    const after = await world(person, job({ takeHomePerPay: 150_000, changes: [{ ...raise, takeHomePerPay: 180_000 }] }))
    expect(on(after, '2027-01-22').takeHome).toBe(150_000)
    expect(on(after, '2027-02-05').takeHome).toBe(180_000)
  })
  it('counts in the budget once in force', async () => {
    const now = { ...raise, from: '2026-12-01' }
    expect((await world(person, job({ changes: [now] }))).budget.baseline).toBeGreaterThan((await world(person, job())).budget.baseline)
  })
})

describe('the income calculator', () => {
  const hourly = { payBasis: 'hourly', hourlyRate: 2500, hoursPerWeek: 40, paidWeeks: 52, frequency: 'biweekly', firstPayDate: '2027-01-08', changes: [] }
  it('turns an hourly rate and a raise into pay for each period', () => {
    const job = buildJob({ ...hourly, traditionalBp: 500, changes: [{ from: '2027-04-01', amount: 2700, basis: 'hourly' }] })
    expect(job.grossPerPay).toBe(200_000)
    expect(job.changes[0]).toMatchObject({ from: '2027-04-01', grossPerPay: 216_000, traditionalBp: 500 })
  })
  it('asks for what is missing', () => {
    expect(() => buildJob({ ...hourly, hourlyRate: null })).toThrow(/hourly rate/)
    expect(() => buildJob({ ...hourly, changes: [{ from: '', amount: 2700, basis: 'hourly' }] })).toThrow(/date/)
    expect(() => buildJob({ ...hourly, changes: [{ from: '2027-04-01', amount: null, basis: 'hourly' }] })).toThrow(/new pay/)
  })
  it('finds the months with an extra paycheck', () => {
    const days = payDays('biweekly', '2027-01-08', null, 2027)
    expect(days).toHaveLength(26)
    const count = (m: string) => days.filter((d) => d.startsWith(`2027-${m}`)).length
    expect([count('03'), count('04'), count('10')]).toEqual([2, 3, 3])
  })
  it('handles twice a month and a short February', () => {
    expect(payDays('semimonthly', '2027-01-15', null, 2027).filter((d) => d.startsWith('2027-02'))).toEqual(['2027-02-15', '2027-02-28'])
  })
})

describe('quick add', () => {
  const account = (id: string, kind: string) => rec('accounts', { id, name: id, kind, subtype: 'checking', necessity: '', closed: false })
  const txn = (id: string, date: string, description: string, from: string, to: string, amount = -1200) =>
    rec('txns', { id, date, description, postings: [{ accountId: from, amount }, { accountId: to, amount: -amount }] })
  const db = () => apply([account('chk', 'asset'), account('card', 'liability'), account('dining', 'expense'), account('fuel', 'expense'), account(UNCAT_OUT, 'expense'),
    txn('1', '2026-11-01', 'Corner Cafe', 'chk', 'fuel'), txn('2', '2026-12-01', 'Corner Cafe', 'card', 'dining'), txn('3', '2026-12-20', 'Gas stop', 'chk', 'fuel')])
  it('fills account and category from the last time', () => {
    expect(quickDefaults(db(), 'corner cafe', 'out')).toMatchObject({ accountId: 'card', categoryId: 'dining' })
  })
  it('says so when the payee is new, and keeps the last account used', () => {
    expect(quickDefaults(db(), 'Hardware', 'out')).toMatchObject({ accountId: 'chk', categoryId: UNCAT_OUT, why: 'New payee' })
  })
  it('saves money out as negative from amount, payee and nothing else', () => {
    const d = db()
    const t = quickTxn(d, { payee: ' Corner Cafe ', amount: 850, direction: 'out', date: TODAY }, 'new')
    expect(t).toMatchObject({ description: 'Corner Cafe', date: TODAY, postings: [{ accountId: 'card', amount: -850 }, { accountId: 'dining', amount: 850 }] })
    expect(() => quickTxn(d, { payee: '', amount: 850, direction: 'out', date: TODAY }, 'x')).toThrow(/paid/)
    expect(() => quickTxn(d, { payee: 'A', amount: null, direction: 'out', date: TODAY }, 'x')).toThrow(/amount/)
  })
})

describe('the first-run checklist', () => {
  it('starts with everything to do and ticks off what exists', () => {
    expect(setupSteps(apply([])).every((s) => !s.done)).toBe(true)
    const steps = setupSteps(apply([job(), rec('buckets', { id: 'g', name: 'Fund', target: 100 })]))
    expect(steps.filter((s) => s.done).map((s) => s.id)).toEqual(['pay', 'goal'])
  })
})
