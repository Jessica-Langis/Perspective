// One finding or figure, opened over the page it came from: the comparison, who
// was paid, the entries themselves, and what to do about it.
import { useState } from 'react'
import { money, monthName, dateText } from '../data/format.ts'
import { list, type Op, type Txn } from '../data/model.ts'
import {
  changes, className, coverageByPrimary, inRanges, monthRange, monthsText, obligations, period, retainedMoves, rowsIn, sideTotals,
  type Dim, type Ledger, type Period, type Row, type SpendClass,
} from '../logic/spending.ts'
import { intentions, progress, sinceMonth, stopOps, trackOps } from '../logic/intentions.ts'
import { targetNow, targetOps } from '../logic/targets.ts'
import { merchantKey } from '../logic/rules.ts'
import type { Drill, Scope } from '../logic/insights.ts'
import { useApp } from './app.tsx'
import { Sheet, Bars, Empty, fromText } from './kit.tsx'

export const drillRoute = (d: Drill) => `home?${new URLSearchParams({ drill: d.kind, key: d.key, month: d.month, ...(d.finding ? { finding: d.finding } : {}) })}`

const PAGE = 100

function Entries({ rows, onOpen }: { rows: Row[]; onOpen: (ids: string[]) => void }) {
  const [shown, setShown] = useState(8)
  const sorted = [...rows].sort((a, b) => b.date.localeCompare(a.date))
  const ids = [...new Set(sorted.map((r) => r.txnId))]
  if (!rows.length) return <Empty>No entries in this period.</Empty>
  return (
    <>
      <ul className="lines entries">{sorted.slice(0, shown).map((r, i) => <li key={r.txnId + r.categoryId + i}><button className="row-link" onClick={() => onOpen([r.txnId])}><span>{r.merchant}<br /><small>{dateText(r.date)} · {r.category} · {r.account}</small></span><b>{money(r.amount, true)}</b></button></li>)}</ul>
      <div className="row">
        {sorted.length > shown && <button className="quiet" onClick={() => setShown(shown === 8 ? PAGE : shown + PAGE)}>Show {sorted.length - shown <= PAGE ? `all ${sorted.length}` : `${shown === 8 ? PAGE - 8 : PAGE} more of ${sorted.length}`}</button>}
        {shown > 8 && <button className="quiet" onClick={() => setShown(8)}>Show fewer</button>}
        <button className="quiet" onClick={() => onOpen(ids)}>Edit {ids.length === 1 ? 'this' : `these ${ids.length}`} in Money</button>
      </div>
    </>
  )
}

/** A monthly target and a tracked intention for one category. */
function Adjust({ l, categoryId }: { l: Ledger; categoryId: string }) {
  const { db, store, run, today, canEdit } = useApp()
  const month = today.slice(0, 7)
  const target = targetNow(db, categoryId, month)?.amount
  const [text, setText] = useState(target ? String(target / 100) : '')
  const tracked = intentions(db).find((i) => i.kind === 'category' && i.category === categoryId)
  const p = tracked && progress(l, tracked)
  if (!canEdit) return null
  return (
    <section className="adjust">
      <h3>If you want to change this</h3>
      {p ? <><p><b>Tracking since {monthName(tracked!.since)}.</b> {p.summary}{p.baseline && ` Before: ${p.baseline}.`}</p>
        <button className="quiet" onClick={() => run(() => store.apply(stopOps(store.db, tracked!.id), 'Stop tracking'), 'No longer tracked')}>Stop tracking</button></>
        : <><p className="muted">Optional. Perspective will say whether a change holds, with or without a target.</p>
          <button onClick={() => run(() => store.apply(trackOps(store.db, 'category', sinceMonth(l), categoryId), 'Track a change'), 'Tracking it')}>Track spending less here</button></>}
      <form className="filters" onSubmit={(e) => { e.preventDefault(); void run(async () => {
        const amount = fromText({ k: 't', label: 'Target', type: 'money', optional: true }, text) as number | null
        const ops = targetOps(store.db, { [categoryId]: amount }, month)
        if (ops.length) await store.apply(ops, 'Set target')
      }, 'Target saved') }}>
        <label>Monthly target (optional)<input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} placeholder="Dollars" /></label>
        <button type="submit" className="quiet" disabled={!text.trim()}>Save target</button>
      </form>
    </section>
  )
}

const KINDS: [string, string][] = [['', 'Choose…'], ['baseline', 'Regular pay'], ['supplemental', 'Extra income'], ['oneTime', 'One-time'], ['reimbursement', 'Reimbursement'], ['other', 'Other']]

