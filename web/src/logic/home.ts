// The figures on Home that are not already in the engine's answer.
import { addMonths, dayGap } from '../data/format.ts'
import { list, type DB } from '../data/model.ts'
import { facts } from './analytics.ts'
import { merchantKey } from './rules.ts'

/** Something has been entered that a net worth can be made of. */
export const hasWealth = (db: DB) => db.txns.size > 0 || db.valuations.size > 0

/** Spending is declared as targets, or two full months of it are on record. Before that, figures ahead are guesses. */
export function settled(db: DB, today: string) {
  if (db.targets.size) return true
  const now = today.slice(0, 7)
  const months = new Set(facts(db, merchantKey).filter((r) => r.flow === 'Spending' && r.month < now).map((r) => r.month))
  return months.size >= 2
}

/** A paystub's take-home, worked out from its lines when net is not entered. */
const takeHome = (p: any): number => p.net ?? p.gross - ['federalTax', 'socialSecurityTax', 'medicareTax', 'stateTax', 'waPaidLeave', 'waCares', 'traditional', 'roth', 'hsa', 'healthFsa', 'dependentCare', 'otherPretax', 'otherPosttax'].reduce((n, k) => n + (p[k] ?? 0), 0)

/**
 * Extra-job and bonus pay received in a month: deposits marked or recognised as
 * supplemental, and any such paystub that has no deposit. Each pay counts once.
 */
export function extraPay(db: DB, month: string) {
  const income = facts(db, merchantKey).filter((r) => r.flow === 'Income')
  let total = income.filter((r) => r.month === month && r.incomeClass === 'supplemental').reduce((n, r) => n + r.amount, 0)
  const used = new Set<string>()
  for (const p of list(db, 'paychecks')) {
    if (p.kind === 'summary' || String(p.payDate).slice(0, 7) !== month) continue
    if (p.kind !== 'bonus' && !db.jobs.get(p.jobId)?.supplemental) continue
    const net = takeHome(p)
    const deposit = income.find((r) => !used.has(r.txnId) && Math.abs(r.amount - net) <= net / 10 && Math.abs(dayGap(r.date, p.payDate)) <= 5)
    if (deposit) used.add(deposit.txnId)
    // A supplemental deposit is already in the total, or belongs to its own month.
    if (!deposit || deposit.incomeClass !== 'supplemental') total += net
  }
  return total
}

/**
 * The largest planned cost or tax bill due after `until` and within a year:
 * money that "free until next pay" does not yet hold back.
 */
