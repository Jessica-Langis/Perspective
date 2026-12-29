// The weekly and monthly reviews. Only the date each was finished is stored;
// everything a step shows is read from the records.
import { addDays } from '../data/format.ts'
import { list, UNCAT_IN, UNCAT_OUT, type DB, type Op, type Txn } from '../data/model.ts'
import { categorySide, merchantKey, moneySide } from './rules.ts'
import { openingMoves, owedOn, payment } from './debtpay.ts'

export type Kind = 'weekly' | 'monthly'
const done = (db: DB): { weekly?: string; monthly?: string } => db.settings.get('reviews')?.value ?? {}

/** The later of the two dates: a monthly review covers that week too. */
export const lastReview = (db: DB) => [done(db).weekly, done(db).monthly].filter(Boolean).sort().at(-1) ?? null

export function reviewDue(db: DB, today: string): Kind | null {
  const first = live(db).at(-1)?.date
  if (!first) return null
  if (done(db).monthly?.slice(0, 7) !== today.slice(0, 7) && first.slice(0, 7) < today.slice(0, 7)) return 'monthly'
  return addDays(lastReview(db) ?? first, 7) <= today ? 'weekly' : null
}

export const finishOps = (db: DB, kind: Kind, today: string): Op[] =>
  [{ c: 'settings', id: 'reviews', v: { ...db.settings.get('reviews'), id: 'reviews', value: { ...done(db), [kind]: today } } }]

const live = (db: DB) => (list(db, 'txns') as Txn[]).filter((t) => !t.voided && !t.postings.some((p) => p.accountId === 'opening-balances'))
  .sort((a, b) => b.date.localeCompare(a.date))
const unnamed = (db: DB, t: Txn) => [UNCAT_IN, UNCAT_OUT].includes(categorySide(db, t)?.accountId ?? '')

export const uncategorised = (db: DB) => live(db).filter((t) => unnamed(db, t))

/**
 * Name one entry, and every other unnamed one from the same payee going the same way.
 * Naming a card or loan records it as a payment to that debt.
 */
export function categoriseOps(db: DB, txnId: string, categoryId: string): Op[] {
  const chosen = db.txns.get(txnId) as Txn
  const key = merchantKey(chosen.description), way = categorySide(db, chosen)?.accountId
  const same = uncategorised(db).filter((t) => t.id === txnId || (!!key && merchantKey(t.description) === key && categorySide(db, t)?.accountId === way))
  if (db.accounts.get(categoryId)?.kind === 'liability') {
    let owed = owedOn(db, categoryId)
    const paid: { debtId: string; date: string; principal: number }[] = []
    const ops: Op[] = same.filter((t) => (moneySide(db, t)?.amount ?? 0) < 0 && t.postings.length === 2).map((t) => {
      const side = moneySide(db, t)!
      const pay = payment(db, categoryId, side.amount, owed)
      owed -= pay.principal
      paid.push({ debtId: categoryId, date: t.date, principal: pay.principal })
      return { c: 'txns', id: t.id, v: { ...t, locked: true, postings: [side, ...pay.postings] } }
    })
    return [...ops, ...openingMoves(db, paid).map((m) => m.op)]
  }
  return same.map((t) => {
      const side = categorySide(db, t)
      return { c: 'txns', id: t.id, v: { ...t, locked: true, postings: t.postings.map((p) => (p === side ? { ...p, accountId: categoryId } : p)) } }
    })
}

export function sinceLast(db: DB, today: string) {
  const date = lastReview(db) ?? addDays(today, -7)
  const txns = live(db).filter((t) => t.date > date && t.date <= today)
  // Transfers move money between your own accounts, so they are in neither total.
  const amounts = txns.filter((t) => categorySide(db, t)).map((t) => moneySide(db, t)?.amount ?? 0)
  return { date, txns, out: amounts.filter((n) => n < 0).reduce((a, b) => a - b, 0), in: amounts.filter((n) => n > 0).reduce((a, b) => a + b, 0) }
}
