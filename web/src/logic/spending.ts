// What the household spends, how complete the records behind it are, and what
// changed. Every figure is worked out from recorded entries; nothing is filled in.
import { addDays, addMonths, dateText, dayGap, monthName } from '../data/format.ts'
import { list, UNCAT_OUT, type DB, type Txn } from '../data/model.ts'
import { facts, type Fact } from './analytics.ts'
import { differences } from './balances.ts'
import { merchantKey } from './rules.ts'

export type SpendClass = 'fixed' | 'essential' | 'lifestyle' | 'recurring' | 'irregular' | 'unexpected' | 'unclassified'
export const CLASSES: [SpendClass, string][] = [
  ['fixed', 'Fixed obligations'], ['essential', 'Variable essentials'], ['lifestyle', 'Lifestyle'], ['recurring', 'Recurring extras'],
  ['irregular', 'Planned irregular'], ['unexpected', 'Unexpected'], ['unclassified', 'Not yet classified'],
]
export const className = (c: SpendClass) => CLASSES.find((x) => x[0] === c)![1]

export type Row = Fact & { cls: SpendClass }
/** `verified` means every watched account was checked against a statement or balance covering the month. */
export type MonthState = { state: 'complete' | 'partial' | 'current' | 'none'; why: string; verified?: boolean }
export type Range = { from: string; to: string }
/** A figure is the sum over its ranges times a factor, so averages and totals read the same way. */
export type Side = { ranges: Range[]; factor: number }
export type Totals = {
  primary: number; supplemental: number; otherIncome: number; income: number
  /** Deposits nothing has identified; counted in income, never as regular pay. */
  unconfirmed: number
  /** Consumption before reimbursements: what categories and payees add up to. */
  gross: number
  /** Consumption, less reimbursements received. */
  spending: number
  reimbursed: number
  /** Spending without planned irregular and unexpected costs. */
  ordinary: number
  /** Loan principal paid: required, but not consumption. */
  principal: number
  /** Moved into savings, retirement or investment accounts, less what was moved back. */
  saved: number
  byClass: Record<SpendClass, number>
}

export type Ledger = ReturnType<typeof ledger>

const fixedCategories = new Set(['housing', 'insurance', 'interest'])
const SAVING = ['savings', 'retirement', 'investment']

/** A planned cost this entry looks like: same category, near its date and size. */
function plannedMatch(db: DB, f: Fact) {
  return list(db, 'planned').some((p) => {
    if (p.categoryId !== f.categoryId || !p.dueDate || Math.abs(f.amount - p.amount) > p.amount / 4) return false
    const due = p.yearly ? `${f.date.slice(0, 4)}${String(p.dueDate).slice(4)}` : String(p.dueDate)
    return Math.abs(dayGap(f.date, due)) <= 45
  })
}

const pad = (n: number) => String(n).padStart(2, '0')
/** A whole month, or its first days. Day 31 stands for the end of any month. */
export const monthRange = (month: string, throughDay = 31): Range => ({ from: `${month}-01`, to: `${month}-${pad(throughDay)}` })
export const inRanges = (date: string, ranges: Range[]) => ranges.some((r) => date >= r.from && date <= r.to)
const noTotals = (): Totals => ({ primary: 0, supplemental: 0, otherIncome: 0, income: 0, unconfirmed: 0, gross: 0, spending: 0, reimbursed: 0, ordinary: 0, principal: 0, saved: 0,
  byClass: { fixed: 0, essential: 0, lifestyle: 0, recurring: 0, irregular: 0, unexpected: 0, unclassified: 0 } })

export function sideTotals(l: Ledger, side: Side): Totals {
  const out = noTotals()
  const parts = side.ranges.map((r) => l.totalsIn(r))
  for (const k of Object.keys(out) as (keyof Totals)[]) if (k !== 'byClass') out[k] = Math.round(parts.reduce((n, p) => n + (p[k] as number), 0) * side.factor)
  for (const c of Object.keys(out.byClass) as SpendClass[]) out.byClass[c] = Math.round(parts.reduce((n, p) => n + p.byClass[c], 0) * side.factor)
  return out
}

