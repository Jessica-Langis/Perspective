// Quick add: amount and payee are typed, the rest comes from the last time.
import { list, UNCAT_IN, UNCAT_OUT, type DB, type Txn } from '../data/model.ts'
import { categorySide, merchantKey, moneySide, suggest } from './rules.ts'

export type Quick = { payee: string; amount: number | null; direction: string; date: string; accountId?: string; categoryId?: string }

const history = (db: DB) => (list(db, 'txns') as Txn[]).filter((t) => !t.voided && !t.postings.some((p) => p.accountId === 'opening-balances'))
  .sort((a, b) => b.date.localeCompare(a.date))
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase() || (!!merchantKey(a) && merchantKey(a) === merchantKey(b))
const open = (db: DB, id?: string) => !!id && db.accounts.has(id) && !db.accounts.get(id)!.closed

/** Past payees, latest first. */
export const payees = (db: DB) => [...new Set(history(db).map((t) => t.description))].slice(0, 200)

export function quickDefaults(db: DB, payee: string, direction: string) {
  const out = direction === 'out'
  const all = history(db)
  const before = payee.trim() ? all.find((t) => same(t.description, payee) && (moneySide(db, t)?.amount ?? 0) < 0 === out) : undefined
  const used = (before ? [before] : all).map((t) => moneySide(db, t)?.accountId).find((id) => open(db, id))
  const accountId = used ?? list(db, 'accounts').find((x) => x.subtype === 'checking' && !x.closed)?.id ?? list(db, 'accounts').find((x) => x.kind === 'asset' && !x.closed)?.id ?? ''
  const uncategorised = out ? UNCAT_OUT : 'pay'
  const guess = payee.trim() ? suggest(db, { id: '', date: '', description: payee, postings: [{ accountId, amount: out ? -1 : 1 }] } as Txn) : null
  if (guess?.rule && open(db, guess.categoryId)) return { accountId, categoryId: guess.categoryId, why: guess.why }
  const last = before && categorySide(db, before)?.accountId
  if (last && last !== uncategorised && open(db, last)) return { accountId, categoryId: last, why: `As on ${before!.date}` }
  return { accountId, categoryId: uncategorised, why: before ? 'Not categorised last time' : 'New payee' }
}

export function quickTxn(db: DB, q: Quick, id: string): Txn {
  const payee = q.payee.trim()
  if (!payee) throw new Error('Say who was paid, or who paid you.')
  if (!q.amount) throw new Error('Enter an amount.')
  const found = quickDefaults(db, payee, q.direction)
  const accountId = q.accountId || found.accountId
  if (!accountId) throw new Error('Add an account under Money first.')
  const categoryId = q.categoryId || found.categoryId
  const amount = q.direction === 'out' ? -Math.abs(q.amount) : Math.abs(q.amount)
  return { id, date: q.date, description: payee, locked: ![UNCAT_IN, UNCAT_OUT, 'pay'].includes(categoryId), postings: [{ accountId, amount }, { accountId: categoryId, amount: -amount, tags: [] }] } as Txn
}
