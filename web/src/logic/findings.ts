// Spending, income and progress findings, in the same shape as every other
// insight. Each says what it compared, what supports it and how sure it can be.
import { addDays, addMonths, money, monthName, pct, dateText } from '../data/format.ts'
import { list, type DB } from '../data/model.ts'
import { targetNow } from './targets.ts'
import { intentions, progress } from './intentions.ts'
import type { Insight } from './insights.ts'
import {
  average, changes, coverageByPrimary, extraPayDates, habitual, monthRange, monthsText, notable, obligations, period, pick, rowsIn, unclassifiedShare, upcomingCosts,
  type Ledger, type Period, type Row,
} from './spending.ts'

type New = Omit<Insight, 'signature'>

const ids = (rows: Row[]) => [...new Set(rows.map((r) => r.txnId))]
const essentialLike = (r: Row) => r.cls === 'essential' || r.cls === 'fixed'

const HABITS = 'Planned irregular and unexpected costs are left out.'
const choiceRow = (r: Row) => r.cls === 'lifestyle' || r.cls === 'recurring'
const months = (ms: string[]) => ({ ranges: ms.map((m) => monthRange(m)), factor: 1 / Math.max(1, ms.length) })

/**
 * Findings about the chosen period, and longer patterns ending with it. Each
 * carries the dates and filter it was worked out from, so what is opened matches.
 */
