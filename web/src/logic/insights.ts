// Opportunities and risks with their evidence, and the monthly briefing. Every
// figure comes from the records or the engine; nothing is estimated beyond them.
import { list, UNCAT_IN, UNCAT_OUT, type DB, type Txn } from '../data/model.ts'
import { money, pct, addDays, addMonths, dayGap, monthName, dateText } from '../data/format.ts'
import { coverage } from './documents.ts'
import { extraPay, debtsBesides } from './home.ts'
import { categorySide, moneySide, merchantKey } from './rules.ts'
import { zeroChecks } from './entry.ts'
import { differences } from './balances.ts'
import { facts } from './analytics.ts'
import { listed, running, subscriptions, summary } from './subscriptions.ts'
import { habitual, ledger, period, type Ledger, type Period, type Row, type Side } from './spending.ts'
import { spendingFindings } from './findings.ts'

export type Drill = { kind: 'category' | 'merchant' | 'cls' | 'member' | 'project' | 'recurring' | 'income' | 'retained' | 'month' | 'txns'; key: string; month: string; finding?: string }
/** The dates and filter a finding was worked out from. */
export type Scope = { current: Side; earlier: Side; label: string; againstLabel: string; match: (r: Row) => boolean; note: string }
export type Kind = 'diagnostic' | 'predictive' | 'opportunity' | 'progress' | 'risk' | 'data'
export type Insight = {
  id: string; level: 'act' | 'watch' | 'idea' | 'data' | 'good'; title: string; why: string; action?: string
  impact?: number | null; basis?: string; evidence: string[][]; txnIds?: string[]; go?: string; signature: string
  category?: Kind; domain?: 'stability' | 'spending' | 'tax' | 'debt' | 'savings' | 'wealth' | 'data'
  /** What was compared. */
  period?: string
  timeframe?: 'once' | 'month' | 'year'
  confidence?: 'high' | 'moderate' | 'low'
  drill?: Drill; scope?: Scope; due?: string; persistent?: boolean
  /** Missing data that makes other findings unreliable. */
  blocking?: boolean
}

/** A one-off amount and a continuing one compare only as a month's worth of each. */
export function perMonth(i: Insight) {
  const n = Math.abs(i.impact ?? 0)
  const span = i.timeframe ?? (i.basis?.startsWith('a year') ? 'year' : i.basis === 'once' ? 'once' : 'month')
  return span === 'month' ? n : Math.round(n / 12)
}

const SUBS = 'money?tab=Subscriptions'
const BASE = { act: 400, watch: 250, idea: 150, good: 120, data: 100 }
const DOMAIN = { stability: 30, spending: 20, tax: 18, debt: 16, savings: 14, wealth: 6, data: 0 }

/** Higher comes first: severity, money a month, household priority, urgency, persistence and confidence. */
export function score(i: Insight, today: string) {
  return (i.blocking ? 360 : BASE[i.level])
    + Math.min(60, Math.round(15 * Math.log10(1 + perMonth(i) / 1000)))
    + DOMAIN[i.domain ?? 'spending']
    + (i.due && i.due <= addDays(today, 14) ? 25 : 0)
    + (i.persistent ? 12 : 0)
    - (i.confidence === 'low' ? 40 : i.confidence === 'moderate' ? 10 : 0)
}