export function ledger(db: DB, a: any, today: string) {
  const current = today.slice(0, 7)
  const bills = list(db, 'schedules').filter((s) => s.kind !== 'income')
    .map((s) => ({ key: merchantKey(s.name), categoryId: s.categoryId, amount: s.amount as number, variable: !!s.variable }))
  const names: string[] = a?.recurring?.map((r: any) => r.name) ?? []
  const planned = new Set(names.map(merchantKey))

  const classify = (f: Fact): SpendClass => {
    if (f.categoryId === UNCAT_OUT) return 'unclassified'
    const t = db.txns.get(f.txnId) as Txn
    const tags = f.tags.toLowerCase()
    if (/unexpected|emergency/.test(tags)) return 'unexpected'
    if (t.projectId || /\bplanned\b/.test(tags) || plannedMatch(db, f)) return 'irregular'
    const key = merchantKey(t.description)
    const bill = bills.find((b) => (b.key && b.key === key) || (b.categoryId === f.categoryId && Math.abs(f.amount - b.amount) <= b.amount / 10))
    if (bill) return bill.variable ? 'essential' : f.necessity === 'discretionary' ? 'recurring' : 'fixed'
    // Interest inside a loan payment is as fixed as the payment.
    if (f.categoryId === 'taxes' && t.postings.some((p) => db.accounts.get(p.accountId)?.subtype === 'loan')) return 'fixed'
    // Housing also holds furniture and repairs, which are only fixed when they repeat.
    if (fixedCategories.has(f.categoryId) && (f.categoryId !== 'housing' || planned.has(key))) return 'fixed'
    if (f.categoryId === 'subscriptions' || (f.necessity === 'discretionary' && planned.has(key))) return 'recurring'
    return f.necessity === 'essential' ? 'essential' : f.necessity === 'discretionary' ? 'lifestyle' : 'unclassified'
  }

  const rows: Row[] = facts(db, merchantKey, names).filter((f) => f.date <= today)
    .map((f) => ({ ...f, cls: f.flow === 'Spending' ? classify(f) : 'unclassified' as SpendClass }))

  // Money moved between own accounts: loan principal paid and money put by.
  const moves: { month: string; date: string; principal: number; saved: number; txnId: string }[] = []
  const seenBy = new Map<string, { months: Set<string>; first: string; dates: string[] }>()
  let firstDate = ''
  for (const t of list(db, 'txns') as Txn[]) {
    if (t.voided || t.date > today || t.postings.some((p) => p.accountId === 'opening-balances')) continue
    if (!firstDate || t.date < firstDate) firstDate = t.date
    let principal = 0, saved = 0
    const fromSpendable = t.postings.some((p) => p.amount < 0 && ['checking', 'cash'].includes(db.accounts.get(p.accountId)?.subtype))
    const toSpendable = t.postings.some((p) => p.amount > 0 && ['checking', 'cash'].includes(db.accounts.get(p.accountId)?.subtype))
    for (const p of t.postings) {
      const acct = db.accounts.get(p.accountId)
      if (!acct || (acct.kind !== 'asset' && acct.kind !== 'liability')) continue
      const s = seenBy.get(acct.id) ?? seenBy.set(acct.id, { months: new Set(), first: t.date, dates: [] }).get(acct.id)!
      s.months.add(t.date.slice(0, 7)); s.dates.push(t.date)
      if (t.date < s.first) s.first = t.date
      if (acct.subtype === 'loan' && p.amount > 0 && fromSpendable) principal += p.amount
      if (SAVING.includes(acct.subtype) && ((p.amount > 0 && fromSpendable) || (p.amount < 0 && toSpendable))) saved += p.amount
    }
    if (principal || saved) moves.push({ month: t.date.slice(0, 7), date: t.date, principal, saved, txnId: t.id })
  }

  const expected = new Set(list(db, 'expected').map((e) => `${e.accountId}|${e.month}`))
  // Bank and card accounts used in two or more months are expected to have entries each month.
  const watched = [...seenBy].map(([id, s]) => ({ account: db.accounts.get(id)!, ...s }))
    .filter((x) => !x.account.closed && ['checking', 'creditCard'].includes(x.account.subtype) && x.months.size >= 2)

  const statements = list(db, 'expected').map((e) => ({ id: String(e.accountId), date: String(e.date ?? `${e.month}-28`) }))
  const checks = Object.entries((db.settings.get('balanceChecks')?.value ?? {}) as Record<string, { date: string }>).map(([id, c]) => ({ id, date: c.date }))
  const off = differences(db)
  /** A statement closing late in the month or after it, or a balance checked after it that agreed. */
  const proven = (id: string, month: string) => !off.some((d) => d.id === id && d.date >= `${month}-01`)
    && (statements.some((s) => s.id === id && s.date >= `${month}-25` && s.date < `${addMonths(month, 2)}-01`) || checks.some((c) => c.id === id && c.date > `${month}-31`))

  const states = new Map<string, MonthState>()
  const state = (month: string): MonthState => {
    let s = states.get(month)
    if (s) return s
    s = ((): MonthState => {
      if (month === current) return { state: 'current', why: 'The month is not over.' }
      if (!firstDate || month < firstDate.slice(0, 7) || month > current || !rows.some((r) => r.month === month)) return { state: 'none', why: 'Nothing is recorded.' }
      if (month === firstDate.slice(0, 7) && firstDate.slice(8) > '07') return { state: 'partial', why: `Records start on the ${Number(firstDate.slice(8))}.` }
      for (const w of watched) {
        if (w.first.slice(0, 7) > month || expected.has(`${w.account.id}|${month}`)) continue
        const mine = w.dates.filter((d) => d.startsWith(month))
        if (!mine.length) return { state: 'partial', why: `${w.account.name} has nothing for this month.` }
        const last = mine.sort().at(-1)!
        // Early stop counts only for an account that usually runs to the end of the month.
        const endOf = new Map<string, number>()
        for (const d of w.dates) if (d < month) endOf.set(d.slice(0, 7), Math.max(endOf.get(d.slice(0, 7)) ?? 0, Number(d.slice(8))))
        const usually = [...endOf.values()].sort((a, b) => a - b)[Math.floor(endOf.size / 2)] ?? 0
        if (usually >= 20 && Number(last.slice(8)) < 20 && !w.dates.some((d) => d > `${month}-31`)) return { state: 'partial', why: `${w.account.name} stops on the ${Number(last.slice(8))}.` }
      }
      const differs = off.find((d) => d.date.startsWith(month) && watched.some((w) => w.account.id === d.id))
      if (differs) return { state: 'partial', why: `${differs.name} does not match its statement.` }
      const open = watched.filter((w) => w.first.slice(0, 7) <= month)
      return { state: 'complete', why: '', verified: open.length > 0 && open.every((w) => proven(w.account.id, month)) }
    })()
    states.set(month, s)
    return s
  }

  const months = firstDate ? (() => { const out: string[] = []; for (let m = firstDate.slice(0, 7); m <= current; m = addMonths(m, 1)) out.push(m); return out })() : []
  const complete = months.filter((m) => state(m).state === 'complete')

  const totalsIn = (range: Range): Totals => {
    const inside = (date: string) => date >= range.from && date <= range.to
    const t = noTotals()
    for (const r of rows) {
      if (!inside(r.date)) continue
      if (r.flow === 'Spending') {
        t.gross += r.amount; t.byClass[r.cls] += r.amount
        if (r.cls !== 'irregular' && r.cls !== 'unexpected') t.ordinary += r.amount
      } else if (r.incomeClass === 'reimbursement') t.reimbursed += r.amount
      else {
        t.income += r.amount
        if (r.incomeClass === 'supplemental') t.supplemental += r.amount
        else if (r.incomeClass === 'baseline') t.primary += r.amount
        else t.otherIncome += r.amount
        if (r.incomeClass === 'unconfirmed') t.unconfirmed += r.amount
      }
    }
    for (const m of moves) if (inside(m.date)) { t.principal += m.principal; t.saved += m.saved }
    t.spending = t.gross - t.reimbursed
    t.ordinary -= t.reimbursed
    return t
  }
  /** Totals for one month, or for part of it up to a day of the month. */
  const totals = (month: string, throughDay = 31) => totalsIn(monthRange(month, throughDay))

  /** Up to `n` complete months before one, newest last. */
  const before = (month: string, n: number) => complete.filter((m) => m < month).slice(-n)
  const lastComplete = complete.filter((m) => m < current).at(-1) ?? null

  return { db, today, current, firstDate, rows, months, complete, lastComplete, state, totals, totalsIn, before, moves }
}

