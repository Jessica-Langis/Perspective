import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { loadEngine } from '../src/engine.ts'
import { DEFAULT_ACCOUNTS, emptyDB, type DB, type Op } from '../src/data/model.ts'
import { balanceOps, ledgerOn } from '../src/logic/balances.ts'
import { importOps, openingOverlap, previewImport, detectMapping, reverseOps } from '../src/logic/importer.ts'
import { targetOps } from '../src/logic/targets.ts'
import { extraSteps, setupSteps } from '../src/logic/setup.ts'
import { reviewDue } from '../src/logic/review.ts'
import { settled } from '../src/logic/home.ts'
import { sortGroups, sortOps } from '../src/logic/sort.ts'
import { engine } from '../src/engine.ts'

beforeAll(() => loadEngine(readFileSync(new URL('../public/engine.wasm', import.meta.url))))

const apply = (db: DB, ops: Op[]) => { for (const o of ops) o.v ? db[o.c].set(o.id, o.v) : db[o.c].delete(o.id); return db }
const fresh = () => {
  const db = emptyDB()
  for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, a)
  db.accounts.set('chk', { id: 'chk', name: 'Joint checking', kind: 'asset', subtype: 'checking', closed: false })
  return db
}
const csv = 'Date,Description,Amount\n2026-11-03,Green Valley Market,-84.12\n2026-11-14,Payroll Juniper Works,2418.06\n'
const read = (db: DB) => { const found = detectMapping(engine<string[][]>('csvSample', { text: csv })); return { rows: previewImport(db, 'chk', csv, found.mapping), found } }

describe('a first balance', () => {
  it('becomes the starting balance of an empty account', () => {
    const db = fresh()
    const { ops, results } = balanceOps(db, [{ id: 'chk', amount: 420000 }], '2026-12-28')
    apply(db, ops)
    expect(results[0].difference).toBe(0)
    expect(ledgerOn(db, 'chk', '2026-12-28')).toBe(420000)
  })
  it('is compared, not replaced, the next time', () => {
    const db = apply(fresh(), balanceOps(fresh(), [{ id: 'chk', amount: 100000 }], '2026-12-01').ops)
    expect(balanceOps(db, [{ id: 'chk', amount: 90000 }], '2026-12-28').results[0].difference).toBe(-10000)
    expect(ledgerOn(db, 'chk', '2026-12-28')).toBe(100000)
  })
})

describe('importing history older than the starting balance', () => {
  const started = () => apply(fresh(), balanceOps(fresh(), [{ id: 'chk', amount: 420000 }], '2026-12-01').ops)
  it('keeps the stated balance, and reversing puts the opening entry back', () => {
    const db = started()
    const { rows, found } = read(db)
    expect(openingOverlap(db, 'chk', rows)).toMatchObject({ count: 2, held: 420000 })
    const ops = importOps(db, 'chk', 'a.csv', rows, '', found.mapping, '2026-12-28', true)
    apply(db, ops)
    expect(ledgerOn(db, 'chk', '2026-12-01')).toBe(420000)
    apply(db, reverseOps(db, ops.find((o) => o.c === 'batches')!.id))
    expect(db.txns.get('open-chk')).toMatchObject({ date: '2026-12-01' })
    expect(ledgerOn(db, 'chk', '2026-12-01')).toBe(420000)
  })
  it('adds them on top only when told the balance does not include them', () => {
    const db = started()
    const { rows, found } = read(db)
    apply(db, importOps(db, 'chk', 'a.csv', rows, '', found.mapping, '2026-12-28', false))
    expect(ledgerOn(db, 'chk', '2026-12-01')).toBe(420000 - 8412 + 241806)
  })
})

describe('setting up', () => {
  it('writes only the targets that were typed or changed', () => {
    const db = fresh()
    apply(db, targetOps(db, { groceries: 90000, dining: null, travel: 0 }, '2026-12'))
    expect([...db.targets.keys()]).toEqual(['groceries|2026-12'])
    expect(targetOps(db, { groceries: 90000 }, '2027-01')).toEqual([])
    expect(settled(db, '2026-12-28')).toBe(true)
  })
  it('ticks accounts only when each has a balance', () => {
    const db = fresh()
    const balances = () => setupSteps(db).find((s) => s.id === 'balances')!.done
    db.accounts.set('card', { id: 'card', name: 'Visa', kind: 'liability', subtype: 'creditCard', closed: false })
    apply(db, balanceOps(db, [{ id: 'chk', amount: 100 }], '2026-12-01').ops)
    expect(balances()).toBe(false)
    apply(db, balanceOps(db, [{ id: 'card', amount: 0 }], '2026-12-01').ops)
    expect(balances()).toBe(true)
    expect(extraSteps(db).some((s) => s.id === 'terms')).toBe(false)
  })
  it('asks for no review on the first day', () => {
    const db = apply(fresh(), balanceOps(fresh(), [{ id: 'chk', amount: 100 }], '2026-12-28').ops)
    expect(reviewDue(db, '2026-12-28')).toBeNull()
    expect(settled(db, '2026-12-28')).toBe(false)
  })
  it('sorts by payee, offers pay for an employer, and remembers', () => {
    const db = fresh()
    db.jobs.set('j', { id: 'j', employer: 'Juniper Works' })
    const { rows, found } = read(db)
    apply(db, importOps(db, 'chk', 'a.csv', rows, '', found.mapping, '2026-12-28'))
    const groups = sortGroups(db)
    expect(groups.find((g) => g.way === 'in')!.guess).toBe('pay')
    const picked = Object.fromEntries(groups.map((g) => [g.id, g.way === 'in' ? 'pay' : 'groceries']))
    apply(db, sortOps(db, groups, picked, true))
    expect(sortGroups(db)).toEqual([])
    expect(setupSteps(db).find((s) => s.id === 'balances')!.done).toBe(false)
    expect(db.rules.size).toBe(2)
  })
})