export function largestLater(db: DB, until: string, today: string) {
  const end = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`
  const next = (date: string, yearly: boolean) => {
    let d = date
    while (yearly && d < today) d = `${Number(d.slice(0, 4)) + 1}${d.slice(4)}`
    return d
  }
  return [
    ...list(db, 'planned').map((p) => ({ label: String(p.label), amount: Number(p.amount), date: next(String(p.dueDate ?? ''), !!p.yearly) })),
    ...list(db, 'taxItems').map((t) => ({ label: String(t.label), amount: t.amount - (t.paid ?? 0), date: String(t.dueDate ?? '') })),
  ].filter((x) => x.amount > 0 && x.date > until && x.date <= end).sort((x, y) => y.amount - x.amount)[0] ?? null
}

/**
 * When the debts being paid down are cleared, leaving aside those paid only as
 * required (a mortgage, usually). Null when there are none of one kind, or one
 * of the others has no date.
 */
export function debtsBesides(plan: any): { date: string; kept: string } | null {
  const payoffs: any[] = plan.chosen.payoffs
  const kept = payoffs.filter((p) => p.excluded), rest = payoffs.filter((p) => !p.excluded)
  if (!kept.length || !rest.length || rest.some((p) => !p.date)) return null
  return { date: rest.map((p) => p.date as string).sort().at(-1)!, kept: kept.map((p) => p.name).join(', ') }
}

/** The biggest category changes between the last two full months. */
export function spendingChanges(db: DB, today: string) {
  const month = addMonths(today.slice(0, 7), -1), prior = addMonths(month, -1)
  const rows = facts(db, merchantKey).filter((r) => r.flow === 'Spending' && (r.month === month || r.month === prior))
  if (!rows.some((r) => r.month === month) || !rows.some((r) => r.month === prior)) return null
  const by = new Map<string, { name: string; now: number; before: number }>()
  for (const r of rows) {
    const c = by.get(r.category) ?? { name: r.category, now: 0, before: 0 }
    c[r.month === month ? 'now' : 'before'] += r.amount
    by.set(r.category, c)
  }
  const all = [...by.values()]
  // Reimbursements come off the totals, as on Home; they belong to no category.
  const repaid = (m: string) => facts(db, merchantKey).filter((r) => r.incomeClass === 'reimbursement' && r.month === m).reduce((n, r) => n + r.amount, 0)
  return { month, prior, total: all.reduce((n, c) => n + c.now, 0) - repaid(month), before: all.reduce((n, c) => n + c.before, 0) - repaid(prior),
    changes: all.filter((c) => c.now !== c.before).sort((a, b) => Math.abs(b.now - b.before) - Math.abs(a.now - a.before)).slice(0, 3) }
}

/** Regular pay against what is needed without extra jobs; null while either is unknown. */
export function coverage(a: any) {
  const baseline = a.budget.baseline
  if (baseline === null || !a.plan.spendingKnown) return null
  const required = a.plan.feasibility.spending + a.plan.feasibility.minimums + a.plan.taxFundingAlone
  return required ? { baseline, required, bp: Math.round((baseline * 10000) / required) } : null
}

/** Some checking or cash account has a balance or entries to forecast from. */
export const hasCash = (db: DB) => [...db.txns.values()].some((t: any) => !t.voided && t.postings.some((p: any) => ['checking', 'cash'].includes(db.accounts.get(p.accountId)?.subtype)))

/**
 * What has to be true before extra work is optional; null means unknown.
 * Nothing is met just because nothing has been entered about it.
 */
export function conditions(db: DB, a: any, money: (c: number | null) => string): [string, boolean | null, string][] {
  const p = a.plan, baseline = a.budget.baseline, c = coverage(a)
  const required = p.spendingKnown ? p.feasibility.spending + p.feasibility.minimums + p.taxFundingAlone : null
  const goalNeed = p.chosen.goals.filter((g: any) => g.allocated < g.target).reduce((n: number, g: any) => n + (g.requiredPerMonth ?? 0), 0)
  const monthly = p.spendingKnown ? p.feasibility.spending + p.feasibility.minimums : 0
  const known = hasWealth(db), goals = db.buckets.size > 0, owedTax = a.taxReserve.totalGap
  return [
    ['Regular pay covers ordinary spending, required payments and tax', c === null ? null : baseline >= required!, baseline === null ? 'Regular take-home unknown' : `${money(baseline)} against ${money(required)}`],
    ['Regular pay also funds dated savings goals', c === null || !goals ? null : baseline >= required! + goalNeed, goals ? `Goals need ${money(goalNeed)} a month` : 'No savings goals entered'],
    ['Emergency reserve covers three months', known && p.spendingKnown && monthly ? a.wealth.totals.liquid >= 3 * monthly : null, known && monthly ? `${(a.wealth.totals.liquid / monthly).toFixed(1)} months of liquid money` : 'Needs balances and usual spending'],
    ['Tax reserve covers what is entered as owed', owedTax ? false : db.taxItems.size ? true : null, owedTax ? `${money(owedTax)} short` : db.taxItems.size ? 'Covered' : 'No tax amounts entered'],
    ['No debt costing more than 8%', !known || p.debts.some((d: any) => !d.terms) ? null : !p.debts.some((d: any) => !d.terms.payInFull && d.terms.aprBp > 800), known ? 'High-rate debt first' : 'No balances entered'],
  ]
}
