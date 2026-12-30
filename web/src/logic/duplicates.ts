// Two entries that look like one purchase, set side by side, and which to keep.
import { dateText, money } from '../data/format.ts'
import { UNCAT_IN, UNCAT_OUT, type DB, type Op, type Txn } from '../data/model.ts'
import { categorySide, moneySide } from './rules.ts'

const imported = (t: Txn) => !!(t.print || t.externalId || t.batchId || (t.prints && Object.keys(t.prints).length))
const named = (db: DB, t: Txn) => ![undefined, UNCAT_IN, UNCAT_OUT].includes(categorySide(db, t)?.accountId)
/** The bank's copy first, then one with a document, a category, a hand edit. */
const worth = (db: DB, t: Txn) => (imported(t) ? 8 : 0) + (t.docIds?.length ? 4 : 0) + (named(db, t) ? 2 : 0) + (t.locked ? 1 : 0)

export function duplicatePair(db: DB, ids: string[]) {
  const [a, b] = ids.map((id) => db.txns.get(id) as Txn | undefined)
  if (!a || !b || a.voided || b.voided) return null
  const [keep, drop] = worth(db, b) > worth(db, a) ? [b, a] : [a, b]
  const account = (id?: string) => (id ? String(db.accounts.get(id)?.name ?? '') : '')
  const line = (label: string, of: (t: Txn) => string) => ({ label, keep: of(keep), drop: of(drop), same: of(keep) === of(drop) })
  return {
    keep, drop, bothImported: imported(keep) && imported(drop),
    lines: [
      line('Date', (t) => dateText(t.date)),
      line('Description', (t) => t.description),
      line('Amount', (t) => money(Math.abs(moneySide(db, t)?.amount ?? 0), true)),
      line('Account', (t) => account(moneySide(db, t)?.accountId)),
      line('Category', (t) => account(categorySide(db, t)?.accountId) || 'None'),
      line('Came from', (t) => (imported(t) ? 'Bank import' : 'Entered by hand')),
      line('Document', (t) => (t.docIds?.length ? 'Attached' : 'None')),
    ],
  }
}

/** Voided, not erased: it counts nowhere, and can be brought back. A document moves to the copy kept. */
export function removeDuplicateOps(db: DB, ids: string[]): Op[] {
  const pair = duplicatePair(db, ids)
  if (!pair) return []
  const { keep, drop } = pair
  const docs = [...new Set([...(keep.docIds ?? []), ...(drop.docIds ?? [])])]
  return [
    { c: 'txns', id: drop.id, v: { ...drop, voided: true } },
    ...(docs.length > (keep.docIds?.length ?? 0) ? [{ c: 'txns', id: keep.id, v: { ...keep, docIds: docs } } as Op] : []),
  ]
}
