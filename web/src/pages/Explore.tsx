import { useMemo, useState } from 'react'
import { useApp } from '../ui/app.tsx'
import { Card, Table, Bars, Stat, Sheet, Empty, LineChart, Fold } from '../ui/kit.tsx'
import { money, pct, toCsv, download, monthName, dateText } from '../data/format.ts'
import { list, uid } from '../data/model.ts'
import { merchantKey } from '../logic/rules.ts'
import { DIMENSIONS, MEASURES, facts, filter, measure, pivot, group, rolling, priceHistory, isPercent, type Fact, type Filters, type Measure } from '../logic/analytics.ts'

type ViewState = { filters: Filters; rows: keyof Fact; cols: keyof Fact | ''; m: Measure; top: number }
const START: ViewState = { filters: { pick: { flow: ['Spending'] } }, rows: 'category', cols: '', m: 'spending', top: 0 }
const REPORTS: [string, Partial<ViewState>][] = [
  ['Spending by category', {}], ['Top merchants', { rows: 'merchant', top: 15 }], ['Month over month', { rows: 'month' }],
  ['Category by month', { rows: 'category', cols: 'month' }], ['Year over year', { rows: 'category', cols: 'year' }],
  ['Essential and discretionary', { rows: 'necessity' }], ['Income sources', { filters: { pick: { flow: ['Income'] } }, rows: 'incomeClass', m: 'income' }],
  ['Savings rate', { filters: { pick: {} }, rows: 'month', m: 'savingsRate' }], ['Projects', { rows: 'project' }],
]
// What was last looked at is kept while the app is open.
let last: ViewState = START
/** A view asked for by a link, such as one from an investigation on Home. */
function asked(params: URLSearchParams): ViewState | null {
  if (![...params.keys()].length) return null
  const pick: Filters['pick'] = { flow: ['Spending'] }
  for (const k of ['category', 'merchant'] as const) { const v = params.get(k); if (v) pick[k] = [v] }
  return { ...START, rows: (params.get('rows') as keyof Fact) || 'category', filters: { pick, from: params.get('from') ?? '', to: params.get('to') ?? '' } }
}
const fmt = (m: Measure) => (v: number | null) => (v === null ? '—' : isPercent(m) ? pct(v) : m === 'count' ? String(v) : money(v))