export const average = (ns: number[]) => (ns.length ? Math.round(ns.reduce((a, b) => a + b, 0) / ns.length) : 0)

/** How the months compared read: "August to October 2026". */
export const monthsText = (months: string[]) => months.length === 0 ? 'no earlier month'
  : months.length === 1 ? monthName(months[0])
    : `${monthName(months[0]).replace(months[0].slice(0, 4) === months.at(-1)!.slice(0, 4) ? / \d{4}$/ : /$^/, '')} to ${monthName(months.at(-1)!)}`

export type Choice = 'now' | 'last' | '3m' | '6m' | 'ytd' | 'custom'
export const CHOICES: [Choice, string][] = [['now', 'This month to date'], ['last', 'Last month'], ['3m', 'Last 3 months'], ['6m', 'Last 6 months'], ['ytd', 'Year to date'], ['custom', 'Custom']]

/** The dates looked at, the dates they are compared with, and what qualifies either. */
export type Period = {
  choice: Choice; now: Range; current: Side; earlier: Side
  /** The last month the period reaches into. */
  month: string; through: number
  /** Months the comparison actually rests on. */
  against: string[]
  partial: boolean; label: string; againstLabel: string; why: string; verified: boolean
}

const ordinal = (d: number) => `${d}${[1, 21, 31].includes(d) ? 'st' : [2, 22].includes(d) ? 'nd' : [3, 23].includes(d) ? 'rd' : 'th'}`
const span = (from: string, n: number) => Array.from({ length: n }, (_, i) => addMonths(from, i))
const monthsOf = (r: Range) => { const out: string[] = []; for (let m = r.from.slice(0, 7); m <= r.to.slice(0, 7); m = addMonths(m, 1)) out.push(m); return out }

