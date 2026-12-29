// One figure for extra-job pay received (AUDIT_2026-12-29, N6). Invented records only.
import { describe, expect, it } from 'vitest'
import { emptyDB, DEFAULT_ACCOUNTS } from '../src/data/model.ts'
import { extraPay } from '../src/logic/home.ts'

const home = () => {
  const db = emptyDB()
  for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, a)
  db.accounts.set('chk', { id: 'chk', name: 'Checking', kind: 'asset', subtype: 'checking' } as any)
  db.jobs.set('main', { id: 'main', employer: 'Day Co', supplemental: false } as any)
  db.jobs.set('side', { id: 'side', employer: 'Night Co', supplemental: true } as any)
  return db
}
const deposit = (db: any, id: string, date: string, description: string, amount: number, incomeClass = '') =>
  db.txns.set(id, { id, date, description, incomeClass, postings: [{ accountId: 'chk', amount }, { accountId: 'pay', amount: -amount }] })
const stub = (db: any, id: string, payDate: string, net: number, jobId = 'side', kind = 'regular') =>
  db.paychecks.set(id, { id, jobId, payDate, kind, gross: net, net })

describe('extra-job pay received', () => {
  it('counts deposits without any paystub', () => {
    const db = home()
    deposit(db, 'a', '2026-12-08', 'NIGHT CO PAYROLL', 112_000)
    deposit(db, 'b', '2026-12-22', 'Payroll', 112_000, 'supplemental')
    deposit(db, 'c', '2026-12-05', 'DAY CO PAYROLL', 300_000)
    expect(extraPay(db, '2026-12')).toBe(224_000)
  })
  it('counts a pay once when it has both a deposit and a paystub', () => {
    const db = home()
    deposit(db, 'a', '2026-12-08', 'NIGHT CO PAYROLL', 112_000)
    stub(db, 'p', '2026-12-08', 112_000)
    expect(extraPay(db, '2026-12')).toBe(112_000)
  })
  it('counts a paystub with no deposit, and a bonus from the regular job', () => {
    const db = home()
    stub(db, 'p', '2026-12-08', 112_000)
    stub(db, 'q', '2026-12-18', 50_000, 'main', 'bonus')
    deposit(db, 'b', '2026-12-18', 'DAY CO PAYROLL', 50_000)
    expect(extraPay(db, '2026-12')).toBe(162_000)
  })
})
