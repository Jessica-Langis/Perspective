import { describe, expect, it } from 'vitest'
import { DEFAULT_ACCOUNTS, emptyDB, type DB } from '../src/data/model.ts'
import { fixedOps, suggest } from '../src/logic/rules.ts'

function house() {
  const db: DB = emptyDB()
  for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, a)
  db.accounts.set('chk', { id: 'chk', name: 'Checking', kind: 'asset', subtype: 'checking' } as any)
  const txn = (id: string, description: string, amount = -1000, category = 'uncategorized-expense', extra: object = {}) =>
    ({ id, date: '2026-12-10', description, postings: [{ accountId: 'chk', amount }, { accountId: category, amount: -amount }], ...extra }) as any
  return { db, txn }
}

describe('payees always filed the same way', () => {
  it('recognises bank wording for money out only', () => {
    const { db, txn } = house()
    for (const [wording, category] of [['AMZN Mktp US*2X4', 'shopping'], ['Amazon.com*AB12', 'shopping'], ['GOOGLE *YouTubePremium', 'entertainment'], ['Paramount+ 888', 'entertainment'], ['UFC FIGHT PASS', 'entertainment']])
      expect(suggest(db, txn('x', wording)).categoryId, wording).toBe(category)
    expect(suggest(db, txn('x', 'Amazon payroll', 250_000)).categoryId).toBe('uncategorized-income')
  })

  it('files online transfers either way, and guesses well-known merchants only as a last resort', () => {
    const { db, txn } = house()
    expect(suggest(db, txn('x', 'Online Transfer to SAV 1234')).categoryId).toBe('transfer')
    expect(suggest(db, txn('x', 'ONLINE TRANSFER FROM SAV', 5000, 'uncategorized-income')).categoryId).toBe('transfer')
    for (const [wording, category] of [['META PLATFORMS', 'entertainment'], ['SAFEWAY #1234', 'groceries'], ['STARBUCKS 99', 'dining'], ['UBER *EATS', 'dining'], ['UBER TRIP', 'transport']])
      expect(suggest(db, txn('x', wording)).categoryId, wording).toBe(category)
    expect(suggest(db, txn('x', 'Metals supply')).categoryId).toBe('uncategorized-expense')
    for (const i of ['1', '2']) db.txns.set(i, txn(i, 'Starbucks', -500, 'health'))
    expect(suggest(db, txn('x', 'Starbucks')).categoryId).toBe('health')
    db.txns.set('u', txn('u', 'Chevron'))
    expect(fixedOps(db).map((o) => o.id)).toEqual(['u'])
  })

  it('moves earlier entries once, leaving hand-set ones and the household rules', () => {
    const { db, txn } = house()
    for (const t of [txn('a', 'Amazon', -1000, 'groceries'), txn('b', 'Amazon', -1000, 'health', { locked: true }), txn('c', 'UFC', -1000, 'transfer'), txn('d', 'YouTube TV', -1000, 'subscriptions')]) db.txns.set(t.id, t)
    db.rules.set('r', { id: 'r', contains: 'youtube', categoryId: 'subscriptions', priority: 1, enabled: true, source: 'manual' })
    const ops = fixedOps(db)
    expect(ops.map((o) => o.id)).toEqual(['a'])
    for (const o of ops) db.txns.set(o.id, o.v as any)
    expect(fixedOps(db)).toEqual([])
  })
})