export function buildInsights(db: DB, a: any, today: string, l: Ledger = ledger(db, a, today), p: Period = period(l, l.lastComplete ?? l.current)): Insight[] {
  const out: Insight[] = []
  const add = (i: Omit<Insight, 'signature'>) => out.push({ ...i, signature: `${i.impact ?? ''}|${i.title}` })

  for (const f of spendingFindings(db, l, today, p, a)) add(f)
  const told = new Set(out.map((i) => i.id))
  // Spending filed as planned or one-off is not a habit, so it is not something to cut back.
  const irregular = new Set(l.rows.filter((r) => r.flow === 'Spending' && !habitual(r)).map((r) => r.txnId))
  const oneOffIdea = (r: any) => {
    const rows: any[] = a.insights.opportunities?.find((o: any) => r.id === `spend-${o.title}`)?.rows ?? []
    const all = rows.reduce((n, x) => n + x.amount, 0)
    return all > 0 && rows.filter((x) => irregular.has(x.txnId)).reduce((n, x) => n + x.amount, 0) * 4 >= all
  }
  // The tax forecast can be withheld while amounts already entered as owed are short.
  if (a.taxReserve?.totalGap > 0 && !a.guidance.recommendations.some((r: any) => String(r.id).startsWith('tax-unfunded'))) add({ id: 'tax-short', level: 'act', category: 'risk', domain: 'tax',
    title: `The tax reserve is ${money(a.taxReserve.totalGap)} short`, why: `The reserve is ${money(a.taxReserve.totalGap)} below what is entered as owed. Saving ${money(a.taxReserve.requiredPerPaycheck)} a paycheck closes it.`,
    impact: a.taxReserve.totalGap, basis: 'once', timeframe: 'once', evidence: [], go: 'plan?tab=Taxes', confidence: 'high' })
  for (const r of a.guidance.recommendations.filter((r: any) => !oneOffIdea(r))) add({ id: r.id, level: r.tier === 1 ? 'act' : r.tier === 2 ? 'watch' : 'idea', title: r.title, why: r.rationale,
    ...about(String(r.id)), timeframe: String(r.impactBasis).startsWith('a year') ? 'year' : String(r.impactBasis).startsWith('a month') ? 'month' : 'once',
    action: r.action ?? undefined, impact: r.impact, txnIds: a.insights.opportunities?.find((o: any) => r.id === `spend-${o.title}`)?.rows.map((x: any) => x.txnId), basis: r.impactBasis, evidence: [...r.data.map((d: any) => [d.label, d.value]), ...(r.tradeoff ? [['Trade-off', r.tradeoff]] : [])], go: r.page })

  for (const c of (a.insights.creep ?? []).filter((c: any) => !told.has(`trend-${c.category}`))) add({ id: `creep-${c.category}`, level: 'watch', title: `${c.category} spending is rising`, why: `Compared ${c.compared}: ${money(c.before)} then, ${money(c.now)} now.`,
    impact: c.now - c.before, basis: 'a month more', evidence: [['Change', pct(c.changeBp)], ['Confidence', c.confidence]], txnIds: c.rows.map((x: any) => x.txnId) })
  // Spending already filed under a project was planned, so it is not unusual.
  const planned = (rows: any[]) => rows.length > 0 && rows.every((x) => db.txns.get(x.txnId)?.projectId)
  for (const n of (a.insights.anomalies ?? []).filter((x: any) => !planned(x.rows))) add({ id: `odd-${n.rows[0]?.txnId ?? n.title}`, level: 'watch', title: n.title, why: n.why, evidence: [['Amount', money(n.amount, true)], ['Usual', money(n.usual, true)]], txnIds: n.rows.map((x: any) => x.txnId) })

  for (const r of a.recurring) if (r.high > r.low && r.rows.length >= 3) {
    const amounts: number[] = r.rows.map((x: any) => x.amount)
    const last = amounts.at(-1)!
    // A step from one steady price to another stays news for three charges, not one.
    let k = amounts.length - 1
    while (k > 0 && amounts[k - 1] === last) k--
    const held = amounts.length - k
    const before = held > 1 && held <= 3 && k >= 2 && amounts[k - 1] === amounts[k - 2] ? amounts[k - 1] : amounts.at(-2)!
    if (last > before && last - before >= Math.max(100, before * 0.03)) add({ id: `price-${merchantKey(r.name)}`, level: 'idea', title: `${r.name} costs more than last time`, why: `It went from ${money(before, true)} to ${money(last, true)}.`,
      action: 'Check the plan or cancel if you no longer use it.', impact: (last - before) * (r.cadence === 'yearly' ? 1 : 12), basis: 'a year, at the new price', evidence: [['Last charged', r.lastDate]], txnIds: r.rows.map((x: any) => x.txnId) })
  }

  const charged = subscriptions(db, today)
  for (const s of charged) if (running(s) && s.cadence === 'yearly' && s.next && s.next >= today && s.next <= addDays(today, 45)) add({ id: `renews-${s.id}`, level: 'idea', category: 'predictive', domain: 'spending',
    title: `${s.name} is likely to renew about ${dateText(s.next, today)}`, why: `It charged ${money(s.amount, true)} a year before.`, action: 'Cancel before then if you no longer use it.', impact: s.amount, basis: 'once', due: s.next, evidence: [], txnIds: s.txnIds })
  const subs = summary(charged, listed(db))
  if (subs.count) add({ id: 'subs-total', level: 'idea', category: 'opportunity', domain: 'spending',
    title: `${subs.count} subscription${subs.count === 1 ? '' : 's'}: ${money(subs.monthly)} a month`, why: `${money(subs.yearly)} a year. The largest: ${subs.names.slice(0, 3).join(', ')}.`, impact: subs.yearly, basis: 'a year', evidence: [], go: SUBS })

  const recent = (list(db, 'txns') as Txn[]).filter((t) => !t.voided && t.date >= addDays(today, -60)).sort((x, y) => x.date.localeCompare(y.date))
  const seen = new Map<string, Txn>()
  for (const t of recent) {
    const side = moneySide(db, t)
    if (!side || side.amount >= 0 || !categorySide(db, t) || categorySide(db, t)!.accountId === 'transfer') continue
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

  for (const i of out) if (!i.category) Object.assign(i, about(i.id))
  return out.sort((x, y) => score(y, today) - score(x, today) || x.id.localeCompare(y.id))
}

/** What kind of finding an older identifier is, and about what. */
function about(id: string): { category: Kind; domain: NonNullable<Insight['domain']> } {
  const has = (p: string) => id === p || id.startsWith(`${p}-`)
  const of = (category: Kind, domain: NonNullable<Insight['domain']>) => ({ category, domain })
  if (['data', 'uncategorised', 'gap', 'zero', 'diff', 'review'].some(has)) return of('data', 'data')
  if (['spend', 'price'].some(has)) return of('opportunity', 'spending')
  if (['tax', 'safe-harbor', 'limit', 'near', 'match'].some(has)) return of('risk', 'tax')
  if (['deadline', 'strategy', 'allocation'].some(has)) return of('opportunity', 'debt')
  if (['deficit', 'buffer', 'goal'].some(has)) return of('risk', 'savings')
  if (has('concentration')) return of('risk', 'wealth')
  if (['cash-shortfall', 'safe-to-spend', 'monthly-shortfall', 'overdue'].some(has)) return of('risk', 'stability')
  return of('diagnostic', 'spending')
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
  // The same totals Home shows: reimbursements come off spending and are not income.
  const { state, totals } = ledger(db, a, today)
  const { income, spending: spend } = totals(month)
  for (const m of [month, prior]) { const s = state(m); if (s.state === 'partial') lines.push(`${monthName(m)} looks incomplete (${s.why.replace(/\.$/, '')}), so treat comparisons with care.`) }
  const change = (x: number, y: number) => (!before.length ? '' : x === y ? ` (the same as ${monthName(prior)})` : ` (${x > y ? 'up' : 'down'} ${money(Math.abs(x - y))} on ${monthName(prior)})`)
  lines.push(`Income was ${money(income)}${change(income, totals(prior).income)}.`)
  lines.push(`Spending was ${money(spend)}${change(spend, totals(prior).spending)}, leaving ${money(income - spend)}.`)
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
