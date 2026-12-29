// The faults found by the December 2026 audit (docs/AUDIT_2026-12.md). Invented records only.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { engine, loadEngine } from '../src/engine.ts'
import { emptyDB, toWorld, DEFAULT_ACCOUNTS, type Collection, type DB, type Op } from '../src/data/model.ts'
import { previewImport, importOps, reverseOps, detectMapping } from '../src/logic/importer.ts'
import { commitDocument } from '../src/logic/documents.ts'
import { signedAmount, saveOps, assertUnchanged, provisionalTax, zeroChecks } from '../src/logic/entry.ts'
import { fromText } from '../src/ui/kit.tsx'

beforeAll(() => loadEngine(readFileSync(new URL('../public/engine.wasm', import.meta.url))))

const TODAY = '2026-12-28'
const rec = (c: Collection, v: any): Op => ({ c, id: v.id, v })
const apply = (db: DB, ops: Op[]) => { for (const o of ops) o.v ? db[o.c].set(o.id, o.v) : db[o.c].delete(o.id); return db }
const db = (...ops: Op[]) => apply(emptyDB(), [...DEFAULT_ACCOUNTS.map((a) => rec('accounts', a)), ...ops])
const analyze = (d: DB) => engine('analyze', toWorld(d, TODAY, '2026-12'))
const account = (id: string, kind: string, subtype: string) => rec('accounts', { id, name: id, kind, subtype, necessity: '', closed: false })
const txn = (id: string, date: string, accountId: string, amount: number, category: string, extra: object = {}) =>
  rec('txns', { id, date, description: id, postings: [{ accountId, amount }, { accountId: category, amount: -amount }], ...extra })
const person = rec('people', { id: 'p', name: 'Alex', birthYear: 1986 })
const job = rec('jobs', { id: 'j', personId: 'p', employer: 'Test Co', frequency: 'biweekly', firstPayDate: '2027-01-08', grossPerPay: 200000, takeHomePerPay: 166000, plan: 'none' })
const income = (extra: object = {}) => rec('schedules', { id: 's', name: 'My paycheck', kind: 'income', every: 'twoWeeks', amount: 160000, firstDate: '2027-01-08', confirmed: true, bills: [], ...extra })
const target = rec('targets', { id: 'groceries|', categoryId: 'groceries', fromMonth: '', amount: 50000 })

describe('pay entered twice', () => {
  const end = (...more: Op[]) => analyze(db(account('chk', 'asset', 'checking'), person, job, ...more))
  const last = (a: any) => a.cash.scenarios[1].endBalance
  it('is counted once, and says so', () => {
    const a = end(income())
    expect(last(a)).toBe(last(end()))
    expect(a.cash.duplicates).toEqual([{ scheduleId: 's', name: 'My paycheck', employer: 'Test Co' }])
  })
  it('counts both when the owner says they are separate', () => {
    expect(last(end(income({ separate: true })))).toBeGreaterThan(last(end()))
  })
  it('leaves other income alone', () => {
    const a = end(income({ name: 'Rental', amount: 90000, every: 'month', firstDate: '2027-01-03' }))
    expect(a.cash.duplicates).toEqual([])
    expect(last(a)).toBeGreaterThan(last(end()))
  })
})

describe('debt that minimums never clear', () => {
  it('gives no saving figure instead of an enormous one', () => {
    const a = analyze(db(account('chk', 'asset', 'checking'), account('visa', 'liability', 'creditCard'), person, job, target,
      txn('open-chk', '2026-12-01', 'chk', 100000, 'opening-balances'), txn('open-visa', '2026-12-01', 'visa', -500000, 'opening-balances'),
      rec('debtTerms', { id: 'visa', accountId: 'visa', aprBp: 2400, minimum: 9000, dueDay: 1 })))
    expect(a.plan.chosen.interestSaved).toBeNull()
    expect(a.plan.minimumsNeverClear).toBe(true)
  })
})

describe('one waterfall', () => {
  it('subtracts bills that have no category target, and names two figures', () => {
    const a = analyze(db(account('chk', 'asset', 'checking'), person, job, target,
      rec('schedules', { id: 'rent', name: 'Rent', kind: 'bill', every: 'month', amount: 150000, firstDate: '2027-01-01', confirmed: true, bills: [] }),
      rec('settings', { id: 'assumptions', value: { monthlyInvest: 10000 } })))
    const m = a.plan.monthly
    expect([m.takeHome, m.bills, m.everyday, m.required, m.irregular]).toEqual([359666, 150000, 50000, 0, 0])
    expect(m.left).toBe(m.takeHome - m.required - m.bills - m.everyday - m.irregular - m.tax)
    expect(m.free).toBe(m.left + m.extraKept - m.invest)
    expect(m.invest).toBe(10000)
  })
  it('stays unknown without pay or spending', () => {
    expect(analyze(db()).plan.monthly).toBeNull()
  })
})