/** One calendar month. The month asked for is the month shown, complete or not. */
export function period(l: Ledger, month: string): Period {
  const partial = month === l.current
  const through = partial ? Number(l.today.slice(8)) : 31
  const against = partial ? l.before(month, 1) : l.before(month, 3)
  const state = l.state(month)
  const now = monthRange(month, through)
  return {
    choice: partial ? 'now' : 'last', now, month, through, against, partial,
    current: { ranges: [now], factor: 1 },
    earlier: { ranges: against.map((m) => monthRange(m, through)), factor: 1 / Math.max(1, against.length) },
    label: partial ? `${monthName(month)} to the ${ordinal(through)}` : monthName(month),
    againstLabel: !against.length ? 'no complete earlier month'
      : partial ? `the same days of ${monthName(against[0])}`
        : against.length === 1 ? monthName(against[0]) : `a usual month, ${monthsText(against)}`,
    why: state.state === 'complete' ? '' : state.why, verified: !!state.verified,
  }
}

const incomplete = (l: Ledger, months: string[]) => months.filter((m) => m !== l.current && l.state(m).state !== 'complete')
const gapText = (months: string[]) => (months.length ? `${months.map(monthName).join(', ')} ${months.length === 1 ? 'is' : 'are'} incomplete.` : '')

