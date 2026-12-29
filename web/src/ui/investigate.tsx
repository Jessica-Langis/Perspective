// One finding or figure, opened over the page it came from: the comparison, who
// was paid, the entries themselves, and what to do about it.
import { useState } from 'react'
import { money, monthName, dateText, pct } from '../data/format.ts'
import { list } from '../data/model.ts'
import { coverageByPrimary, changes, className, monthsText, period, pick, type Ledger, type Row, type SpendClass } from '../logic/spending.ts'
import { intentions, progress, sinceMonth, stopOps, trackOps } from '../logic/intentions.ts'
import { targetNow, targetOps } from '../logic/targets.ts'
import type { Drill } from '../logic/insights.ts'
import { useApp } from './app.tsx'
import { Sheet, Bars, Empty, fromText } from './kit.tsx'

export const drillRoute = (d: Drill) => `home?${new URLSearchParams({ drill: d.kind, key: d.key, month: d.month })}`

function Entries({ rows, onOpen }: { rows: Row[]; onOpen: (ids: string[]) => void }) {
  const [all, setAll] = useState(false)
  const sorted = [...rows].sort((a, b) => b.date.localeCompare(a.date))
  if (!rows.length) return <Empty>No entries in this period.</Empty>
  return (
    <>
      <ul className="lines entries">{sorted.slice(0, all ? 200 : 8).map((r) => <li key={r.txnId + r.categoryId}><button className="row-link" onClick={() => onOpen([r.txnId])}><span>{r.merchant}<br /><small>{dateText(r.date)} · {r.category} · {r.account}</small></span><b>{money(r.amount, true)}</b></button></li>)}</ul>
      <div className="row">
        {rows.length > 8 && <button className="quiet" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
        <button className="quiet" onClick={() => onOpen(sorted.slice(0, 80).map((r) => r.txnId))}>Edit these in Money</button>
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

export function Investigate({ l, drill, onClose }: { l: Ledger; drill: Drill; onClose: () => void }) {
  const { db, go } = useApp()
  const p = period(l, drill.month || l.lastComplete || l.current)
  const open = (ids: string[]) => go(`money?ids=${ids.join(',')}`)
  const six = l.months.filter((m) => m <= p.month).slice(-6)

  if (drill.kind === 'income') {
    const rows = l.rows.filter((r) => r.flow === 'Income' && r.month === p.month && r.incomeClass !== 'reimbursement')
    const t = l.totals(p.month)
    const by = new Map<string, number>()
    for (const r of rows) by.set(`${r.merchant}${r.incomeClass === 'supplemental' ? ' (extra)' : ''}`, (by.get(`${r.merchant}${r.incomeClass === 'supplemental' ? ' (extra)' : ''}`) ?? 0) + r.amount)
    const cover = coverageByPrimary(l)
    return (
      <Sheet title={`Income · ${p.label}`} onClose={onClose}>
        <p><b>{money(t.income)}</b> recorded: {money(t.primary)} regular, {money(t.supplemental)} extra{t.otherIncome ? `, ${money(t.otherIncome)} one-time or other` : ''}.</p>
        {cover && <p>Over {monthsText(cover.months)}, regular income covered {pct(Math.floor(cover.bp / 100) * 100)} of ordinary spending and loan principal ({money(cover.primary)} against {money(cover.outgo)} a month).</p>}
        <h3>Sources</h3><Bars items={[...by].map(([key, value]) => ({ key, value })).sort((a, b) => b.value - a.value)} />
        <h3>Extra income by month</h3><Bars items={six.map((m) => ({ key: m, value: l.totals(m).supplemental }))} />
        <h3>Deposits</h3><Entries rows={rows as Row[]} onOpen={open} />
      </Sheet>
    )
  }

  const match = (r: Row) => r.flow === 'Spending' && (drill.kind === 'category' ? r.category === drill.key : drill.kind === 'merchant' ? r.merchant === drill.key
    : drill.kind === 'cls' ? r.cls === drill.key : drill.kind === 'txns' ? drill.key.split(',').includes(r.txnId) : true)
  const rows = drill.kind === 'txns' ? l.rows.filter(match) : pick(l, p.month, p.through).filter(match)
  const total = rows.reduce((n, r) => n + r.amount, 0)
  const past = p.against.map((m) => pick(l, m, p.through).filter(match))
  const usual = past.length ? Math.round(past.reduce((n, x) => n + x.reduce((s, r) => s + r.amount, 0), 0) / past.length) : null
  const title = drill.kind === 'cls' ? className(drill.key as SpendClass) : drill.kind === 'month' ? 'Spending' : drill.kind === 'txns' ? 'Entries' : drill.key
  const change = drill.kind === 'category' ? changes(l, p, 'category', (r) => r.category === drill.key)[0] : drill.kind === 'merchant' ? changes(l, p, 'merchant', (r) => r.merchant === drill.key)[0] : undefined
  const dim = drill.kind === 'merchant' ? 'category' : 'merchant'
  const parts = changes(l, p, dim, match).sort((a, b) => b.now - a.now).slice(0, 8)
  const whole = parts.length ? parts : [...new Set(rows.map((r) => r[dim]))].map((key) => ({ key, now: rows.filter((r) => r[dim] === key).reduce((n, r) => n + r.amount, 0), usual: 0, delta: 0, count: rows.filter((r) => r[dim] === key).length }))
  const categoryId = drill.kind === 'category' ? list(db, 'accounts').find((a) => a.name === drill.key && a.kind === 'expense')?.id : undefined
  const explore = new URLSearchParams({ from: `${six[0] ?? p.month}-01`, to: l.today, ...(drill.kind === 'category' ? { category: drill.key } : drill.kind === 'merchant' ? { merchant: drill.key } : {}), ...(drill.kind === 'merchant' ? { rows: 'month' } : drill.kind === 'category' ? { rows: 'merchant' } : {}) })
  return (
    <Sheet title={drill.kind === 'txns' ? title : `${title} · ${p.label}`} onClose={onClose}>
      <p className="headline"><b>{money(total)}</b>{drill.kind !== 'txns' && usual !== null && total === usual && <>, the same as {p.againstLabel}</>}{drill.kind !== 'txns' && usual !== null && total !== usual && <> against {money(usual)} in {p.againstLabel} <span className={total > usual ? 'warn' : 'good'}>{total > usual ? '▲' : '▼'} {money(Math.abs(total - usual))}</span></>}</p>
      {change?.driver && usual !== null && <p>{change.driver[0].toUpperCase() + change.driver.slice(1)}. {change.count} purchase{change.count === 1 ? '' : 's'} averaging {money(change.size)}; usually {Math.round(change.usualCount * 10) / 10} averaging {money(change.usualSize)}.</p>}
      {drill.kind !== 'txns' && p.why && <p className="warn">{p.why}</p>}
      {drill.kind !== 'txns' && six.length > 1 && <><h3>By month</h3><Bars items={six.map((m) => ({ key: m, value: l.rows.filter((r) => r.month === m && match(r)).reduce((n, r) => n + r.amount, 0) }))} /></>}
      {whole.length > 1 && <><h3>{dim === 'merchant' ? 'Who was paid' : 'Categories'}</h3>
        <ul className="lines">{whole.map((c: any) => <li key={c.key}><span>{c.key}<br /><small>{c.count} purchase{c.count === 1 ? '' : 's'}</small></span>{!!c.delta && <span className={c.delta > 0 ? 'warn' : 'good'}>{c.delta > 0 ? '+' : '−'}{money(Math.abs(c.delta))}</span>}<b>{money(c.now)}</b></li>)}</ul></>}
      <h3>Entries</h3>
      <Entries rows={rows} onOpen={open} />
      {categoryId && <Adjust l={l} categoryId={categoryId} />}
      {drill.kind !== 'txns' && <div className="row"><button className="quiet" onClick={() => go(`explore?${explore}`)}>Analyse in Explore</button></div>}
    </Sheet>
  )
}