export default function Explore({ params }: { params: URLSearchParams }) {
  const { db, a, today, store, canEdit, go, run } = useApp()
  const all = useMemo(() => facts(db, merchantKey, a.recurring.map((r: any) => r.name)), [db, a])
  const [v, setView] = useState<ViewState>(() => asked(params) ?? last)
  const setV = (next: ViewState) => { last = next; setView(next) }
  const [drill, setDrill] = useState<{ title: string; rows: Fact[] } | null>(null)
  const f = v.filters
  const rows = useMemo(() => filter(all, f), [all, f])
  // Reimbursements are deposits, not assigned to a category, so they are stated beside the gross figure.
  const repaid = measure(all.filter((r) => r.incomeClass === 'reimbursement' && (!f.from || r.date >= f.from) && (!f.to || r.date <= f.to)), 'income') ?? 0
  const table = useMemo(() => pivot(rows, v.rows, v.cols, v.m, v.top), [rows, v])
  const show = fmt(v.m)
  const label = (d: keyof Fact) => DIMENSIONS.find((x) => x[0] === d)?.[1] ?? d
  const set = (patch: Partial<ViewState>) => setV({ ...v, ...patch })
  const setFilter = (patch: Partial<Filters>) => set({ filters: { ...f, ...patch } })
  const toggle = (dim: keyof Fact, key: string) => { const cur = f.pick[dim] ?? []; setFilter({ pick: { ...f.pick, [dim]: cur.includes(key) ? cur.filter((x) => x !== key) : [...cur, key] } }) }
  // Each chart ignores its own selection, so clicking cross-filters the others.
  const chart = (dim: keyof Fact, top = 10) => [...group(filter(all, f, dim), dim)].map(([key, rs]) => ({ key, value: measure(rs, v.m) ?? 0 })).sort((x, y) => (dim === 'month' ? x.key.localeCompare(y.key) : y.value - x.value)).slice(dim === 'month' ? -12 : 0, dim === 'month' ? undefined : top)
  const active = Object.entries(f.pick).flatMap(([k, vs]) => (vs ?? []).map((value) => [k as keyof Fact, value] as const))
  const months = chart('month')
  const exportCsv = () => download('perspective-export.csv', toCsv([['Date', 'Merchant', 'Category', 'Account', 'Flow', 'Project', 'Amount'], ...rows.map((r) => [r.date, r.merchant, r.category, r.account, r.flow, r.project, r.amount / 100])]))
  const budgetBy = new Map<string, number>(a.budget.lines.map((l: any) => [l.name, l.target]))
  const prices = useMemo(() => priceHistory(rows).filter((p) => p.buys.length > 0).slice(0, 30), [rows])
  return (
    <>
      <Card title="Ask your money a question" aside={<><button className="quiet" onClick={() => setV(START)}>Reset</button><button className="quiet" onClick={exportCsv}>Export CSV</button></>}>
        <div className="chips">
          {REPORTS.map(([name, patch]) => <button key={name} className="chip" onClick={() => setV({ ...START, ...patch })}>{name}</button>)}
          {list(db, 'savedViews').map((s) => <span key={s.id} className="chip saved"><button onClick={() => setV(s.view)}>★ {s.name}</button>{canEdit && <button aria-label={`Delete ${s.name}`} onClick={() => run(() => store.apply([{ c: 'savedViews', id: s.id, v: null }], 'Delete view'))}>✕</button>}</span>)}
        </div>
        <Fold title="Adjust">
        <div className="filters">
          <label>Show<select value={v.m} onChange={(e) => set({ m: e.target.value as Measure })}>{Object.entries(MEASURES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label>By<select value={v.rows} onChange={(e) => set({ rows: e.target.value as keyof Fact })}>{DIMENSIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label>Across<select value={v.cols} onChange={(e) => set({ cols: e.target.value as keyof Fact })}><option value="">—</option>{DIMENSIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label>Keep<select value={v.top} onChange={(e) => set({ top: Number(e.target.value) })}><option value={0}>All</option><option value={5}>Top 5</option><option value={10}>Top 10</option><option value={15}>Top 15</option></select></label>
          <label>Period<select value="" onChange={(e) => { const d = Number(e.target.value); setFilter(d ? rolling(today, d) : { from: '', to: '' }) }}><option value="">Choose…</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={180}>Last 180 days</option><option value={365}>Last 365 days</option><option value={0}>All time</option></select></label>
          <label>From<input type="date" value={f.from ?? ''} onChange={(e) => setFilter({ from: e.target.value })} /></label>
          <label>To<input type="date" value={f.to ?? ''} onChange={(e) => setFilter({ to: e.target.value })} /></label>
          <label>Search<input type="search" value={f.search ?? ''} onChange={(e) => setFilter({ search: e.target.value })} placeholder="merchant or product" /></label>
          <label className="check"><input type="checkbox" checked={!!f.skipOneOff} onChange={(e) => setFilter({ skipOneOff: e.target.checked })} />Leave out one-off large purchases</label>
        </div>
        <details className="slicers"><summary>Slicers{active.length ? ` (${active.length} on)` : ''}</summary>
          <div className="slicer-grid">{DIMENSIONS.map(([dim, name]) => { const values = [...new Set(all.map((r) => String(r[dim])))].sort(); return values.length > 1 ? (
            <fieldset key={dim}><legend>{name}</legend><div>{values.slice(0, 80).map((x) => <label key={x} className="check"><input type="checkbox" checked={f.pick[dim]?.includes(x) ?? false} onChange={() => toggle(dim, x)} />{dateText(x)}</label>)}</div></fieldset>) : null })}</div>
        </details>
        </Fold>
        {!!(active.length || f.from || f.search) && <div className="chips">{active.map(([k, x]) => <button key={k + x} className="chip on" onClick={() => toggle(k, x)}>{label(k)}: {dateText(x)} ✕</button>)}
          {f.from && <button className="chip on" onClick={() => setFilter({ from: '', to: '' })}>{dateText(f.from)} to {dateText(f.to)} ✕</button>}
          <button className="quiet" onClick={() => set({ filters: { pick: {} } })}>Clear all</button></div>}
      </Card>
      <div className="stats">
        <Stat label={MEASURES[v.m]} value={show(table.total)} note={`${measure(rows, 'count')} transactions`} />
        <Stat label="Average transaction" value={money(measure(rows, 'average'))} />
        <Stat label="Discretionary share" value={fmt('discretionary')(measure(rows, 'discretionary'))} />
      </div>
      {!!repaid && v.m === 'spending' && <p className="muted">Spending here is before reimbursements. {money(repaid)} of reimbursements in these dates is not assigned to any category{Object.entries(f.pick).some(([k, x]) => k !== 'flow' && x?.length) || f.search ? '.' : `; net spending is ${money((measure(rows.filter((r) => r.flow === 'Spending'), 'spending') ?? 0) - repaid)}.`}</p>}
      {!!repaid && v.m === 'income' && <p className="muted">Income here includes {money(repaid)} of reimbursements; Home takes them off spending instead.</p>}
      {rows.length ? <>
        <Card title={`${MEASURES[v.m]} by ${label(v.rows)}`}>
          <Bars items={v.rows === 'month' ? months : chart(v.rows)} format={(x) => show(x)} onPick={(k) => toggle(v.rows, k)} picked={f.pick[v.rows]} />
        </Card>
        <Fold title="More charts">
        <div className="grid">
          <Card title="By month"><Bars items={months.map((m) => ({ ...m, key: m.key }))} format={(x) => show(x)} onPick={(k) => toggle('month', k)} picked={f.pick.month} /></Card>
          <Card title="By category"><Bars items={chart('category')} format={(x) => show(x)} onPick={(k) => toggle('category', k)} picked={f.pick.category} /></Card>
          <Card title="By merchant"><Bars items={chart('merchant')} format={(x) => show(x)} onPick={(k) => toggle('merchant', k)} picked={f.pick.merchant} /></Card>
          <Card title="Trend">{months.length > 1 && !isPercent(v.m) && v.m !== 'count' ? <LineChart series={[{ name: MEASURES[v.m], points: months.map((m) => m.value) }]} labels={months.map((m) => monthName(m.key))} /> : <Empty>Trend needs two months of a money measure.</Empty>}</Card>
        </div>
        </Fold>
        <Card title={`${MEASURES[v.m]} by ${label(v.rows)}${v.cols ? ` across ${label(v.cols)}` : ''}`}
          aside={canEdit && <button className="quiet" onClick={() => { const name = prompt('Name this view'); if (name) { const id = uid(); void run(() => store.apply([{ c: 'savedViews', id, v: { id, name: name.slice(0, 60), view: v } }], 'Save view'), 'View saved') } }}>Save view</button>}>
          <Table rows={table.body} keyOf={(r) => r.key} onRow={(r) => setDrill({ title: r.key, rows: rows.filter((x) => String(x[v.rows]) === r.key) })}
            columns={[{ head: label(v.rows), cell: (r) => dateText(r.key), sort: (r) => r.key },
              ...table.cols.map((c, i) => ({ head: dateText(c), num: true, cell: (r: any) => show(r.cells[i]), sort: (r: any) => r.cells[i] ?? 0 })),
              { head: 'Total', num: true, cell: (r: any) => <b>{show(r.total)}</b>, sort: (r: any) => r.total ?? 0 },
              ...(v.rows === 'category' && v.m === 'spending' && !v.cols && f.pick.month?.length === 1 ? [{ head: 'Budget variance', num: true, cell: (r: any) => (budgetBy.get(r.key) ? <span className={r.total > budgetBy.get(r.key)! ? 'bad' : 'good'}>{money(budgetBy.get(r.key)! - r.total)}</span> : '—') }] : [])]} />
          <p className="muted">Tap a row for its transactions. Transfers are excluded; receipt items never add to totals.</p>
        </Card>
        {!!prices.length && <Fold title="Products on receipts">
        <Card>
          <Table rows={prices} keyOf={(p) => p.name} columns={[{ head: 'Product', cell: (p) => p.name, sort: (p) => p.name }, { head: 'Bought', num: true, cell: (p) => p.buys.length, sort: (p) => p.buys.length },
            { head: 'Last price', num: true, cell: (p) => money(p.buys.at(-1)!.amount, true) }, { head: 'Lowest', num: true, cell: (p) => { const best = p.buys.reduce((x, y) => (y.amount < x.amount ? y : x)); return `${money(best.amount, true)} at ${best.merchant}` } },
            { head: 'Change', num: true, cell: (p) => (p.buys.length > 1 ? money(p.buys.at(-1)!.amount - p.buys[0].amount, true) : '—') }]} />
          <p className="muted">Prices are compared only when the printed name matches; pack sizes are not known unless the name says.</p>
        </Card>
        </Fold>}
      </> : <Card><Empty>No records match these filters.</Empty></Card>}
      {drill && <Sheet title={dateText(drill.title)} onClose={() => setDrill(null)}>
        <Table rows={drill.rows} keyOf={(r) => r.txnId + r.category} columns={[{ head: 'Date', cell: (r) => dateText(r.date), sort: (r) => r.date }, { head: 'Merchant', cell: (r) => r.merchant }, { head: 'Amount', num: true, cell: (r) => money(r.amount, true), sort: (r) => r.amount }]} />
        <button onClick={() => go(`money?ids=${drill.rows.slice(0, 60).map((r) => r.txnId).join(',')}`)}>Open these in Money</button>
      </Sheet>}
    </>
  )
}
