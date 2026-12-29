// Opportunities and risks with their evidence, and the monthly briefing. Every
// figure comes from the records or the engine; nothing is estimated beyond them.
import { list, UNCAT_IN, UNCAT_OUT, type DB, type Txn } from '../data/model.ts'
import { money, pct, addDays, addMonths, dayGap, monthName } from '../data/format.ts'
import { coverage } from './documents.ts'
import { extraPay, debtsBesides } from './home.ts'
import { categorySide, moneySide, merchantKey } from './rules.ts'
import { zeroChecks } from './entry.ts'
import { differences } from './balances.ts'
import { facts, measure } from './analytics.ts'

export type Insight = {
  id: string; level: 'act' | 'watch' | 'idea' | 'data'; title: string; why: string; action?: string
  impact?: number | null; basis?: string; evidence: string[][]; txnIds?: string[]; go?: string; signature: string
}

export function buildInsights(db: DB, a: any, today: string): Insight[] {
  const out: Insight[] = []
  const add = (i: Omit<Insight, 'signature'>) => out.push({ ...i, signature: `${i.impact ?? ''}|${i.title}` })

  for (const r of a.guidance.recommendations) add({ id: r.id, level: r.tier === 1 ? 'act' : r.tier === 2 ? 'watch' : 'idea', title: r.title, why: r.rationale,
    action: r.action ?? undefined, impact: r.impact, txnIds: a.insights.opportunities?.find((o: any) => r.id === `spend-${o.title}`)?.rows.map((x: any) => x.txnId), basis: r.impactBasis, evidence: [...r.data.map((d: any) => [d.label, d.value]), ...(r.tradeoff ? [['Trade-off', r.tradeoff]] : [])], go: r.page })

  for (const c of a.insights.creep ?? []) add({ id: `creep-${c.category}`, level: 'watch', title: `${c.category} spending is rising`, why: `Compared ${c.compared}: ${money(c.before)} then, ${money(c.now)} now.`,
    impact: c.now - c.before, basis: 'a month more', evidence: [['Change', pct(c.changeBp)], ['Confidence', c.confidence]], txnIds: c.rows.map((x: any) => x.txnId) })
  // Spending already filed under a project was planned, so it is not unusual.
  const planned = (rows: any[]) => rows.length > 0 && rows.every((x) => db.txns.get(x.txnId)?.projectId)
  for (const n of (a.insights.anomalies ?? []).filter((x: any) => !planned(x.rows))) add({ id: `odd-${n.rows[0]?.txnId ?? n.title}`, level: 'watch', title: n.title, why: n.why, evidence: [['Amount', money(n.amount, true)], ['Usual', money(n.usual, true)]], txnIds: n.rows.map((x: any) => x.txnId) })

  for (const r of a.recurring) if (r.high > r.low && r.rows.length >= 3) {
    const last = r.rows.at(-1).amount, before = r.rows.at(-2).amount
    if (last > before && last - before >= Math.max(100, before * 0.03)) add({ id: `price-${merchantKey(r.name)}`, level: 'idea', title: `${r.name} costs more than last time`, why: `It went from ${money(before, true)} to ${money(last, true)}.`,
      action: 'Check the plan or cancel if you no longer use it.', impact: (last - before) * (r.cadence === 'yearly' ? 1 : 12), basis: 'a year, at the new price', evidence: [['Last charged', r.lastDate]], txnIds: r.rows.map((x: any) => x.txnId) })
  }

  const recent = (list(db, 'txns') as Txn[]).filter((t) => !t.voided && t.date >= addDays(today, -60)).sort((x, y) => x.date.localeCompare(y.date))
  const seen = new Map<string, Txn>()
  for (const t of recent) {
    const side = moneySide(db, t)
    if (!side || side.amount >= 0 || !categorySide(db, t)) continue
    const key = `${side.accountId}|${side.amount}|${merchantKey(t.description)}`
    const other = seen.get(key)
    if (other && dayGap(other.date, t.date) <= 1) add({ id: `dup-${t.id}`, level: 'act', title: `Possible double charge: ${t.description}`, why: `The same amount appears on ${other.date} and ${t.date}.`,
      action: 'Check the statement; dispute it if you bought only once.', impact: -side.amount, basis: 'once', evidence: [['Amount', money(-side.amount, true)]], txnIds: [other.id, t.id] })
    seen.set(key, t)
  }

  const uncategorised = recent.filter((t) => [UNCAT_IN, UNCAT_OUT].includes(categorySide(db, t)?.accountId ?? ''))
  if (uncategorised.length) add({ id: 'uncategorised', level: 'data', title: `${uncategorised.length} recent transactions have no category`, why: 'Budgets and trends leave them unexplained until sorted.', evidence: [], txnIds: uncategorised.map((t) => t.id), go: 'money' })
  for (const c of coverage(db, today)) {
    const missing = c.missing.filter((m) => m < today.slice(0, 7))
    if (missing.length) add({ id: `gap-${c.account.id}`, level: 'data', title: `${c.account.name} is missing ${missing.length} month${missing.length > 1 ? 's' : ''}`, why: `Nothing recorded for ${missing.map(monthName).join(', ')}.`, evidence: [], go: 'documents' })
  }
  for (const title of zeroChecks(db)) add({ id: `zero-${title}`, level: 'data', title, why: 'Blank fields used to be saved as zero. If this is not really zero, correct it under Plan.', evidence: [] })
  for (const d of differences(db)) add({ id: `diff-${d.id}`, level: 'data', title: `${d.name} does not match its statement`, why: `On ${d.date} the statement and your records differ by ${money(Math.abs(d.difference), true)}.`,
    action: 'Import the missing transactions under Documents, or update the balance again and add an adjustment.', evidence: [], go: 'documents' })
  const review = list(db, 'documents').filter((d) => ['review', 'pending', 'waiting', 'failed'].includes(d.status)).length
  if (review) add({ id: 'review', level: 'data', title: `${review} document${review > 1 ? 's' : ''} waiting for you`, why: 'Their figures are not in your records yet.', evidence: [], go: 'documents' })

  const order = { act: 0, watch: 1, idea: 2, data: 3 }
  return out.sort((x, y) => order[x.level] - order[y.level] || (y.impact ?? 0) - (x.impact ?? 0))
}

