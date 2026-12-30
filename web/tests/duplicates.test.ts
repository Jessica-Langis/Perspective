import { describe, expect, it } from 'vitest'
import { DEFAULT_ACCOUNTS, emptyDB, type DB } from '../src/data/model.ts'
import { duplicatePair, removeDuplicateOps } from '../src/logic/duplicates.ts'

function house(first: object = {}, second: object = {}) {
  const db: DB = emptyDB()
  for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, a)
  db.accounts.set('chk', { id: 'chk', name: 'Checking', kind: 'asset', subtype: 'checking' } as any)
  const put = (id: string, extra: object) => db.txns.set(id, { id, date: '2026-12-10', description: 'Corner Cafe', postings: [{ accountId: 'chk', amount: -1250 }, { accountId: 'dining', amount: 1250 }], ...extra } as any)
  put('a', first); put('b', second)
  return db
}

describe('duplicate entries', () => {
  it('keeps the bank copy and voids the typed one, moving its document', () => {
    const db = house({ docIds: ['receipt'] }, { print: 'x', date: '2026-12-11' })
    const pair = duplicatePair(db, ['a', 'b'])!
    expect([pair.keep.id, pair.drop.id, pair.bothImported]).toEqual(['b', 'a', false])
    expect(pair.lines.filter((x) => !x.same).map((x) => x.label)).toEqual(['Date', 'Came from', 'Document'])
    const ops = removeDuplicateOps(db, ['a', 'b'])
    expect(ops).toMatchObject([{ id: 'a', v: { voided: true } }, { id: 'b', v: { docIds: ['receipt'] } }])
    for (const o of ops) db.txns.set(o.id, o.v as any)
    // One of the two, never both, however often it is asked.
    expect(removeDuplicateOps(db, ['a', 'b'])).toEqual([])
  })

  it('keeps the first of two alike, and says when both came from the bank', () => {
    const pair = duplicatePair(house({ print: 'x' }, { print: 'y' }), ['a', 'b'])!
    expect([pair.keep.id, pair.bothImported]).toEqual(['a', true])
  })
})
