// A payment towards a loan is money the household spends, so it is counted in full
// under what the loan is for, while the balance still goes down.
import { list, setting, UNCAT_OUT, type DB, type Op, type Txn } from '../data/model.ts'

/** What a loan can be for. "Financial" covers personal and other consumer loans. */
export const PURPOSES: [string, string][] = [['housing', 'Home'], ['transport', 'Vehicles'], ['student-loans', 'Student loans'], ['taxes', 'Personal or other']]
const KEY = 'loan-purposes'

/** What a loan is for: what the household said, else a linked asset or its name; '' when nothing says. */
export function loanCategory(db: DB, loanId: string) {
  const said = setting<Record<string, string>>(db, KEY, {})[loanId]
  if (said) return said
  const linked = list(db, 'assets').find((a) => a.liabilityId === loanId)?.class
  const name = String(db.accounts.get(loanId)?.name ?? '').toLowerCase()
  if (/student|studnt|sallie|nelnet|mohela|\badvs\b|aidvantage/.test(name)) return 'student-loans'
  if (linked === 'vehicle' || /\b(car|auto|vehicle|truck|boat|rv|motorcycle|trailer)\b/.test(name)) return 'transport'
  if (linked === 'property' || /\b(mortgage|mtg|heloc|house)\b|\bhome (equity|loan)\b/.test(name)) return 'housing'
  if (/\b(personal|consolidation|consumer)\b/.test(name)) return 'taxes'
  return ''
}

export const purposeOps = (db: DB, loanId: string, categoryId: string): Op[] =>
  [{ c: 'settings', id: KEY, v: { ...db.settings.get(KEY), id: KEY, value: { ...setting(db, KEY, {}), [loanId]: categoryId } } }]

/** Open loans nothing says the purpose of. */
export const unknownLoans = (db: DB) => list(db, 'accounts').filter((a) => a.kind === 'liability' && a.subtype === 'loan' && !a.closed && !loanCategory(db, a.id))

/** The principal paid from a bank account, with any interest charged in the same payment. */
export function loanPayment(db: DB, t: Txn) {
  const paid = t.postings.find((p) => p.amount > 0 && db.accounts.get(p.accountId)?.subtype === 'loan')
  if (!paid || !t.postings.some((p) => p.amount < 0 && db.accounts.get(p.accountId)?.kind === 'asset')) return null
  const categoryId = loanCategory(db, paid.accountId) || UNCAT_OUT
  if (!db.accounts.has(categoryId)) return null
  const interest = t.postings.filter((p) => p.accountId === 'taxes').reduce((n, p) => n + p.amount, 0)
  // With no rate on record the split is not known, only the total.
  const rated = !!db.debtTerms.get(paid.accountId)?.aprBp || interest > 0
  return { categoryId, principal: paid.amount, amount: paid.amount + interest, interest, rated }
}

/** The engine's budget, with loan payments moved to their category, A to Z. */
export function withLoans(db: DB, budget: any, month: string) {
  const shift = new Map<string, number>()
  const add = (id: string, n: number) => shift.set(id, (shift.get(id) ?? 0) + n)
  for (const t of list(db, 'txns') as Txn[]) {
    const loan = !t.voided && t.date.startsWith(month) ? loanPayment(db, t) : null
    if (loan) { add(loan.categoryId, loan.amount); add('taxes', -loan.interest) }
  }
  const lines = budget.lines.map((l: any) => {
    const n = shift.get(l.categoryId) ?? 0
    if (!n) return l
    const actual = l.actual + n
    return { ...l, actual, projected: l.projected + n, status: !l.target ? l.status : actual > l.target ? 'over' : l.status === 'over' ? 'ok' : l.status }
  }).sort((x: any, y: any) => String(x.name).localeCompare(String(y.name)))
  return { ...budget, lines, actualTotal: budget.actualTotal + [...shift.values()].reduce((a, b) => a + b, 0) }
}

/** Debt other than what the home and the vehicles are bought with. Cards always count. */
export const isConsumer = (db: DB, accountId: string) =>
  db.accounts.get(accountId)?.kind === 'liability' && (db.accounts.get(accountId)?.subtype !== 'loan' || !['housing', 'transport'].includes(loanCategory(db, accountId)))

/** Consumer debt owed at the end of a day, and whether any was on record by then. */
export function consumerDebt(db: DB, day: string) {
  let owed = 0, recorded = false
  for (const t of list(db, 'txns') as Txn[]) {
    if (t.voided || t.date > day) continue
    for (const p of t.postings) if (isConsumer(db, p.accountId)) { owed -= p.amount; recorded = true }
  }
  return { owed: Math.max(owed, 0), recorded }
}
