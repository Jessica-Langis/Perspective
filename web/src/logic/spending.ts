// What the household spends, how complete the records behind it are, and what
// changed. Every figure is worked out from recorded entries; nothing is filled in.
import { addDays, addMonths, dayGap, monthName } from '../data/format.ts'
import { list, UNCAT_OUT, type DB, type Txn } from '../data/model.ts'
import { facts, type Fact } from './analytics.ts'
import { merchantKey } from './rules.ts'

export type SpendClass = 'fixed' | 'essential' | 'lifestyle' | 'recurring' | 'irregular' | 'unexpected' | 'unclassified'
export const CLASSES: [SpendClass, string][] = [
  ['fixed', 'Fixed obligations'], ['essential', 'Variable essentials'], ['lifestyle', 'Lifestyle'], ['recurring', 'Recurring extras'],
  ['irregular', 'Planned irregular'], ['unexpected', 'Unexpected'], ['unclassified', 'Not yet classified'],
]
export const className = (c: SpendClass) => CLASSES.find((x) => x[0] === c)![1]

export type Row = Fact & { cls: SpendClass }
export type MonthState = { state: 'complete' | 'partial' | 'current' | 'none'; why: string }
export type Totals = {
  primary: number; supplemental: number; otherIncome: number; income: number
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
    if (fixedCategories.has(f.categoryId)) return 'fixed'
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
      return { state: 'complete', why: '' }
    })()
    states.set(month, s)
    return s
  }

  const months = firstDate ? (() => { const out: string[] = []; for (let m = firstDate.slice(0, 7); m <= current; m = addMonths(m, 1)) out.push(m); return out })() : []
  const complete = months.filter((m) => state(m).state === 'complete')

  /** Totals for one month, or for part of it up to a day of the month. */
  const totals = (month: string, throughDay = 31): Totals => {
    const inside = (date: string) => date.startsWith(month) && Number(date.slice(8)) <= throughDay
    const t: Totals = { primary: 0, supplemental: 0, otherIncome: 0, income: 0, spending: 0, reimbursed: 0, ordinary: 0, principal: 0, saved: 0,
      byClass: { fixed: 0, essential: 0, lifestyle: 0, recurring: 0, irregular: 0, unexpected: 0, unclassified: 0 } }
    for (const r of rows) {
      if (!inside(r.date)) continue
      if (r.flow === 'Spending') {
        t.spending += r.amount; t.byClass[r.cls] += r.amount
        if (r.cls !== 'irregular' && r.cls !== 'unexpected') t.ordinary += r.amount
      } else if (r.incomeClass === 'reimbursement') t.reimbursed += r.amount
      else {
        t.income += r.amount
        if (r.incomeClass === 'supplemental') t.supplemental += r.amount
        else if (r.incomeClass === 'baseline') t.primary += r.amount
        else t.otherIncome += r.amount
      }
    }
    for (const m of moves) if (inside(m.date)) { t.principal += m.principal; t.saved += m.saved }
    t.spending -= t.reimbursed
    t.ordinary -= t.reimbursed
    return t
  }

  /** Up to `n` complete months before one, newest last. */
  const before = (month: string, n: number) => complete.filter((m) => m < month).slice(-n)
  const lastComplete = complete.filter((m) => m < current).at(-1) ?? null

  return { db, today, current, rows, months, complete, lastComplete, state, totals, before, moves }
}

export const average = (ns: number[]) => (ns.length ? Math.round(ns.reduce((a, b) => a + b, 0) / ns.length) : 0)

/** How the months compared read: "August to October 2026". */
export const monthsText = (months: string[]) => months.length === 0 ? 'no earlier month'
  : months.length === 1 ? monthName(months[0])
    : `${monthName(months[0]).replace(months[0].slice(0, 4) === months.at(-1)!.slice(0, 4) ? / \d{4}$/ : /$^/, '')} to ${monthName(months.at(-1)!)}`

/** A period and what it is compared with. A month still running is compared up to the same day. */
export type Period = { month: string; through: number; against: string[]; partial: boolean; label: string; againstLabel: string; why: string }

