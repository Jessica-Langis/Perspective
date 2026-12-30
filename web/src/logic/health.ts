import { consumerDebt, isConsumer, unknownLoans } from './loans.ts'
// Home's headline figures, how far each can be relied on, the household picture
// in words, and health across separate dimensions. There is no combined score.
import { addDays, money, pct, monthName } from '../data/format.ts'
import { list, type DB } from '../data/model.ts'
import { differences } from './balances.ts'
import { hasCash, hasWealth, settled } from './home.ts'
import {
  cashAge, changes, coverageByPrimary, inRanges, monthsText, notable, obligations, sideTotals, unclassifiedShare,
  type Ledger, type Period,
} from './spending.ts'

export type State = 'recorded' | 'estimated' | 'incomplete' | 'stale' | 'unavailable'
export const STATE_LABEL: Record<State, string> = { recorded: 'Recorded', estimated: 'Estimated', incomplete: 'Incomplete', stale: 'Stale', unavailable: 'Unavailable' }
export type Figure = { id: string; label: string; value: number | null; state: State; why: string; compare: number | null; against: string }

export function snapshot(db: DB, a: any, l: Ledger, p: Period): Figure[] {
  const t = l.totalsIn(p.now)
  const prior = p.earlier.ranges.length ? sideTotals(l, p.earlier) : null
  const recorded = l.rows.some((r) => inRanges(r.date, [p.now]))
  const incomeSeen = l.rows.some((r) => r.flow === 'Income' && inRanges(r.date, [p.now]))
  const share = unclassifiedShare(l, p.now)
  const single = p.choice === 'now' || p.choice === 'last'
  const partial = single ? l.state(p.month).state === 'partial' : !!p.why
  const base: State = !recorded ? 'unavailable' : partial ? 'incomplete' : 'recorded'
  const why = !recorded ? 'Nothing is recorded for this period.' : partial ? p.why : p.choice === 'now' ? 'The month is not over.' : ''
  const income: Figure = { id: 'income', label: 'Household income', value: incomeSeen ? t.income : null, state: incomeSeen ? base : 'unavailable',
    why: incomeSeen ? [why, t.unconfirmed ? `${money(t.unconfirmed)} not yet identified as regular or extra.` : ''].filter(Boolean).join(' ') : recorded ? 'No deposits are recorded for this period.' : why,
    compare: incomeSeen && prior ? prior.income : null, against: p.againstLabel }
  const spending: Figure = { id: 'spending', label: 'Spending', value: recorded ? t.spending : null, state: base, why: [why, share > 0.1 ? `${pct(Math.round(share * 100) * 100)} has no category.` : ''].filter(Boolean).join(' '), compare: recorded && prior ? prior.spending : null, against: p.againstLabel }
  const both = incomeSeen && recorded
  const retained: Figure = { id: 'retained', label: 'Retained income', value: both ? t.income - t.spending : null, state: both ? base : 'unavailable', why: both ? why : 'Needs income and spending for the same period.', compare: both && prior ? prior.income - prior.spending : null, against: p.againstLabel }
  const age = cashAge(db, l.today)
  const off = differences(db).some((d) => ['checking', 'cash'].includes(db.accounts.get(d.id)?.subtype))
  const cashState: State = !hasCash(db) ? 'unavailable' : off ? 'incomplete' : age !== null && age > 14 ? 'stale' : settled(db, l.today) ? 'recorded' : 'estimated'
  const cash: Figure = {
    id: 'cash', label: 'Available cash', value: hasCash(db) ? a.cash.safe.cash : null, state: cashState, compare: null, against: '',
    why: cashState === 'unavailable' ? 'Enter what is in checking.' : cashState === 'incomplete' ? 'Records differ from a bank statement.' : cashState === 'stale' ? `The newest entry is ${age} days old.`
      : cashState === 'estimated' ? 'What is free after bills is an estimate until usual spending is known.' : '',
  }
  return [income, spending, retained, cash]
}

export type Picture = { spending: string; coverage: string }

