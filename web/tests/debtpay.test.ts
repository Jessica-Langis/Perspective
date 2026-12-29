// Loan and card payments on bank statements (AUDIT_2026-12-29, N4). Invented records only.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { engine, loadEngine } from '../src/engine.ts'
import { emptyDB, toWorld, DEFAULT_ACCOUNTS, type Collection, type DB, type Op } from '../src/data/model.ts'
import { previewImport, importOps, reverseOps, detectMapping } from '../src/logic/importer.ts'
import { categoriseOps } from '../src/logic/review.ts'
import { owedOn } from '../src/logic/debtpay.ts'

beforeAll(() => loadEngine(readFileSync(new URL('../public/engine.wasm', import.meta.url))))

const rec = (c: Collection, v: any): Op => ({ c, id: v.id, v })
const apply = (db: DB, ops: Op[]) => { for (const o of ops) o.v ? db[o.c].set(o.id, o.v) : db[o.c].delete(o.id); return db }
const account = (id: string, name: string, kind: string, subtype: string) => rec('accounts', { id, name, kind, subtype, necessity: '', closed: false })
const opening = (id: string, date: string, amount: number) => rec('txns', { id: `open-${id}`, date, description: 'Opening balance', postings: [{ accountId: id, amount }, { accountId: 'opening-balances', amount: -amount }] })
const home = (balanceDate = '2026-09-01') => apply(emptyDB(), [
  ...DEFAULT_ACCOUNTS.map((a) => rec('accounts', a)),
  account('chk', 'Checking', 'asset', 'checking'), account('car', 'Car loan', 'liability', 'loan'), account('visa', 'Card', 'liability', 'creditCard'),
  opening('chk', balanceDate, 1_000_000), opening('car', balanceDate, -2_000_000), opening('visa', balanceDate, -300_000),
  rec('debtTerms', { id: 'car', accountId: 'car', aprBp: 600, minimum: 40_000, dueDay: 20 }),
])
const file = (...rows: string[]) => ['Date,Description,Amount', ...rows].join('\n')
const loan = file('09/20/2026,AUTO LOAN PAYMENT,-400.00', '10/20/2026,AUTO LOAN PAYMENT,-400.00')
const bring = (db: DB, text: string, into = 'chk', notDebt = new Set<number>()) => {
  const { mapping } = detectMapping(engine('csvSample', { text }))
  const rows = previewImport(db, into, text, mapping, new Set(), notDebt)
  return { rows, ops: importOps(db, into, 'bank.csv', rows, '', mapping, '2026-12-28') }
}
const interest = (db: DB) => [...db.txns.values()].flatMap((t: any) => t.postings).filter((p: any) => p.accountId === 'interest').reduce((n: number, p: any) => n + p.amount, 0)

describe('a loan payment on a bank statement', () => {
  it('reduces the loan by the principal and keeps the interest as spending', () => {
    const db = home()
    const { rows, ops } = bring(db, loan)
    expect(rows.map((r) => r.debt?.accountId)).toEqual(['car', 'car'])
    apply(db, ops)
    // 6% a year on 20,000.00 is 100.00 the first month, 98.50 the next.
    expect(interest(db)).toBe(10_000 + 9_850)
    expect(owedOn(db, 'car')).toBe(2_000_000 - 30_000 - 30_150)
    expect(bring(db, loan).rows.map((r) => r.status)).toEqual(['duplicate', 'duplicate'])
  })
  it('does not take off again what the entered balance already allows for', () => {
    const db = home('2026-12-01')
    const { ops } = bring(db, loan)
    apply(db, ops)
    expect(owedOn(db, 'car')).toBe(2_000_000)
    apply(db, reverseOps(db, ops.find((o) => o.c === 'batches')!.id))
    expect(owedOn(db, 'car')).toBe(2_000_000)
    expect((db.txns.get('open-car') as any).date).toBe('2026-12-01')
  })
  it('stays spending when the owner says so, or a purchase only shares the amount', () => {
    expect(bring(home(), loan, 'chk', new Set([2, 3])).rows.map((r) => r.debt)).toEqual([undefined, undefined])
    expect(bring(home(), file('09/20/2026,HARDWARE STORE,-400.00')).rows[0].debt).toBeUndefined()
  })
  it('can be named afterwards, and the same payee is then recognised', () => {
    const db = home()
    apply(db, bring(db, file('09/02/2026,ACME FINANCE,-250.00')).ops)
    const t: any = [...db.txns.values()].find((x: any) => x.description === 'ACME FINANCE')
    apply(db, categoriseOps(db, t.id, 'car'))
    expect(owedOn(db, 'car')).toBe(2_000_000 - 15_000)
    expect(bring(db, file('10/02/2026,ACME FINANCE,-250.00')).rows[0].debt?.accountId).toBe('car')
  })
  it('is not also counted as everyday spending', () => {
    const db = home()
    apply(db, bring(db, loan).ops)
    const a = engine('analyze', toWorld(db, '2026-11-01', '2026-11'))
    expect(a.cash.scenarios[0].everydayPerMonth).toBe(0)
  })
})

describe('a card payment', () => {
  it('is recorded once from both statements', () => {
    const db = home()
    apply(db, bring(db, file('09/10/2026,CARD CRD EPAY,-500.00', '10/10/2026,CARD CRD EPAY,-500.00')).ops)
    // Nothing says which debt until it has been named once.
    const first: any = [...db.txns.values()].find((x: any) => x.date === '2026-09-10')
    apply(db, categoriseOps(db, first.id, 'visa'))
    expect(owedOn(db, 'visa')).toBe(200_000)
    const card = bring(db, file('09/11/2026,PAYMENT THANK YOU,500.00'), 'visa')
    expect(card.rows[0].status).toBe('entered')
    apply(db, card.ops)
    expect(owedOn(db, 'visa')).toBe(200_000)
  })
})