export function choosePeriod(l: Ledger, choice: Choice, custom?: Partial<Range>): Period {
  if (choice === 'now') return period(l, l.current)
  if (choice === 'last') return period(l, addMonths(l.current, -1))
  if (choice === '3m' || choice === '6m') {
    const n = choice === '3m' ? 3 : 6
    const months = span(addMonths(l.current, -n), n)
    const against = span(addMonths(months[0], -n), n).filter((m) => l.state(m).state === 'complete')
    const now = { from: `${months[0]}-01`, to: `${months.at(-1)}-31` }
    return {
      choice, now, month: months.at(-1)!, through: 31, against, partial: false,
      current: { ranges: [now], factor: 1 },
      earlier: { ranges: against.map((m) => monthRange(m)), factor: n / Math.max(1, against.length) },
      label: monthsText(months),
      againstLabel: !against.length ? 'no complete earlier months' : against.length === n ? monthsText(against) : `${n} months at the rate of ${against.map(monthName).join(', ')}`,
      why: gapText(incomplete(l, months)), verified: months.every((m) => l.state(m).verified),
    }
  }
  let from = choice === 'ytd' ? `${l.current.slice(0, 4)}-01-01` : custom?.from || `${l.current}-01`
  let to = choice === 'ytd' ? l.today : custom?.to || l.today
  if (from > to) [from, to] = [to, from]
  if (to > l.today) to = l.today
  if (from > to) from = to
  const now = { from, to }
  const year = (d: string) => `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`
  const days = dayGap(from, to) + 1
  const before = choice === 'ytd' ? { from: year(from), to: year(to) } : { from: addDays(from, -days), to: addDays(from, -1) }
  // Compared only when the records cover all of the earlier dates.
  const usable = !!l.firstDate && l.firstDate <= before.from && !incomplete(l, monthsOf(before)).length
  const months = monthsOf(now)
  const earlierGap = !usable ? 'The records do not cover the earlier dates, so nothing is compared.' : ''
  const label = choice === 'ytd' ? `${from.slice(0, 4)} to date` : `${dateText(from)} to ${dateText(to)}`
  return {
    choice, now, month: to.slice(0, 7), through: 31, against: usable ? monthsOf(before) : [], partial: to >= l.today,
    current: { ranges: [now], factor: 1 }, earlier: { ranges: usable ? [before] : [], factor: 1 },
    label, againstLabel: !usable ? 'no comparable earlier period' : choice === 'ytd' ? 'the same dates a year earlier' : `the ${days} days before`,
    why: [gapText(incomplete(l, months)), l.firstDate > from ? `Records start ${dateText(l.firstDate)}.` : '', earlierGap].filter(Boolean).join(' '),
    verified: months.every((m) => l.state(m).verified),
  }
}

export type Change = {
  key: string; now: number; usual: number; delta: number
  count: number; usualCount: number; size: number; usualSize: number
  driver: string; merchant: string; merchantDelta: number
}

export type Dim = 'category' | 'merchant' | 'cls' | 'member' | 'project' | 'recurring'

export const rowsIn = (l: Ledger, ranges: Range[]) => l.rows.filter((r) => r.flow === 'Spending' && inRanges(r.date, ranges))
export const pick = (l: Ledger, month: string, through = 31) => rowsIn(l, [monthRange(month, through)])

function tally(rows: Row[], dim: Dim) {
  const out = new Map<string, Row[]>()
  for (const r of rows) { const k = String(r[dim]); (out.get(k) ?? out.set(k, []).get(k)!).push(r) }
  return out
}

const sum = (rows: Row[]) => rows.reduce((n, r) => n + r.amount, 0)
const count = (rows: Row[]) => new Set(rows.map((r) => r.txnId)).size