/** A sentence about spending and one about what income covers, each only when its records support it. */
export function picture(db: DB, a: any, l: Ledger, p: Period): Picture {
  const out: Picture = { spending: '', coverage: '' }
  if (!l.rows.length) return { spending: 'Nothing is recorded yet. Import a bank statement to see where the money goes.', coverage: '' }
  const t = l.totalsIn(p.now)
  if (p.earlier.ranges.length) {
    const usual = sideTotals(l, p.earlier).spending
    if (usual > 0 && t.gross > 0) {
      const delta = t.spending - usual, bp = Math.round((delta * 100) / usual) * 100
      const top = changes(l, p).filter(notable).find((c) => (delta >= 0 ? c.delta > 0 : c.delta < 0))
      const unusual = t.spending - t.ordinary
      out.spending = Math.abs(bp) < 300 ? `Close to ${p.againstLabel}.`
        : `${pct(Math.abs(bp))} ${delta > 0 ? 'higher' : 'lower'} than ${p.againstLabel.replace('a usual month, ', 'usual for ')}${top ? `, mostly ${top.key}` : ''}${delta > 0 && unusual >= delta / 2 ? ' and planned or one-off costs' : ''}.`
    }
  } else if (t.gross > 0) out.spending = l.complete.length < 2 ? 'A second complete month is needed to compare.' : 'No comparable earlier period.'
  const cover = coverageByPrimary(l, p.month === l.current ? l.current : undefined)
  if (cover) {
    const need = obligations(a)
    const rest = need.full !== null && need.full < 0 ? ` With planned costs and tax funding it is ${money(-need.full)} a month short.`
      : need.taxShort ? ` The tax reserve is still ${money(need.taxShort)} short.` : need.goals !== null && need.goals < 0 ? ` Goals need ${money(-need.goals)} a month more than it leaves.` : ''
    out.coverage = (cover.gap ? `Regular income covers ${pct(Math.floor(cover.bp / 100) * 100)} of ordinary spending${cover.supplemental ? '; extra income makes up the rest' : ' and nothing else is recorded to make up the rest'}.`
      : 'Regular income covers ordinary spending.') + rest
  } else if (t.income === 0 && t.gross > 0) out.coverage = 'No income is recorded, so how much is kept cannot be said.'
  return out
}

export type Health = { id: string; title: string; status: 'good' | 'improving' | 'watch' | 'act' | 'risk' | 'unknown'; value: string; confidence: string; to: string }
export const HEALTH_LABEL: Record<Health['status'], string> = { good: 'On track', improving: 'Improving', watch: 'Watch', act: 'Needs attention', risk: 'At risk', unknown: 'Unknown' }

/** Status and confidence in the data are separate: a good figure can rest on thin records. */
const nonConsumer = (db: DB) => new Set(list(db, 'accounts').filter((x) => x.kind === 'liability' && !isConsumer(db, x.id)).map((x) => String(x.name)))

/** Consumer debts carried at more than 8%, dearest first. */
function dearDebts(db: DB, a: any): any[] {
  const other = nonConsumer(db)
  return a.plan.debts.filter((x: any) => !other.has(x.name) && x.terms && !x.terms.payInFull && x.terms.aprBp > 800).sort((x: any, y: any) => y.terms.aprBp - x.terms.aprBp)
}