/** Dismissed insights stay away until their figures materially change. */
export const visible = (db: DB, all: Insight[], today: string) => all.filter((i) => {
  const s = db.insightStates.get(safeId(i.id))
  return !s || (s.until && s.until <= today) || (s.signature !== i.signature && Math.abs((i.impact ?? 0) - (s.impact ?? 0)) > Math.abs(s.impact ?? 0) * 0.25)
})
export const safeId = (s: string) => s.replace(/[^\w|.:-]+/g, '-').slice(0, 120)

export function briefing(db: DB, a: any, today: string): { title: string; lines: string[] } {
  const month = addMonths(today.slice(0, 7), -1)
  const prior = addMonths(month, -1)
  const rows = facts(db, merchantKey)
  const of = (m: string) => rows.filter((r) => r.month === m)
  const now = of(month), before = of(prior)
  const lines: string[] = []
  if (!now.length) return { title: `Briefing for ${monthName(month)}`, lines: ['Nothing is recorded for last month yet. Add its statements under Documents.'] }
  const income = measure(now, 'income')!, spend = measure(now, 'spending')!
  const change = (x: number, y: number) => (!before.length ? '' : x === y ? ` (the same as ${monthName(prior)})` : ` (${x > y ? 'up' : 'down'} ${money(Math.abs(x - y))} on ${monthName(prior)})`)
  lines.push(`Income was ${money(income)}${change(income, measure(before, 'income')!)}.`)
  lines.push(`Spending was ${money(spend)}${change(spend, measure(before, 'spending')!)}, leaving ${money(income - spend)}.`)
  if (a.budget.baseline) {
    lines.push(`Spending used ${pct(Math.round((spend * 10000) / a.budget.baseline))} of baseline take-home (${money(a.budget.baseline)}).`)
    const extra = extraPay(db, month)
    if (extra > 0) {
      const relied = Math.max(0, spend - a.budget.baseline)
      lines.push(`Supplemental pay was ${money(extra)}; ${relied ? `${money(Math.min(relied, extra))} of it went to ordinary spending` : 'none of it was needed for ordinary spending'}.`)
    }
  } else lines.push('Baseline take-home is unknown, so dependence on extra work cannot be judged yet.')
  lines.push(`Net worth is ${money(a.wealth.totals.net)}; debts are ${money(a.plan.totalDebt)}.`)
  const besides = debtsBesides(a.plan)
  if (a.plan.chosen.debtFree) lines.push(besides ? `On the current plan, debts other than ${besides.kept} are cleared by ${besides.date}, and everything by ${a.plan.chosen.debtFree}.` : `On the current plan, debts are cleared by ${a.plan.chosen.debtFree}.`)
  const reserve = a.taxReserve
  if (reserve.totalGap > 0) lines.push(`The tax reserve is ${money(reserve.totalGap)} short of what is entered as owed.`)
  const soon = a.cash.events.filter((e: any) => e.amount < 0 && e.date >= today && e.date <= addDays(today, 30))
  if (soon.length) lines.push(`${soon.length} payments totalling ${money(-soon.reduce((n: number, e: any) => n + e.amount, 0))} fall due in the next 30 days.`)
  if (a.dataGaps.length) lines.push(`Read with care: ${a.dataGaps.join('; ')}.`)
  return { title: `Briefing for ${monthName(month)}`, lines: [...new Set(lines)] }
}
