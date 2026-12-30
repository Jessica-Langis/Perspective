// An empty household is told nothing is fine (AUDIT_2026-12-29, N8).
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { engine, loadEngine } from '../src/engine.ts'
import { emptyDB, toWorld, DEFAULT_ACCOUNTS } from '../src/data/model.ts'
import { conditions , largestLater, debtsBesides } from '../src/logic/home.ts'

beforeAll(() => loadEngine(readFileSync(new URL('../public/engine.wasm', import.meta.url))))

describe('nothing entered', () => {
  it('meets no condition', () => {
    const db = emptyDB()
    for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, a)
    const a = engine('analyze', toWorld(db, '2026-12-29', '2026-12'))
    expect(conditions(db, a, String).map((c) => c[1])).toEqual([null, null, null, null, null])
  })
})

describe('the cost still ahead on Home', () => {
  it('is the largest dated cost after the next pay, within a year', () => {
    const db = emptyDB()
    db.planned.set('a', { id: 'a', label: 'Property tax', amount: 290_000, dueDate: '2026-04-30', yearly: true } as any)
    db.planned.set('b', { id: 'b', label: 'Old trip', amount: 900_000, dueDate: '2026-06-01', yearly: false } as any)
    db.taxItems.set('t', { id: 't', label: 'Balance due', amount: 100_000, paid: 0, dueDate: '2027-04-15' } as any)
    expect(largestLater(db, '2027-01-05', '2026-12-29')).toEqual({ label: 'Property tax', amount: 290_000, date: '2027-04-30' })
  })
})

describe('debt-free leaving aside what is paid as required', () => {
  const plan = (payoffs: any[]) => ({ chosen: { payoffs } })
  const mortgage = { name: 'Mortgage', excluded: true, date: '2046-04' }, car = { name: 'Car', excluded: false, date: '2027-08' }
  it('gives the other debts their own date', () => {
    expect(debtsBesides(plan([car, mortgage, { name: 'Card', excluded: false, date: '2027-02' }]))).toEqual({ date: '2027-08', kept: 'Mortgage' })
  })
  it('says nothing when there is only one kind, or a date is missing', () => {
    expect(debtsBesides(plan([car]))).toBeNull()
    expect(debtsBesides(plan([mortgage]))).toBeNull()
    expect(debtsBesides(plan([mortgage, { ...car, date: null }]))).toBeNull()
  })
})

describe('usual spending from a few days of entries', () => {
  it('does not multiply one purchase into many', () => {
    for (const date of ['2026-12-26', '2026-12-19']) {
      const db: any = emptyDB()
      for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, a)
      db.accounts.set('chk', { id: 'chk', name: 'Checking', kind: 'asset', subtype: 'checking' })
      db.txns.set('t', { id: 't', date, description: 'Invented purchase', postings: [{ accountId: 'chk', amount: -200_000 }, { accountId: 'shopping', amount: 200_000 }] })
      expect(engine('analyze', toWorld(db, '2026-12-29', '2026-12')).cash.scenarios[0].everydayPerMonth).toBe(200_000)
    }
  })
})