export function health(db: DB, a: any, l: Ledger): Health[] {
  const d = (id: string) => a.guidance.dimensions.find((x: any) => x.id === id)
  const from = (x: any): Health['status'] => (!x || x.status === 'unknown' ? 'unknown' : x.status === 'ok' ? 'good' : x.status)
  const known = hasWealth(db)
  const gaps = (...words: string[]) => a.dataGaps.filter((g: string) => words.some((w) => g.includes(w)))
  const conf = (missing: string[]) => (missing.length ? `Incomplete: ${missing[0].toLowerCase()}` : 'Based on recorded data')

  const liquid = d('liquidity')
  const stability: Health = { id: 'stability', title: 'Stability', status: a.cash.safe.amount < 0 && a.cash.everydayKnown ? 'risk' : from(liquid), value: liquid?.value ?? 'Unknown', confidence: conf(gaps('spending', 'bills')), to: 'money?tab=Income and bills' }
  if (liquid?.status === 'act') stability.status = 'risk'

  const cover = coverageByPrimary(l)
  const need = obligations(a)
  const short = a.taxReserve.totalGap as number
  // Ordinary spending covered is not independence while other obligations are not.
  const beyond = need.full !== null && need.full < 0 ? `ordinary spending only; ${money(-need.full)} a month short with planned costs and tax`
    : short > 0 ? 'ordinary spending only; tax reserve short'
      : need.goals !== null && need.goals < 0 ? 'obligations, but not the goals' : ''
  const independence: Health = cover
    ? { id: 'independence', title: 'Independence', status: cover.gap || beyond ? 'watch' : 'good', value: cover.gap ? `${money(cover.gap)} a month relies on extra income` : `Regular income covers ${beyond || 'ordinary spending'}`,
      confidence: cover.unconfirmed ? 'Some deposits are not identified' : cover.months.length < 3 ? `Only ${cover.months.length} complete month${cover.months.length > 1 ? 's' : ''}` : `Actual deposits, ${monthsText(cover.months)}`, to: 'plan' }
    : { id: 'independence', title: 'Independence', status: 'unknown', value: 'Unknown', confidence: 'Needs a complete month with identified regular income', to: 'plan' }

  const tax = d('tax')
  const preparedness: Health = {
    id: 'preparedness', title: 'Preparedness', to: 'plan?tab=Taxes',
    status: short > 0 ? 'act' : !db.taxItems.size && tax?.status === 'ok' && !db.planned.size ? 'unknown' : from(tax),
    value: short > 0 ? `Tax reserve ${money(short)} short` : tax?.status === 'unknown' ? 'Tax not forecast' : tax?.value ?? 'Unknown',
    confidence: conf([...gaps('Tax'), ...(db.taxItems.size ? [] : ['no tax amounts entered'])]),
  }

  // Consumer debt only: the mortgage and vehicle loans are looked at under Wealth.
  const now = consumerDebt(db, l.today).owed, then = consumerDebt(db, addDays(l.today, -365))
  // Without a rate, what a balance costs is not known.
  const unrated = a.plan.debts.some((x: any) => !x.terms && !nonConsumer(db).has(x.name))
  const debtH: Health = { id: 'debt', title: 'Consumer debt', status: !known ? 'unknown' : !now ? 'good' : unrated ? 'unknown' : then.recorded && now < then.owed ? 'improving' : then.recorded && now > then.owed ? 'watch' : 'good',
    value: !known ? 'Unknown' : now ? `${money(now)} owed` : 'Nothing owed', confidence: unknownLoans(db).length ? `Includes ${unknownLoans(db)[0].name}, whose purpose is not set` : conf(gaps('terms')), to: 'plan?tab=Goals and debt' }
  // A balance carried at a high rate is worth watching even while it falls.
  const dear = dearDebts(db, a)[0]
  if (dear && (debtH.status === 'good' || debtH.status === 'improving')) Object.assign(debtH, { status: 'watch', value: `${money(now)} owed; ${dear.name} at ${pct(dear.terms.aprBp)}` })

  const months = l.before(l.current, 3)
  const t = months.map((m) => l.totals(m))
  const income = t.reduce((n, x) => n + x.income, 0), spent = t.reduce((n, x) => n + x.spending, 0)
  const rate = income > 0 ? Math.round(((income - spent) * 100) / income) * 100 : null
  const behind = a.plan.chosen.goals.some((g: any) => !g.onCourse)
  const savings: Health = {
    id: 'savings', title: 'Savings', to: 'plan?tab=Goals and debt',
    status: rate === null && !db.buckets.size ? 'unknown' : (rate !== null && rate < 0) ? 'act' : behind || rate === null ? 'watch' : 'good',
    value: rate === null ? (db.buckets.size ? `${db.buckets.size} goal${db.buckets.size > 1 ? 's' : ''}; retention unknown` : 'Unknown') : `${pct(rate)} of income kept${behind ? '; a goal is behind' : ''}`,
    confidence: rate === null ? 'Needs a complete month with income' : `Actual, ${monthsText(months)}`,
  }

  const lines = a.wealth.history
  const last = lines.at(-2)
  const noValue = list(db, 'assets').filter((x) => !list(db, 'valuations').some((v) => v.targetId === x.id))
  const stale = a.wealth.lines.filter((x: any) => x.stale)
  const wealth: Health = {
    id: 'wealth', title: 'Wealth', to: 'wealth',
    status: !known ? 'unknown' : noValue.length ? 'unknown' : last && a.wealth.totals.net > last.net ? 'improving' : last && a.wealth.totals.net < last.net ? 'watch' : from(d('wealth')),
    value: !known ? 'Unknown' : `${money(a.wealth.totals.net)} net worth`,
    confidence: noValue.length ? `Incomplete: ${noValue[0].name} has no value, so it is left out` : stale.length ? `Stale: ${stale[0].name} is over three months old` : known ? 'Latest balances and values' : 'Needs balances',
  }

  const six = l.before(l.current, 6)
  let lifestyle: Health = { id: 'lifestyle', title: 'Lifestyle', status: 'unknown', value: 'Unknown', confidence: 'Needs four complete months', to: 'explore' }
  if (six.length >= 4) {
    const choice = (m: string) => { const x = l.totals(m); return x.byClass.lifestyle + x.byClass.recurring }
    const recent = six.slice(-3), prior = six.slice(0, -3).slice(-3)
    const mean = (ms: string[]) => Math.round(ms.reduce((n, m) => n + choice(m), 0) / ms.length)
    const was = mean(prior), is = mean(recent)
    const bp = was > 0 ? Math.round(((is - was) * 100) / was) * 100 : 0
    lifestyle = { ...lifestyle, status: bp >= 1000 ? 'watch' : bp <= -500 ? 'improving' : 'good', value: `${money(is)} a month on choices${was > 0 && Math.abs(bp) >= 500 ? `, ${bp > 0 ? 'up' : 'down'} ${pct(Math.abs(bp))}` : ', about steady'}`, confidence: l.rows.some((r) => r.flow === 'Spending' && r.cls === 'unclassified' && recent.includes(r.month)) ? 'Some entries have no category' : `${monthsText(recent)} against ${monthsText(prior)}` }
  }
  return [stability, independence, preparedness, debtH, savings, wealth, lifestyle]
}