export function spendingFindings(db: DB, l: Ledger, today: string, p: Period, a: any): New[] {
  const out: New[] = []
  const unsure = unclassifiedShare(l, p.now) > 0.1
  const sure = (count: number, checked = p.verified): 'high' | 'moderate' | 'low' => (unsure || count < 2 ? 'low' : count < 3 || !checked ? 'moderate' : 'high')
  const qualified = p.why ? ` ${p.why}` : ''
  const rows0 = rowsIn(l, [p.now])
  const scope = (match: (r: Row) => boolean, note = '', compare = true) => ({ current: p.current, earlier: compare ? p.earlier : { ranges: [], factor: 1 }, label: p.label, againstLabel: p.againstLabel, match, note })
  const when = `${p.label} against ${p.againstLabel}`
  const span = p.choice === 'last' || p.choice === 'now' ? 'in the month' : 'in the period'

  if (rows0.length) {
    const moved = changes(l, p, 'category', habitual).filter(notable)
    for (const c of moved.slice(0, 4)) {
      const rows = rows0.filter((r) => r.category === c.key && habitual(r))
      const up = c.delta > 0
      const essential = rows.length > 0 && rows.every(essentialLike)
      out.push({
        id: `change-${c.key}`, level: up ? 'watch' : 'good', category: up ? 'diagnostic' : 'progress', domain: 'spending',
        title: `${c.key} was ${money(Math.abs(c.delta))} ${up ? 'above' : 'below'} usual`,
        why: `${money(c.now)} in ${p.label}, against ${money(c.usual)} in ${p.againstLabel}: ${c.driver}.${essential ? ' It is an essential cost, so some of this may not be a choice.' : ''}${qualified}`,
        impact: Math.abs(c.delta), basis: span, timeframe: 'once', period: when, confidence: p.why ? 'low' : sure(p.against.length + (p.choice === 'last' ? 0 : 1)),
        evidence: [['Purchases', `${c.count}, usually ${Math.round(c.usualCount * 10) / 10}`], ['Typical purchase', `${money(c.size)}, usually ${money(c.usualSize)}`], ...(c.merchant && c.merchantDelta ? [['Most of the move', `${c.merchant} ${c.merchantDelta > 0 ? '+' : '−'}${money(Math.abs(c.merchantDelta))}`]] : [])],
        txnIds: ids(rows), drill: { kind: 'category', key: c.key, month: p.month }, scope: scope((r) => r.category === c.key && habitual(r), HABITS),
      })
    }

    // Down in one place while up in another, among choices. No cause is claimed.
    const choices = changes(l, p, 'category', (r) => choiceRow(r) || (habitual(r) && r.categoryId === 'groceries'))
    const down = choices.filter((c) => c.delta <= -10000).sort((a, b) => a.delta - b.delta)[0]
    const rose = choices.filter((c) => c.delta >= 10000).sort((a, b) => b.delta - a.delta)[0]
    if (down && rose && rose.delta >= -down.delta / 2) out.push({
      id: `swap-${down.key}-${rose.key}`, level: 'watch', category: 'diagnostic', domain: 'spending',
      title: `${down.key} fell while ${rose.key} rose`,
      why: `${down.key} was ${money(-down.delta)} below usual and ${rose.key} ${money(rose.delta)} above it over the same dates, so ${rose.delta >= -down.delta ? 'the saving did not reach your total' : `together they are only ${money(-down.delta - rose.delta)} lower`}.${qualified}`,
      impact: Math.min(rose.delta, -down.delta), basis: span, timeframe: 'once', period: when, confidence: p.why ? 'low' : sure(p.against.length),
      evidence: [[down.key, `−${money(-down.delta)}`], [rose.key, `+${money(rose.delta)}`]], drill: { kind: 'category', key: rose.key, month: p.month }, txnIds: [],
      scope: scope((r) => habitual(r) && (r.category === down.key || r.category === rose.key), 'Everyday spending in these two categories only.'),
    })

    // Small rises in things that repeat add up, so they are shown together.
    const creeping = p.partial ? [] : changes(l, p, 'merchant', (r) => r.cls === 'recurring').filter((c) => c.delta >= 300)
    const creep = creeping.reduce((n, c) => n + c.delta, 0)
    if (creeping.length >= 2 && creep >= 2000) out.push({
      id: `creep-${p.month}`, level: 'watch', category: 'diagnostic', domain: 'spending',
      title: `Recurring extras rose ${money(creep)} across ${creeping.length} payees`,
      why: `In ${p.label}, against ${p.againstLabel}.${qualified}`, impact: creep, basis: span, timeframe: 'once', period: when, confidence: p.why ? 'low' : sure(p.against.length),
      evidence: creeping.slice(0, 5).map((c) => [c.key, `+${money(c.delta)}`]), txnIds: ids(rows0.filter((r) => r.cls === 'recurring' && creeping.some((c) => c.key === r.merchant))),
      scope: scope((r) => r.cls === 'recurring', 'Recurring extras only.'),
    })

    const t = l.totalsIn(p.now)
    const irregular = t.byClass.irregular + t.byClass.unexpected
    if (irregular >= 30000 && irregular * 100 >= t.gross * 10) {
      const rows = rows0.filter((r) => !habitual(r))
      out.push({
        id: `irregular-${p.month}`, level: 'idea', category: 'diagnostic', domain: 'spending',
        title: `${money(irregular)} of ${p.label} was planned or one-off`,
        why: `Without it, spending was ${money(t.spending - irregular)}. It counts in the total but not in your everyday habits.`,
        impact: irregular, basis: 'once', timeframe: 'once', period: p.label, confidence: 'high',
        evidence: rows.slice(0, 5).map((r) => [r.merchant, money(r.amount)]), txnIds: ids(rows), drill: { kind: 'cls', key: 'irregular', month: p.month },
        scope: scope((r) => !habitual(r), 'Only planned irregular and unexpected costs.', false),
      })
    }

    // A payee that takes a large part of everyday choices.
    const open0 = (r: Row) => choiceRow(r) || r.categoryId === 'groceries'
    const open = rows0.filter(open0)
    const total = open.reduce((n, r) => n + r.amount, 0)
    const by = new Map<string, Row[]>()
    for (const r of open) (by.get(r.merchant) ?? by.set(r.merchant, []).get(r.merchant)!).push(r)
    const [name, rows] = [...by].sort((a, b) => b[1].reduce((n, r) => n + r.amount, 0) - a[1].reduce((n, r) => n + r.amount, 0))[0] ?? ['', []]
    const top = rows.reduce((n, r) => n + r.amount, 0)
    if (top >= 20000 && by.size > 3 && top * 100 >= total * 30) out.push({
      id: `concentration-merchant-${name}`, level: 'idea', category: 'opportunity', domain: 'spending',
      title: `${name} takes ${pct(Math.round((top / total) * 100) * 100)} of everyday choices`,
      why: `${money(top)} of ${money(total)} in ${p.label} on groceries and choices went to one payee. A change there moves the total most.`,
      impact: top, basis: span, timeframe: 'once', period: p.label, confidence: 'high',
      evidence: [['Purchases', String(rows.length)]], txnIds: ids(rows), drill: { kind: 'merchant', key: name, month: p.month },
      scope: scope((r) => r.merchant === name && open0(r), 'Groceries and choices only.'),
    })
  }

  // Longer patterns end with the chosen period. Three months against the three before them.
  const end = p.month === l.current ? l.current : addMonths(p.month, 1)
  const six = l.before(end, 6)
  const longer = (ms: string[], was: string[], match: (r: Row) => boolean, note: string) => ({ current: months(ms), earlier: months(was), label: `${monthsText(ms)}, a month`, againstLabel: `a month over ${monthsText(was)}`, match, note })
  const checked = six.every((m) => l.state(m).verified)
  if (six.length === 6) {
    const recent = six.slice(3), prior = six.slice(0, 3)
    const value = (m: string, key: string) => pick(l, m).filter((r) => r.category === key && habitual(r)).reduce((n, r) => n + r.amount, 0)
    const keys = new Set(six.flatMap((m) => pick(l, m).map((r) => r.category)))
    for (const key of keys) {
      const was = average(prior.map((m) => value(m, key))), is = average(recent.map((m) => value(m, key)))
      const delta = is - was
      if (was <= 0 || Math.abs(delta) < 5000 || Math.abs(delta) * 100 < was * 15) continue
      if (recent.filter((m) => (delta > 0 ? value(m, key) > was : value(m, key) < was)).length < 2) continue
      const rows = recent.flatMap((m) => pick(l, m).filter((r) => r.category === key && habitual(r)))
      out.push({
        id: `trend-${key}`, level: delta > 0 ? 'watch' : 'good', category: delta > 0 ? 'diagnostic' : 'progress', domain: 'spending', persistent: true,
        title: `${key} has stayed ${delta > 0 ? 'higher' : 'lower'} for three months`,
        why: `${money(is)} a month over ${monthsText(recent)}, against ${money(was)} over ${monthsText(prior)}.`,
        impact: Math.abs(delta), basis: 'a month', timeframe: 'month', period: `${monthsText(recent)} against ${monthsText(prior)}`, confidence: sure(3, checked),
        evidence: [['Change', pct(Math.round((delta * 100) / was) * 100)]], txnIds: ids(rows), drill: { kind: 'category', key, month: recent[2] },
        scope: longer(recent, prior, (r) => r.category === key && habitual(r), HABITS),
      })
    }
    // Choices growing faster than income.
    const choice = (ms: string[]) => average(ms.map((m) => { const t = l.totals(m); return t.byClass.lifestyle + t.byClass.recurring }))
    const income = (ms: string[]) => average(ms.map((m) => l.totals(m).income))
    const [c0, c1, i0, i1] = [choice(prior), choice(recent), income(prior), income(recent)]
    if (c0 > 0 && i0 > 0 && c1 - c0 >= 10000 && (c1 - c0) / c0 >= 0.1 && (c1 - c0) / c0 - (i1 - i0) / i0 >= 0.05) out.push({
      id: 'lifestyle-inflation', level: 'watch', category: 'diagnostic', domain: 'spending', persistent: true,
      title: 'Choices are growing faster than income',
      why: `Lifestyle and recurring extras went from ${money(c0)} to ${money(c1)} a month while income went from ${money(i0)} to ${money(i1)}.`,
      impact: c1 - c0, basis: 'a month', timeframe: 'month', period: `${monthsText(recent)} against ${monthsText(prior)}`, confidence: sure(3, checked),
      evidence: [['Choices', `+${pct(Math.round(((c1 - c0) * 100) / c0) * 100)}`], ['Income', `${i1 >= i0 ? '+' : '−'}${pct(Math.abs(Math.round(((i1 - i0) * 100) / i0)) * 100)}`]],
      txnIds: [], drill: { kind: 'cls', key: 'lifestyle', month: recent[2] }, scope: longer(recent, prior, choiceRow, 'Lifestyle and recurring extras.'),
    })
  }

  // A category over its target month after month.
  const three = l.before(end, 3)
  if (three.length === 3) for (const c of list(db, 'accounts').filter((x) => x.kind === 'expense' && !x.closed)) {
    const over = three.flatMap((m) => {
      const target = targetNow(db, c.id, m)?.amount
      const spent = pick(l, m).filter((r) => r.categoryId === c.id && habitual(r)).reduce((n, r) => n + r.amount, 0)
      return target && spent > target + Math.max(2000, target / 10) ? [{ m, by: spent - target }] : []
    })
    if (over.length >= 2) out.push({
      id: `drift-${c.id}`, level: 'watch', category: 'diagnostic', domain: 'spending', persistent: true,
      title: `${c.name} keeps running over its target`,
      why: `Over in ${over.map((o) => monthName(o.m)).join(' and ')}, by ${money(average(over.map((o) => o.by)))} on average. Either the target or the habit needs to change.`,
      impact: average(over.map((o) => o.by)), basis: 'a month', timeframe: 'month', period: monthsText(three), confidence: sure(3, checked),
      evidence: over.map((o) => [monthName(o.m), `${money(o.by)} over`]), drill: { kind: 'category', key: c.name, month: over.at(-1)!.m }, txnIds: [],
      scope: { current: months(over.map((o) => o.m)), earlier: { ranges: [], factor: 1 }, label: `${over.map((o) => monthName(o.m)).join(' and ')}, a month`, againstLabel: '', match: (r: Row) => r.categoryId === c.id && habitual(r), note: HABITS },
    })
  }

  const cover = coverageByPrimary(l, end)
  if (cover && cover.supplemental > 0) {
    const rows = cover.months.flatMap((m) => l.rows.filter((r) => r.month === m && r.incomeClass === 'supplemental'))
    const income = { drill: { kind: 'income' as const, key: 'supplemental', month: cover.months.at(-1)! }, scope: { current: months(cover.months), earlier: { ranges: [], factor: 1 }, label: `${monthsText(cover.months)}, a month`, againstLabel: '', match: (r: Row) => r.flow === 'Income', note: '' } }
    if (cover.gap > 0) out.push({
      id: 'dependency', level: 'watch', category: 'risk', domain: 'stability', persistent: true,
      title: `Ordinary spending needs ${money(cover.gap)} a month of extra income`,
      why: `Regular income covered ${pct(Math.floor(cover.bp / 100) * 100)} of ordinary spending, loan payments included, over ${monthsText(cover.months)}. Without the extra work that gap would come from savings.${cover.unconfirmed ? ` ${money(cover.unconfirmed)} a month of deposits is not yet identified and is not counted as regular pay.` : ''}`,
      impact: cover.gap, basis: 'a month', timeframe: 'month', period: monthsText(cover.months), confidence: cover.unconfirmed ? 'low' : sure(cover.months.length),
      evidence: [['Regular income', money(cover.primary)], ['Ordinary outgoings', money(cover.outgo)], ['Extra income', money(cover.supplemental)]],
      txnIds: ids(rows), ...income,
    })
    else {
      const need = obligations(a)
      const claims = [need.irregular ? `planned costs take ${money(need.irregular)} a month` : '', need.taxShort ? `the tax reserve is ${money(need.taxShort)} short` : '', need.full !== null && need.full < 0 ? `regular pay is ${money(-need.full)} a month short of every obligation` : ''].filter(Boolean)
      out.push({
        id: 'independent', level: 'good', category: 'progress', domain: 'stability', persistent: true,
        title: 'Regular income covered ordinary spending',
        why: `Over ${monthsText(cover.months)} regular income covered ordinary spending, loan payments included. ${claims.length ? `The extra ${money(cover.supplemental)} a month is not all spare: ${claims.join(', and ')}.` : `Extra income of ${money(cover.supplemental)} a month was not needed for it.`}`,
        impact: cover.supplemental, basis: 'a month', timeframe: 'month', period: monthsText(cover.months), confidence: sure(cover.months.length),
        evidence: [['Coverage', pct(Math.floor(cover.bp / 100) * 100)]], txnIds: ids(rows), ...income,
      })
    }
  }

  for (const m of [p.month]) {
    const who = extraPayDates(l, m)
    if (who.length) { out.push({
      id: `extrapay-${m}`, level: 'idea', category: 'predictive', domain: 'stability',
      title: `${monthName(m)} has an extra pay date`, why: `${who.join(' and ')} paid more often than in a usual month. It is more income this month, not a raise.`,
      impact: null, evidence: [], confidence: 'high', period: monthName(m), drill: { kind: 'income', key: 'all', month: m }, txnIds: [],
    }); break }
  }

  // A job ending soon.
  for (const j of list(db, 'jobs')) if (j.endDate && j.endDate >= today && j.endDate <= addDays(today, 180)) out.push({
    id: `jobend-${j.id}`, level: j.supplemental ? 'watch' : 'act', category: 'risk', domain: 'stability',
    title: `${j.employer} ends ${dateText(j.endDate, today)}`,
    why: cover ? (cover.gap > 0 && j.supplemental ? `Ordinary spending has been using extra income: ${money(cover.gap)} a month.` : 'Check what the household can cover without it.') : 'Check what the household can cover without it.',
    action: 'Test the change under Plan, What if.', evidence: [], confidence: 'high', go: 'plan', impact: null,
  })

  for (const u of upcomingCosts(db, today)) if (u.held !== null && u.held < u.amount) out.push({
    id: `upcoming-${u.id}`, level: u.date <= addDays(today, 30) ? 'watch' : 'idea', category: 'predictive', domain: 'tax',
    title: `${u.label} is due ${dateText(u.date, today)}`,
    why: u.held ? `${money(u.held)} of ${money(u.amount)} is set aside for it.` : `${money(u.amount)} is due and no goal holds money for it.`,
    impact: u.amount - u.held, basis: 'once', timeframe: 'once', due: u.date, evidence: [['Set aside', money(u.held)], ['Cost', money(u.amount)]], confidence: 'high', go: 'plan?tab=Goals and debt', txnIds: [],
  })

  for (const b of list(db, 'buckets')) if (b.target > 0 && b.allocated < b.target && b.allocated * 10 >= b.target * 8) out.push({
    id: `near-goal-${b.id}`, level: 'good', category: 'progress', domain: 'savings',
    title: `${b.name} is ${pct(Math.floor((b.allocated * 100) / b.target) * 100)} funded`, why: `${money(b.target - b.allocated)} to go.`,
    impact: null, evidence: [], confidence: 'high', go: 'plan?tab=Goals and debt', txnIds: [],
  })

  for (const i of intentions(db)) {
    const p = progress(l, i)
    if (p.status === 'waiting') continue
    const good = p.status === 'sustained' || p.status === 'improving'
    out.push({
      id: `intent-${i.id}`, level: good ? 'good' : 'watch', category: 'progress', domain: 'spending',
      title: `${p.title}: ${p.status === 'sustained' ? 'holding' : p.status === 'improving' ? 'improving' : p.status === 'slipping' ? 'slipped' : 'not yet'}`,
      why: `${p.summary} Before: ${p.baseline}.`, impact: null, evidence: p.months.map((m) => [monthName(m.month), i.kind === 'category' || i.kind === 'recurring' ? money(m.value) : pct(m.value)]),
      confidence: p.months.length > 1 ? 'high' : 'low', period: `since ${monthName(i.since)}`, txnIds: [],
      drill: i.category ? { kind: 'category', key: db.accounts.get(i.category)?.name ?? '', month: p.months.at(-1)!.month } : undefined,
    })
  }

  // Entries that stop a finding being trusted.
  if (unsure) {
    const rows = rows0.filter((r) => r.categoryId === 'uncategorized-expense')
    if (rows.length) out.push({
      id: `unclassified-${p.month}`, level: 'data', category: 'data', domain: 'data', blocking: true,
      title: `${pct(Math.round(unclassifiedShare(l, p.now) * 100) * 100)} of spending in ${p.label} has no category`,
      why: 'The total is right, but what drove any change cannot be trusted until these are named.', impact: rows.reduce((n, r) => n + r.amount, 0), basis: 'unexplained', timeframe: 'once',
      evidence: [], txnIds: ids(rows), go: 'review',
    })
  }
  const last = addMonths(l.current, -1)
  const state = l.state(last)
  if (state.state === 'partial') out.push({
    id: `partial-${last}`, level: 'data', category: 'data', domain: 'data', blocking: true,
    title: `${monthName(last)} looks incomplete`, why: `${state.why} It is left out of comparisons until it is complete.`,
    impact: null, evidence: [], go: 'documents', txnIds: [],
  })
  return out
}