export function period(l: Ledger, month: string): Period {
  const partial = month === l.current
  const through = partial ? Number(l.today.slice(8)) : 31
  const against = partial ? l.before(month, 1) : l.before(month, 3)
  const state = l.state(month)
  return {
    month, through, against, partial,
    label: partial ? `${monthName(month)} to the ${through}${[1, 21, 31].includes(through) ? 'st' : [2, 22].includes(through) ? 'nd' : [3, 23].includes(through) ? 'rd' : 'th'}` : monthName(month),
    againstLabel: !against.length ? 'no complete earlier month'
      : partial ? `the same days of ${monthName(against[0])}`
        : against.length === 1 ? monthName(against[0]) : `a usual month, ${monthsText(against)}`,
    why: state.state === 'complete' ? '' : state.why,
  }
}

export type Change = {
  key: string; now: number; usual: number; delta: number
  count: number; usualCount: number; size: number; usualSize: number
  driver: string; merchant: string; merchantDelta: number
}

export type Dim = 'category' | 'merchant' | 'cls'

export const pick = (l: Ledger, month: string, through = 31) => l.rows.filter((r) => r.flow === 'Spending' && r.month === month && Number(r.date.slice(8)) <= through)

function tally(rows: Row[], dim: Dim) {
  const out = new Map<string, Row[]>()
  for (const r of rows) { const k = String(r[dim]); (out.get(k) ?? out.set(k, []).get(k)!).push(r) }
  return out
}

const sum = (rows: Row[]) => rows.reduce((n, r) => n + r.amount, 0)
const count = (rows: Row[]) => new Set(rows.map((r) => r.txnId)).size

/** What moved against the comparison, largest first, with what the records show about how. */
export function changes(l: Ledger, p: Period, dim: Dim = 'category', keep: (r: Row) => boolean = () => true): Change[] {
  if (!p.against.length) return []
  const now = tally(pick(l, p.month, p.through).filter(keep), dim)
  const earlier = p.against.map((m) => tally(pick(l, m, p.through).filter(keep), dim))
  const keys = new Set([...now.keys(), ...earlier.flatMap((e) => [...e.keys()])])
  return [...keys].map((key): Change => {
    const rows = now.get(key) ?? []
    const past = earlier.map((e) => e.get(key) ?? [])
    const total = sum(rows), usual = average(past.map(sum))
    const n = count(rows), n0 = past.reduce((x, r) => x + count(r), 0) / past.length
    const a = n ? Math.round(total / n) : 0, a0 = n0 ? Math.round(usual / n0) : 0
    const delta = total - usual
    // Split the change into how often and how much each time.
    const often = (n - n0) * a0, bigger = n * (a - a0)
    const by = new Map<string, number>()
    for (const r of rows) by.set(r.merchant, (by.get(r.merchant) ?? 0) + r.amount)
    for (const month of past) for (const r of month) by.set(r.merchant, (by.get(r.merchant) ?? 0) - r.amount / past.length)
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
  return [...tally(pick(l, p.month, p.through), dim)].map(([key, rows]) => ({ key, value: sum(rows), count: count(rows) })).sort((a, b) => b.value - a.value)
}

/** The share of a period's spending that has no classification. */
export function unclassifiedShare(l: Ledger, month: string) {
  const t = l.totals(month)
  return t.spending > 0 ? Math.max(0, t.byClass.unclassified) / t.spending : 0
}

/**
 * Regular income against ordinary outgoings (ordinary spending and loan
 * principal), averaged over up to three complete months.
 */
export function coverageByPrimary(l: Ledger) {
  const months = l.before(l.current, 3)
  if (!months.length) return null
  const t = months.map((m) => l.totals(m))
  const primary = average(t.map((x) => x.primary))
  const outgo = average(t.map((x) => x.ordinary + x.principal))
  const supplemental = average(t.map((x) => x.supplemental))
  if (primary <= 0 || outgo <= 0) return null
  const gap = Math.max(0, outgo - primary)
  return { months, primary, outgo, supplemental, gap, bp: Math.round((primary * 10000) / outgo) }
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