/** Deposits nothing identifies. One answer covers every unanswered deposit from that payer. */
function Unconfirmed({ rows }: { rows: Row[] }) {
  const { db, store, run, canEdit } = useApp()
  const by = new Map<string, Row[]>()
  for (const r of rows.filter((x) => x.incomeClass === 'unconfirmed')) (by.get(r.merchant) ?? by.set(r.merchant, []).get(r.merchant)!).push(r)
  if (!by.size) return null
  const say = (mine: Row[], incomeClass: string) => {
    const key = merchantKey((db.txns.get(mine[0].txnId) as Txn).description)
    const ids = new Set(mine.map((r) => r.txnId))
    const ops: Op[] = (list(db, 'txns') as Txn[])
      .filter((t) => !t.voided && !t.incomeClass && (ids.has(t.id) || (!!key && merchantKey(t.description) === key && t.postings.some((p) => p.amount < 0 && db.accounts.get(p.accountId)?.kind === 'income'))))
      .map((t) => ({ c: 'txns', id: t.id, v: { ...t, incomeClass } }))
    void run(() => store.apply(ops, 'Identify income'), 'Saved')
  }
  return (
    <section>
      <h3>Not yet identified</h3>
      <p className="muted">Counted as income, but not as regular pay until you say so.</p>
      <ul className="lines">{[...by].map(([name, mine]) => <li key={name}><span>{name}<br /><small>{mine.length} deposit{mine.length === 1 ? '' : 's'}, {money(mine.reduce((n, r) => n + r.amount, 0))}</small></span>
        {canEdit && <select aria-label={`What is ${name}?`} value="" onChange={(e) => e.target.value && say(mine, e.target.value)}>{KINDS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}</li>)}</ul>
    </section>
  )
}

const FIELD: Record<Dim, keyof Row> = { category: 'category', merchant: 'merchant', cls: 'cls', member: 'member', project: 'project', recurring: 'recurring' }

export function Investigate({ l, drill, period: selected, scope: found, title: heading, onClose }: { l: Ledger; drill: Drill; period: Period; scope?: Scope; title?: string; onClose: () => void }) {
  const { db, a, go } = useApp()
  const p = drill.month && !found ? period(l, drill.month) : selected
  const open = (ids: string[]) => go(`money?ids=${ids.join(',')}`)

  const match = (r: Row) => r.flow === 'Spending' && (drill.kind in FIELD ? String(r[FIELD[drill.kind as Dim]]) === drill.key : drill.kind === 'txns' ? drill.key.split(',').includes(r.txnId) : true)
  const scope: Scope = found ?? { current: p.current, earlier: p.earlier, label: p.label, againstLabel: p.againstLabel, match, note: '' }
  const end = (scope.current.ranges.map((r) => r.to).sort().at(-1) ?? l.today).slice(0, 7)
  const six = l.months.filter((m) => m <= end).slice(-6)
  const compared = [...scope.current.ranges, ...scope.earlier.ranges]

  if (drill.kind === 'income') {
    const rows = l.rows.filter((r) => r.flow === 'Income' && r.incomeClass !== 'reimbursement' && inRanges(r.date, scope.current.ranges))
    const t = sideTotals(l, scope.current)
    const by = new Map<string, number>()
    for (const r of rows) { const k = `${r.merchant}${r.incomeClass === 'supplemental' ? ' (extra)' : r.incomeClass === 'unconfirmed' ? ' (not identified)' : ''}`; by.set(k, (by.get(k) ?? 0) + r.amount * scope.current.factor) }
    const cover = coverageByPrimary(l, end === l.current ? l.current : undefined)
    const need = obligations(a)
    return (
      <Sheet title={`Income · ${scope.label}`} onClose={onClose}>
        <p><b>{money(t.income)}</b> recorded: {money(t.primary)} regular, {money(t.supplemental)} extra{t.otherIncome ? `, ${money(t.otherIncome)} one-time, other or not identified` : ''}.</p>
        {cover && <table className="compare wrap"><thead><tr><th>Does regular income cover…</th><th className="num">A month</th></tr></thead><tbody>
          <tr><th>Ordinary spending and loan payments<br /><small>Actual, {monthsText(cover.months)}</small></th><td className="num">{cover.gap ? <span className="warn">{money(cover.gap)} short</span> : <span className="good">{money(cover.primary - cover.outgo)} over</span>}</td></tr>
          <tr><th>Every obligation, with planned costs and tax funding<br /><small>Planned month of regular pay{need.taxShort ? `; tax reserve also ${money(need.taxShort)} short` : ''}</small></th><td className="num">{need.full === null ? 'Unknown' : need.full < 0 ? <span className="warn">{money(-need.full)} short</span> : <span className="good">{money(need.full)} over</span>}</td></tr>
          <tr><th>Goals too<br /><small>{money(need.goalsNeed)} a month for goals and investing</small></th><td className="num">{need.goals === null ? 'Unknown' : need.goals < 0 ? <span className="warn">{money(-need.goals)} short</span> : <span className="good">{money(need.goals)} over</span>}</td></tr>
        </tbody></table>}
        <Unconfirmed rows={rows} />
        <h3>Sources</h3><Bars items={[...by].map(([key, value]) => ({ key, value: Math.round(value) })).sort((x, y) => y.value - x.value)} />
        <h3>Extra income by month</h3><Bars items={six.map((m) => ({ key: m, value: l.totals(m).supplemental }))} />
        <h3>Deposits</h3><Entries rows={rows} onOpen={open} />
      </Sheet>
    )
  }

  if (drill.kind === 'retained') {
    const t = l.totalsIn(p.now)
    const { lines, transferIds } = retainedMoves(l, [p.now])
    const rows = l.rows.filter((r) => inRanges(r.date, [p.now]))
    return (
      <Sheet title={`Retained income · ${p.label}`} onClose={onClose}>
        <p className="headline"><b>{money(t.income - t.spending)}</b> of income was not spent.</p>
        <table className="compare"><tbody>
          <tr><th>Income</th><td className="num">{money(t.income)}</td></tr>
          <tr><th>Spending before reimbursements</th><td className="num">−{money(t.gross)}</td></tr>
          {!!t.reimbursed && <tr><th>Reimbursements received</th><td className="num">+{money(t.reimbursed)}</td></tr>}
          <tr><th><b>Retained</b></th><td className="num"><b>{money(t.income - t.spending)}</b></td></tr>
        </tbody></table>
        <h3>Where it went</h3>
        <p className="muted">Retained is not the same as sitting in checking.</p>
        <table className="compare"><tbody>{lines.map((x) => <tr key={x.label}><th>{x.label}</th><td className="num">{money(x.value)}</td></tr>)}</tbody></table>
        <p className="muted">Only recorded entries count. Contributions taken from pay before it arrived are not in either figure.</p>
        {p.why && <p className="warn">{p.why}</p>}
        <h3>Transfers and payments</h3>
        <ul className="lines entries">{(list(db, 'txns') as Txn[]).filter((x) => transferIds.includes(x.id)).sort((x, y) => y.date.localeCompare(x.date)).slice(0, 40).map((x) => <li key={x.id}><button className="row-link" onClick={() => open([x.id])}><span>{x.description}<br /><small>{dateText(x.date)}</small></span><b>{money(Math.max(...x.postings.map((q) => q.amount)), true)}</b></button></li>)}</ul>
        {transferIds.length > 40 && <button className="quiet" onClick={() => open(transferIds)}>See all {transferIds.length} in Money</button>}
        {!transferIds.length && <Empty>No transfers or payments between your own accounts.</Empty>}
        <h3>Income and spending entries</h3><Entries rows={rows} onOpen={open} />
      </Sheet>
    )
  }

  const inside = (r: Row) => r.flow === 'Spending' && scope.match(r)
  const rows = drill.kind === 'txns' ? l.rows.filter(inside) : rowsIn(l, scope.current.ranges).filter(scope.match)
  const sum = (list: Row[]) => list.reduce((n, r) => n + r.amount, 0)
  const monthly = scope.current.factor < 1
  const total = Math.round(sum(rows) * scope.current.factor)
  const usual = scope.earlier.ranges.length ? Math.round(sum(rowsIn(l, scope.earlier.ranges).filter(scope.match)) * scope.earlier.factor) : null
  const adjustment = drill.kind === 'month' ? sideTotals(l, scope.current).reimbursed : 0
  const usualAdjustment = drill.kind === 'month' && usual !== null ? sideTotals(l, scope.earlier).reimbursed : 0
  const net = total - adjustment, netUsual = usual === null ? null : usual - usualAdjustment
  const title = heading ?? (drill.kind === 'cls' ? className(drill.key as SpendClass) : drill.kind === 'month' ? 'Spending' : drill.kind === 'txns' ? 'Entries' : drill.key)
  const dim: Dim = drill.kind === 'merchant' ? 'category' : drill.kind === 'category' ? 'merchant' : drill.kind === 'month' ? 'category' : 'merchant'
  const change = (drill.kind === 'category' || drill.kind === 'merchant') && new Set(rows.map((r) => r[FIELD[drill.kind as Dim]])).size === 1 ? changes(l, scope, drill.kind, scope.match)[0] : undefined
  const parts = scope.earlier.ranges.length ? changes(l, scope, dim, scope.match)
    : [...new Set(rows.map((r) => String(r[FIELD[dim]])))].map((key) => { const mine = rows.filter((r) => String(r[FIELD[dim]]) === key); return { key, now: Math.round(sum(mine) * scope.current.factor), usual: 0, delta: 0, count: mine.length * scope.current.factor } })
  const whole = [...parts].sort((x, y) => y.now - x.now)
  const details = [...rows.reduce((m, r) => m.set(r.detail, (m.get(r.detail) ?? 0) + r.amount), new Map<string, number>())].sort((x, y) => y[1] - x[1])
  const categories = [...new Set(rows.map((r) => r.categoryId))]
  const categoryId = drill.kind === 'category' && categories.length <= 1 ? list(db, 'accounts').find((c) => c.name === drill.key && c.kind === 'expense')?.id : undefined
  const from = compared.map((r) => r.from).sort()[0] ?? `${end}-01`
  const explore = new URLSearchParams({ from: six[0] && `${six[0]}-01` < from ? `${six[0]}-01` : from, to: l.today, ...(drill.kind === 'category' ? { category: drill.key, rows: 'merchant' } : drill.kind === 'merchant' ? { merchant: drill.key, rows: 'month' } : {}) })
  const n = (x: number) => Math.round(x * 10) / 10
  return (
    <Sheet title={drill.kind === 'txns' && !heading ? title : found ? title : `${title} · ${scope.label}`} onClose={onClose}>
      {drill.kind !== 'txns' && found && <p className="muted">{scope.label}{scope.note && ` · ${scope.note}`}</p>}
      <p className="headline"><b>{money(net)}</b>{monthly && ' a month'}{netUsual !== null && net === netUsual && <>, the same as {scope.againstLabel}</>}{netUsual !== null && net !== netUsual && <> against {money(netUsual)} in {scope.againstLabel} <span className={net > netUsual ? 'warn' : 'good'}>{net > netUsual ? '▲' : '▼'} {money(Math.abs(net - netUsual))}</span></>}</p>
      {!!adjustment && <p>{money(total)} spent, less {money(adjustment)} of reimbursements. They are not assigned to a category.</p>}
      {change?.driver && <p>{change.driver[0].toUpperCase() + change.driver.slice(1)}. {n(change.count)} purchase{change.count === 1 ? '' : 's'}{monthly && ' a month'} averaging {money(change.size)}; usually {n(change.usualCount)} averaging {money(change.usualSize)}.</p>}
      {!found && p.why && drill.kind !== 'txns' && <p className="warn">{p.why}</p>}
      {whole.length > 1 && <><h3>{dim === 'merchant' ? 'Who was paid' : 'Categories'}</h3>
        <ul className="lines">{whole.slice(0, 8).map((c) => <li key={c.key}><span>{c.key}<br /><small>{n(c.count)} purchase{c.count === 1 ? '' : 's'}{monthly && ' a month'}</small></span>{!!c.delta && <span className={c.delta > 0 ? 'warn' : 'good'}>{c.delta > 0 ? '+' : '−'}{money(Math.abs(c.delta))}</span>}<b>{money(c.now)}</b></li>)}</ul>
        {whole.length > 8 && <p className="muted">{whole.length - 8} smaller ones make up {money(whole.slice(8).reduce((s, c) => s + c.now, 0))}.</p>}</>}
      {drill.kind === 'category' && details.length > 1 && <><h3>What it was</h3><ul className="lines">{details.map(([name, v]) => <li key={name}><span>{name}</span><b>{money(Math.round(v * scope.current.factor))}</b></li>)}</ul></>}
      {drill.kind !== 'txns' && six.length > 1 && <><h3>By month</h3><Bars items={six.map((m) => ({ key: m, value: sum(rowsIn(l, [monthRange(m)]).filter(scope.match)) }))} /></>}
      <h3>Entries</h3>
      <Entries rows={rows} onOpen={open} />
      {categoryId && <Adjust l={l} categoryId={categoryId} />}
      {drill.kind === 'cls' && <p className="muted">How a purchase is grouped follows its category (essential or a choice), its tags, project and bills. <button className="quiet" onClick={() => go('settings')}>Change categories</button></p>}
      {drill.kind !== 'txns' && <div className="row"><button className="quiet" onClick={() => go(`explore?${explore}`)}>Analyse in Explore</button></div>}
    </Sheet>
  )
}