/** What moved against the comparison, largest first, with what the records show about how. */
export function changes(l: Ledger, p: { current: Side; earlier: Side }, dim: Dim = 'category', keep: (r: Row) => boolean = () => true): Change[] {
  if (!p.earlier.ranges.length) return []
  const now = tally(rowsIn(l, p.current.ranges).filter(keep), dim)
  const earlier = p.earlier.ranges.map((range) => tally(rowsIn(l, [range]).filter(keep), dim))
  // Factors turn the sums into the figure being compared: a total, or a month's worth.
  const f = p.current.factor, g = p.earlier.factor
  const keys = new Set([...now.keys(), ...earlier.flatMap((e) => [...e.keys()])])
  return [...keys].map((key): Change => {
    const rows = now.get(key) ?? []
    const past = earlier.map((e) => e.get(key) ?? [])
    const total = Math.round(sum(rows) * f), usual = Math.round(past.reduce((x, r) => x + sum(r), 0) * g)
    const n = count(rows) * f, n0 = past.reduce((x, r) => x + count(r), 0) * g
    const a = n ? Math.round(total / n) : 0, a0 = n0 ? Math.round(usual / n0) : 0
    const delta = total - usual
    // Split the change into how often and how much each time.
    const often = (n - n0) * a0, bigger = n * (a - a0)
    const by = new Map<string, number>()
    for (const r of rows) by.set(r.merchant, (by.get(r.merchant) ?? 0) + r.amount * f)
    for (const part of past) for (const r of part) by.set(r.merchant, (by.get(r.merchant) ?? 0) - r.amount * g)
    const [merchant, moved] = [...by].sort((x, y) => (delta >= 0 ? y[1] - x[1] : x[1] - y[1]))[0] ?? ['', 0]
    const largest = rows.reduce((x, r) => Math.max(x, r.amount), 0)
    const driver = !delta ? ''
      : delta > 0 && largest >= delta * 0.6 && n0 > 0 && largest > a0 * 3 ? 'one large purchase accounts for most of it'
        : !usual ? 'nothing was spent here before'
          : !total ? 'nothing was spent here this time'
            : Math.abs(often) >= Math.abs(delta) * 0.6 ? `${delta > 0 ? 'more' : 'fewer'} purchases, rather than ${delta > 0 ? 'larger' : 'smaller'} ones, account for most of it`
              : Math.abs(bigger) >= Math.abs(delta) * 0.6 ? `${delta > 0 ? 'larger' : 'smaller'} purchases, rather than ${delta > 0 ? 'more' : 'fewer'} of them, account for most of it`
                : 'both the number and the size of purchases moved'
    return { key, now: total, usual, delta, count: n, usualCount: n0, size: a, usualSize: a0, driver, merchant, merchantDelta: Math.round(moved) }
  }).sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta))
}

/** Everyday habits: planned and unexpected costs left out. */
export const habitual = (r: Row) => r.cls !== 'irregular' && r.cls !== 'unexpected'

/** Worth mentioning: at least $50 and a tenth of the usual. */
export const notable = (c: Change) => Math.abs(c.delta) >= 5000 && Math.abs(c.delta) * 10 >= c.usual

export function breakdown(l: Ledger, p: Period, dim: Dim) {
  return [...tally(rowsIn(l, p.current.ranges), dim)].map(([key, rows]) => ({ key, value: sum(rows), count: count(rows) })).sort((a, b) => b.value - a.value)
}

/** The share of a period's spending that has no classification. */
export function unclassifiedShare(l: Ledger, month: string | Range) {
  const t = typeof month === 'string' ? l.totals(month) : l.totalsIn(month)
  return t.gross > 0 ? Math.max(0, t.byClass.unclassified) / t.gross : 0
}

/**
 * Regular income against ordinary outgoings (ordinary spending and loan
 * principal), averaged over up to three complete months.
 */
export function coverageByPrimary(l: Ledger, end = l.current) {
  const months = l.before(end, 3)
  if (!months.length) return null
  const t = months.map((m) => l.totals(m))
  const primary = average(t.map((x) => x.primary))
  const outgo = average(t.map((x) => x.ordinary + x.principal))
  const supplemental = average(t.map((x) => x.supplemental))
  const unconfirmed = average(t.map((x) => x.unconfirmed))
  if (primary <= 0 || outgo <= 0) return null
  const gap = Math.max(0, outgo - primary)
  return { months, primary, outgo, supplemental, unconfirmed, gap, bp: Math.round((primary * 10000) / outgo) }
}

/**
 * Beyond ordinary spending: the planning engine's month of regular pay (which also
 * takes planned costs and tax funding), then the goals' monthly amounts.
 */
export function obligations(a: any) {
  const m = a?.plan?.monthly
  const goalsNeed: number = (a?.plan?.chosen?.goals ?? []).reduce((n: number, g: any) => n + (g.requiredPerMonth ?? 0), 0)
  const full: number | null = m ? m.left : null
  return { full, goals: full === null ? null : full - goalsNeed - (m.invest ?? 0), goalsNeed: goalsNeed + (m?.invest ?? 0),
    irregular: (m?.irregular ?? 0) as number, taxShort: (a?.taxReserve?.totalGap ?? 0) as number }
}

