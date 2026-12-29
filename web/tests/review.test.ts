import { describe, expect, it } from 'vitest'
import { emptyDB, UNCAT_OUT, type DB, type Op } from '../src/data/model.ts'
import { categoriseOps, finishOps, reviewDue, sinceLast, uncategorised } from '../src/logic/review.ts'

const rec = (c: any, v: any): Op => ({ c, id: v.id, v })
const apply = (db: DB, ops: Op[]) => { for (const o of ops) o.v ? db[o.c].set(o.id, o.v) : db[o.c].delete(o.id); return db }
const account = (id: string, kind: string) => rec('accounts', { id, name: id, kind, subtype: 'checking', necessity: '', closed: false })
const txn = (id: string, date: string, description: string, category: string, amount = -1000) => rec('txns', { id, date, description, postings: [{ accountId: 'chk', amount }, { accountId: category, amount: -amount }] })
const db = (...more: Op[]) => apply(emptyDB(), [account('chk', 'asset'), account('food', 'expense'), account(UNCAT_OUT, 'expense'),
  txn('1', '2026-12-01', 'CORNER CAFE #1', UNCAT_OUT), txn('2', '2026-12-20', 'Corner Cafe #22', UNCAT_OUT), txn('3', '2026-12-27', 'Hardware', UNCAT_OUT), txn('4', '2026-11-01', 'Market', 'food'), ...more])

describe('when a review is due', () => {
  it('asks for the monthly one first, once a month', () => {
    const d = db()
    expect(reviewDue(d, '2026-12-28')).toBe('monthly')
    apply(d, finishOps(d, 'monthly', '2026-12-28'))
    expect(reviewDue(d, '2026-12-30')).toBeNull()
    expect(reviewDue(d, '2027-01-02')).toBe('monthly')
  })
  it('then asks weekly', () => {
    const d = db()
    apply(d, finishOps(d, 'monthly', '2026-12-01'))
    expect(reviewDue(d, '2026-12-07')).toBeNull()
    expect(reviewDue(d, '2026-12-08')).toBe('weekly')
    apply(d, finishOps(d, 'weekly', '2026-12-08'))
    expect(reviewDue(d, '2026-12-10')).toBeNull()
  })
  it('asks nothing of an empty household', () => {
    expect(reviewDue(emptyDB(), '2026-12-28')).toBeNull()
  })
})

describe('the review queue', () => {
  it('lists what has no category, newest first', () => {
    expect(uncategorised(db()).map((t) => t.id)).toEqual(['3', '2', '1'])
  })
  it('names every entry from the same payee at once', () => {
    const d = db()
    const ops = categoriseOps(d, '2', 'food')
    expect(ops.map((o) => o.id).sort()).toEqual(['1', '2'])
    apply(d, ops)
    expect(uncategorised(d).map((t) => t.id)).toEqual(['3'])
    expect(d.txns.get('1')!.locked).toBe(true)
  })
  it('shows what is dated since the last review, or the last week', () => {
    expect(sinceLast(db(), '2026-12-28').txns.map((t) => t.id)).toEqual(['3'])
    const d = db()
    apply(d, finishOps(d, 'weekly', '2026-12-10'))
    expect(sinceLast(d, '2026-12-28')).toMatchObject({ date: '2026-12-10', out: 2000, in: 0 })
  })
})