describe('a purchase typed by hand, then imported', () => {
  const csv = 'Date,Description,Amount\n12/10/2026,GREEN MARKET #114,-50.00\n'
  const hand = () => db(account('chk', 'asset', 'checking'), txn('hand', '2026-12-09', 'chk', -5000, 'groceries'))
  const rows = (d: DB, asNew?: Set<number>) => { const m = detectMapping(engine('csvSample', { text: csv })); return { m, rows: previewImport(d, 'chk', csv, m.mapping, asNew) } }
  it('is matched, not added again, and can be reversed', () => {
    const d = hand(), { m, rows: r } = rows(d)
    expect(r.map((x) => [x.status, x.matchId])).toEqual([['entered', 'hand']])
    const ops = importOps(d, 'chk', 'f.csv', r, m.header, m.mapping, TODAY)
    const before = d.txns.get('hand')
    apply(d, ops)
    expect(d.txns.size).toBe(1)
    expect(d.txns.get('hand')!.postings[1].accountId).toBe('groceries')
    expect(rows(d).rows[0].status).toBe('duplicate')
    apply(d, reverseOps(d, ops.find((o) => o.c === 'batches')!.id))
    expect(d.txns.get('hand')).toEqual(before)
  })
  it('can be kept as a second purchase', () => {
    expect(rows(hand(), new Set([rows(hand()).rows[0].line])).rows[0].status).toBe('new')
  })
})

describe('blank is not zero', () => {
  it('asks for a figure rather than saving nothing as 0', () => {
    expect(() => fromText({ k: 'aprBp', label: 'Interest rate %', type: 'percent' }, ' ')).toThrow(/Interest rate %: enter/)
    expect(fromText({ k: 'a', label: 'a', type: 'money', optional: true }, '')).toBeNull()
    expect(fromText({ k: 'a', label: 'a', type: 'money', zero: true }, '')).toBe(0)
    expect(fromText({ k: 'a', label: 'a', type: 'money' }, '0')).toBe(0)
  })
  it('does not invent a 0% rate from a statement with no rate', () => {
    const d = db(account('loan', 'liability', 'loan'))
    const { ops } = commitDocument(d, { id: 'doc' }, 'loan', { date: '2026-12-01', closingBalance: 900000, payment: 20000 }, { accountId: 'loan' })
    expect(ops.some((o) => o.c === 'debtTerms')).toBe(false)
  })
  it('points out zeros already recorded', () => {
    const d = db(account('visa', 'liability', 'creditCard'), rec('debtTerms', { id: 'visa', accountId: 'visa', aprBp: 0, minimum: 5000, dueDay: 1 }),
      rec('buckets', { id: 'g', name: 'Trip', target: 0, allocated: 0 }))
    expect(zeroChecks(d)).toEqual(['visa is recorded at a 0% interest rate', 'Trip has a target of $0'])
  })
})

describe('entry without a minus key', () => {
  it('takes the sign from money out or in', () => {
    expect(signedAmount('out', 4210)).toBe(-4210)
    expect(signedAmount('out', -4210)).toBe(-4210)
    expect(signedAmount('in', 4210)).toBe(4210)
  })
})

describe('correcting a dated record', () => {
  const old = { id: 'house|2026-11-01', targetId: 'house', date: '2026-11-01', value: 100, _rev: 3 }
  it('moves it instead of copying it', () => {
    const d = db(rec('valuations', old))
    apply(d, saveOps(d, 'valuations', old, { ...old, id: 'house|2026-11-02', date: '2026-11-02' }))
    expect([...d.valuations.keys()]).toEqual(['house|2026-11-02'])
  })
  it('will not write over another entry', () => {
    const d = db(rec('valuations', old), rec('valuations', { ...old, id: 'house|2026-11-02', date: '2026-11-02' }))
    expect(() => saveOps(d, 'valuations', old, { ...old, id: 'house|2026-11-02' })).toThrow(/already an entry/)
  })
})

describe('a form opened before someone else saved', () => {
  it('will not save over their change', () => {
    const d = db(rec('projects', { id: 'x', name: 'theirs', _rev: 5 }))
    expect(() => assertUnchanged(d, 'projects', 'x', 4)).toThrow(/changed while/)
    expect(() => assertUnchanged(d, 'projects', 'gone', 4)).toThrow(/changed while/)
    expect(() => assertUnchanged(d, 'projects', 'x', 5)).not.toThrow()
    expect(() => assertUnchanged(d, 'projects', 'brand-new', undefined)).not.toThrow()
  })
})

describe('tax before the year’s first paystub', () => {
  it('offers the engine’s provisional figure, labelled as one', () => {
    const a = analyze(db(account('chk', 'asset', 'checking'), person, job, rec('settings', { id: 'preferences', value: { filing: 'single' } })))
    expect(a.tax.balance).toBeNull()
    const p = provisionalTax(a.tax)!
    expect(p.atMost).toBeGreaterThanOrEqual(p.estimate)
    expect(p.note).toMatch(/Test Co/)
    expect(provisionalTax({ balance: 100, provisional: null })).toBeNull()
  })
})