/** Months with more pay dates than usual for a job: more income, not a raise. */
export function extraPayDates(l: Ledger, month: string): string[] {
  const jobs = list(l.db, 'jobs').filter((j) => ['weekly', 'biweekly'].includes(j.frequency))
  return jobs.flatMap((j) => {
    const by = new Map<string, number>()
    for (const r of l.rows) if (r.flow === 'Income' && r.employer === j.employer) by.set(r.month, (by.get(r.month) ?? 0) + 1)
    const others = [...by].filter(([m]) => m !== month).map(([, n]) => n).sort((a, b) => a - b)
    return others.length >= 2 && (by.get(month) ?? 0) > others[Math.floor(others.length / 2)] ? [String(j.employer)] : []
  })
}

/** Days between the newest entry in checking or cash and today; null with none. */
export function cashAge(db: DB, today: string) {
  let last = ''
  for (const t of list(db, 'txns') as Txn[]) if (!t.voided && t.date <= today && t.date > last && t.postings.some((p) => ['checking', 'cash'].includes(db.accounts.get(p.accountId)?.subtype))) last = t.date
  return last ? dayGap(last, today) : null
}

/** Planned costs and tax bills due within so many days, with what is held for each. */
export function upcomingCosts(db: DB, today: string, days = 90) {
  const end = addDays(today, days)
  const nextDue = (date: string, yearly: boolean) => {
    let d = date
    while (yearly && d && d < today) d = `${Number(d.slice(0, 4)) + 1}${d.slice(4)}`
    return d
  }
  return [
    ...list(db, 'planned').map((p) => ({ id: p.id, label: String(p.label), amount: Number(p.amount), date: nextDue(String(p.dueDate ?? ''), !!p.yearly),
      held: list(db, 'buckets').filter((b) => b.plannedCostId === p.id).reduce((n, b) => n + (b.allocated ?? 0), 0) as number | null })),
    ...list(db, 'taxItems').map((t) => ({ id: t.id, label: String(t.label), amount: t.amount - (t.paid ?? 0), date: String(t.dueDate ?? ''), held: null as number | null })),
  ].filter((x) => x.amount > 0 && x.date >= today && x.date <= end).sort((a, b) => a.date.localeCompare(b.date))
}

/**
 * Where income not spent went. Every entry balances, so what was retained equals
 * the change across the household's own accounts, with nothing left over.
 */
export function retainedMoves(l: Ledger, ranges: Range[]) {
  const by = new Map<string, number>()
  const txns = new Set<string>()
  const spent = new Set(l.rows.filter((r) => inRanges(r.date, ranges)).map((r) => r.txnId))
  for (const t of list(l.db, 'txns') as Txn[]) {
    // Opening balances and entries marked Transfer are outside income, spending and retained alike.
    if (t.voided || t.date > l.today || !inRanges(t.date, ranges) || t.postings.some((p) => p.accountId === 'opening-balances' || p.accountId === 'transfer')) continue
    for (const p of t.postings) {
      const acct = l.db.accounts.get(p.accountId)
      if (!acct || (acct.kind !== 'asset' && acct.kind !== 'liability')) continue
      const group = ['checking', 'cash'].includes(acct.subtype) ? 'cash' : SAVING.includes(acct.subtype) ? acct.subtype : acct.subtype === 'loan' ? 'loan' : acct.subtype === 'creditCard' ? 'card' : 'other'
      by.set(group, (by.get(group) ?? 0) + p.amount)
      // Shown as support: entries that moved money without being income or spending.
      if (!spent.has(t.id)) txns.add(t.id)
    }
  }
  const names: [string, string, string][] = [
    ['cash', 'Added to checking and cash', 'Taken from checking and cash'], ['savings', 'Moved into savings', 'Drawn from savings'],
    ['retirement', 'Moved into retirement accounts', 'Taken from retirement accounts'], ['investment', 'Invested', 'Sold from investments'],
    ['loan', 'Loan principal paid off', 'Added to loans'], ['card', 'Card balances paid down', 'Card balances grew'], ['other', 'Other accounts, up', 'Other accounts, down'],
  ]
  return { lines: names.flatMap(([k, up, down]) => { const v = by.get(k) ?? 0; return v ? [{ label: v > 0 ? up : down, value: v }] : [] }), transferIds: [...txns] }
}
