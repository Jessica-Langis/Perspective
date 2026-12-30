import { useMemo, useState } from 'react'
import { useApp } from '../ui/app.tsx'
import { BalancesButton } from '../ui/balances.tsx'
import { conditions, largestLater, hasWealth, settled } from '../logic/home.ts'
import { reviewDue, lastReview } from '../logic/review.ts'
import { Checklist } from '../ui/setup.tsx'
import { Card, Empty, Bars, Fold, Tabs } from '../ui/kit.tsx'
import { money, pct, addDays, dayGap, monthName, dateText, friendlyDates } from '../data/format.ts'
import { need } from '../logic/needs.ts'
import { briefing, buildInsights, safeId, visible, type Drill, type Insight } from '../logic/insights.ts'
import { breakdown, choosePeriod, className, CHOICES, ledger, type Choice, type Ledger, type Period, type Range, type SpendClass } from '../logic/spending.ts'
import { health, picture, snapshot, HEALTH_LABEL, STATE_LABEL, type Figure } from '../logic/health.ts'
import { intentions, progress, sinceMonth, stopOps, trackOps, type IntentionKind } from '../logic/intentions.ts'
import { IncomeSpending } from '../ui/charts.tsx'
import { Investigate, drillRoute } from '../ui/investigate.tsx'
import { duplicatePair, removeDuplicateOps } from '../logic/duplicates.ts'

const LOOK: Partial<Record<Drill['kind'], string>> = { category: 'See what drove it', merchant: 'See the payments', cls: 'See these costs', income: 'See the income' }
const LEVEL = { act: 'Act', watch: 'Watch', idea: 'Opportunity', data: 'Missing information', good: 'Progress' }

/** Where an insight is looked into: its own drawer, or the screen that fixes it. */
export function useLook() {
  const { go } = useApp()
  return (i: Insight) => {
    const n = need(i)
    // The investigation is opened by the finding's own name, so it keeps its dates and filter.
    if (i.drill) return { button: LOOK[i.drill.kind] ?? 'See entries', act: () => go(drillRoute({ ...i.drill!, finding: i.id })) }
    if (n.to.startsWith('money?ids=')) return { button: 'See entries', act: () => go(drillRoute({ kind: 'txns', key: '', month: '', finding: i.id })) }
    return { button: n.button, act: () => go(n.to) }
  }
}

/** The two entries line for line, and a way to remove the extra one. */
function Duplicate({ ids }: { ids: string[] }) {
  const { db, store, canEdit, run } = useApp()
  const pair = duplicatePair(db, ids)
  if (!pair) return null
  const remove = () => {
    const what = `${pair.drop.description} on ${dateText(pair.drop.date)}`
    const warning = pair.bothImported ? '\n\nBoth came from the bank, so it may really have charged twice. Check the statement first. Importing that statement again would bring this entry back.' : ''
    if (confirm(`Are you sure? This removes one of the two entries: ${what}. It stops counting anywhere, and Undo brings it back.${warning}`))
      void run(() => store.apply(removeDuplicateOps(store.db, ids), 'Delete duplicate'), 'Duplicate deleted')
  }
  return (
    <div className="duplicate">
      <table className="compare wrap">
        <thead><tr><th><span className="sr">Field</span></th><th>Keep</th><th>Delete</th></tr></thead>
        <tbody>{pair.lines.map((x) => <tr key={x.label}><th>{x.label}{!x.same && <span className="warn"> · differs</span>}</th><td>{x.keep}</td><td>{x.drop}</td></tr>)}</tbody>
      </table>
      {canEdit && <button className="danger" onClick={remove}>Delete duplicate</button>}
    </div>
  )
}

export function InsightList({ items, limit = 6, empty = 'Nothing needs attention with the information recorded.' }: { items: Insight[]; limit?: number; empty?: string }) {
  const { store, today, canEdit, run } = useApp()
  const look = useLook()
  const [all, setAll] = useState(false)
  if (!items.length) return <Empty>{empty}</Empty>
  const aside = (i: Insight, days: number | null) => {
    const id = safeId(i.id)
    return run(() => store.apply([{ c: 'insightStates', id, v: { id, signature: i.signature, impact: i.impact ?? 0, until: days ? addDays(today, days) : '' } }], 'Set aside insight'), days ? 'Snoozed' : 'Dismissed. It returns only if the figures change materially.')
  }
  return (
    <>
      <ul className="insights">{items.slice(0, all ? items.length : limit).map((i) => {
        const n = need(i), to = look(i)
        const title = i.drill || ['diagnostic', 'progress', 'predictive'].includes(i.category ?? '') ? i.title : n.title
        return (
          <li key={i.id} className={i.level}>
            <div className="body">
              <p className="title"><span className="tag">{i.level === 'idea' && i.category !== 'opportunity' ? 'Note' : LEVEL[i.level]}</span>{friendlyDates(title, today)}{i.impact && i.basis && !title.includes('$') ? <span className="impact"> {money(i.impact)} {i.basis}</span> : null}</p>
              <p className="why">{friendlyDates(i.why, today)}</p>
              <div className="acts">
              <button className="quiet fix" onClick={to.act}>{to.button}</button>
              <details>
                <summary>{i.confidence === 'low' ? 'Low confidence · details' : 'Details'}</summary>
                {title === i.title ? null : <p>{friendlyDates(i.title, today)}</p>}
                {i.action && <p><b>You could:</b> {friendlyDates(i.action, today)}</p>}
                {i.id.startsWith('dup-') && <Duplicate ids={i.txnIds!} />}
                {i.period && <p className="muted">Compared: {i.period}.</p>}
                {!!i.evidence.length && !i.id.startsWith('dup-') && <dl>{i.evidence.map(([k, v]) => <div key={k}><dt>{friendlyDates(k, today)}</dt><dd>{friendlyDates(String(v), today)}</dd></div>)}</dl>}
                {canEdit && <div className="row"><button className="quiet" onClick={() => aside(i, 14)}>Snooze 2 weeks</button>{(i.level !== 'act' || i.id.startsWith('dup-')) && <button className="quiet" onClick={() => aside(i, null)}>{i.id.startsWith('dup-') ? 'Not a duplicate' : 'Dismiss'}</button>}</div>}
              </details>
              </div>
            </div>
          </li>)
      })}</ul>
      {items.length > limit && <button className="quiet" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${items.length}`}</button>}
    </>
  )
}

function Snapshot({ figures, onLook }: { figures: Figure[]; onLook: (id: string) => void }) {
  const { a } = useApp()
  return (
    <section className="snapshot" aria-label="Financial snapshot">{figures.map((f) => {
      const delta = f.value !== null && f.compare !== null ? f.value - f.compare : null
      const worse = delta !== null && (f.id === 'spending' ? delta > 0 : delta < 0)
      return (
        <button key={f.id} className="figure" onClick={() => onLook(f.id)} data-figure={f.id} title={f.why || undefined}>
          <span className="label">{f.id === 'income' ? 'Income' : f.label}{f.state !== 'recorded' && <span className="trust"> · {STATE_LABEL[f.state]}</span>}</span>
          <strong className={f.id === 'retained' && (f.value ?? 0) < 0 ? 'bad' : ''}>{f.value === null ? 'Unknown' : money(f.value)}</strong>
          {f.id === 'cash' ? <span className="note">{a.cash.everydayKnown && f.value !== null ? `${money(a.cash.safe.amount)} free after bills` : 'Today'}</span>
            : <span className="note">{delta === null ? (f.value === null ? '' : 'No comparison') : Math.abs(delta) < 100 ? 'About as usual' : <><b className={worse ? 'warn' : 'good'}>{delta > 0 ? '▲' : '▼'} {money(Math.abs(delta))}</b> vs usual</>}</span>}
        </button>)
    })}</section>
  )
}

/** One place for what the figures are compared with and what limits them. */
function Basis({ p, figures }: { p: Period; figures: Figure[] }) {
  const { a, today } = useApp()
  const notes = [...new Set(figures.filter((f) => f.id !== 'cash').flatMap((f) => (f.why && f.why !== p.why ? [f.why] : [])))]
  const cash = figures.find((f) => f.id === 'cash')!
  return (
    <p className="basis">
      <span>{p.label}{p.earlier.ranges.length ? `, compared with ${p.againstLabel.replace('a usual month, ', 'the average of ')}` : ''}.</span>
      {p.why && <span className="warn">{p.why}</span>}
      {notes.map((x) => <span key={x}>{x}</span>)}
      <span>Cash is today’s{a.cash.everydayKnown && a.cash.safe.until ? `, free until ${dateText(a.cash.safe.until, today)}` : ''}.{cash.why ? ` ${cash.why}` : ''}</span>
      {!p.why && !p.verified && !p.partial && <span>Not checked against statements.</span>}
    </p>
  )
}

const BY = [['category', 'Category'], ['merchant', 'Merchant'], ['cls', 'Spending type'], ['member', 'Household member'], ['project', 'Project'], ['recurring', 'Recurring or not']] as const
type By = (typeof BY)[number][0]
let shownBy: By = 'category'
let shownChoice: Choice | null = null
let shownCustom: Partial<Range> = {}

function Where({ l, p, lead, onLook }: { l: Ledger; p: Period; lead: string; onLook: (d: Drill) => void }) {
  const [by, setBy] = useState<By>(shownBy)
  const [all, setAll] = useState(false)
  const items = breakdown(l, p, by)
  const t = l.totalsIn(p.now)
  const total = items.reduce((n, i) => n + Math.max(0, i.value), 0)
  const label = (k: string) => (by === 'cls' ? className(k as SpendClass) : k === 'Other' && by === 'recurring' ? 'Not recurring' : k)
  const shown = items.slice(0, all || by === 'cls' ? items.length : 6)
  const rest = items.slice(shown.length)
  return (
    <Card title="Where our money goes" className="where" aside={<select aria-label="Group spending by" value={by} onChange={(e) => { shownBy = e.target.value as By; setBy(shownBy); setAll(false) }}>{BY.map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select>}>
      {lead && <p className="lead">{lead}</p>}
      {!items.length ? <Empty>No spending is recorded for this period.</Empty> : <>
        <ul className="bars spend">{shown.map((i) => (
          <li key={i.key}><button onClick={() => onLook({ kind: by, key: i.key, month: '' })}>
            <span className="name">{label(i.key)}</span><span className="value">{money(i.value)} <small>{total ? `${Math.round((Math.max(0, i.value) / total) * 100)}%` : ''}</small></span>
            <span className="track"><span className="fill" style={{ width: `${(Math.max(0, i.value) / Math.max(1, items[0].value)) * 100}%` }} /></span>
          </button></li>))}</ul>
        {!!rest.length && <button className="quiet" onClick={() => setAll(true)}>Show all {items.length} · {money(rest.reduce((n, i) => n + i.value, 0))} more</button>}
        {!!t.reimbursed && <dl className="reconcile"><div><dt>All of the above</dt><dd>{money(t.gross)}</dd></div><div><dt>Less reimbursements (not assigned)</dt><dd>−{money(t.reimbursed)}</dd></div><div><dt><b>Spending</b></dt><dd><b>{money(t.spending)}</b></dd></div></dl>}
      </>}
    </Card>
  )
}

const STATUS_MARK = { good: '✓', improving: '↗', watch: '●', act: '▲', risk: '▲', unknown: '?' }

function Intentions({ l }: { l: Ledger }) {
  const { db, store, canEdit, run, go } = useApp()
  const rows = intentions(db).map((i) => progress(l, i))
  const add = (kind: IntentionKind) => run(() => store.apply(trackOps(store.db, kind, sinceMonth(l)), 'Track a change'), 'Tracking it')
  const open: [IntentionKind, string][] = [['retain', 'Keep more of our income'], ['primary', 'Live on regular income'], ['recurring', 'Reduce recurring extras']]
  const missing = open.filter(([k]) => !rows.some((r) => r.intention.kind === k))
  return (
    <div className="intentions">
      <h3>Changes we are working on</h3>
      {rows.length ? <ul className="lines">{rows.map((r) => <li key={r.intention.id}>
        <span><b>{r.title}</b><br /><small className={r.status === 'sustained' || r.status === 'improving' ? 'good' : r.status === 'slipping' ? 'warn' : 'muted'}>{r.summary}{r.baseline && ` Before: ${r.baseline}.`}</small></span>
        {canEdit && <button className="quiet" aria-label={`Stop tracking: ${r.title}`} onClick={() => run(() => store.apply(stopOps(store.db, r.intention.id), 'Stop tracking'), 'No longer tracked')}>Stop</button>}
      </li>)}</ul> : <p className="muted">None yet. Open any category above to track spending less there. No budget is needed.</p>}
      {canEdit && !!missing.length && <div className="chips">{missing.map(([k, label]) => <button key={k} className="chip" onClick={() => add(k)}>+ {label}</button>)}</div>}
      <button className="quiet" onClick={() => go('money?tab=Budget')}>Monthly targets</button>
    </div>
  )
}

function Progress({ l }: { l: Ledger }) {
  const { db, a, today, go } = useApp()
  const sure = settled(db, today), known = hasWealth(db)
  const goals = a.plan.chosen.goals
  const dates: [string, string][] = [
    ...a.plan.chosen.payoffs.filter((p: any) => p.date && !p.excluded).map((p: any): [string, string] => [`${p.name} paid off`, p.date]),
    ...goals.filter((g: any) => g.date && g.allocated < g.target).map((g: any): [string, string] => [`${g.name} funded`, g.date]),
  ].sort((x, y) => x[1].localeCompare(y[1]))
  const horizons = a.plan.monthly ? a.scenarios.results[0]?.horizons.filter((h: any) => [3, 6, 12].includes(h.months)) ?? [] : []
  const soon = a.cash.events.filter((e: any) => e.amount < 0 && e.date <= addDays(today, 14))
  const later = a.cash.safe.until ? largestLater(db, a.cash.safe.until, today) : null
  const checks = conditions(db, a, money)
  const totals = a.wealth.totals, last = a.wealth.history.at(-2)
  const stale = a.wealth.lines.filter((x: any) => x.stale)
  return (
    <Card title="Progress" className="progress" aside={<><button className="quiet" onClick={() => go('plan')}>Plan</button><button className="quiet" onClick={() => go('wealth')}>Wealth</button></>}>
      <Intentions l={l} />
      <Fold title="Goals, debt and outlook (from today)">
      <div className="columns">
        <div>
          <h3>Goals and debt</h3>
          {a.plan.backing.filter((b: any) => b.deficit > 0).map((b: any) => <p key={b.account} className="error">{b.account} holds {money(b.balance)} but {money(b.claimed)} is promised from it.</p>)}
          {goals.length ? <Bars items={goals.map((g: any) => ({ key: g.name, value: g.allocated, mark: g.target }))} format={(v) => money(v)} /> : <p className="muted">No savings goals yet. <button className="quiet" onClick={() => go('plan?tab=Goals and debt')}>Add one</button></p>}
          {!!dates.length && <ul className="lines">{dates.slice(0, 4).map(([name, date]) => <li key={name}><span>{name}</span><b>{dateText(date)}</b></li>)}</ul>}
        </div>
        <div>
          <h3>Looking ahead</h3>
          {!sure && <p className="muted">Set what you usually spend, or import two months, to project savings and debt.</p>}
          {sure && !!horizons.length && <><table className="compare">
            <thead><tr><th>In</th><th className="num">Savings</th><th className="num">Debt</th></tr></thead>
            <tbody>{horizons.map((h: any) => <tr key={h.months}><th>{h.months} mo</th><td className="num">{money(h.savings)}</td><td className="num">{money(h.debt)}</td></tr>)}</tbody>
          </table><p className="muted">Projected on the current plan and your assumptions.</p></>}
          {sure && !horizons.length && <p className="muted">Add pay and usual spending to project ahead.</p>}
          <ul className="lines">
            <li><span>Net worth{known && last ? <><br /><small>{totals.net >= last.net ? '▲' : '▼'} {money(Math.abs(totals.net - last.net))} since {dateText(last.date)}</small></> : null}{stale.length ? <><br /><small className="warn">{stale.length} old value{stale.length > 1 ? 's' : ''}</small></> : null}</span><b>{known ? money(totals.net) : 'Unknown'}</b></li>
            {later && <li><span>Still ahead: {later.label}<br /><small>{dateText(later.date)}</small></span><b>{money(later.amount)}</b></li>}
          </ul>
          <BalancesButton className="quiet" />
        </div>
      </div>
      </Fold>
      <Fold title={soon.length ? `Next 14 days · ${soon.length} payment${soon.length === 1 ? '' : 's'}, ${money(-soon.reduce((n: number, e: any) => n + e.amount, 0))}` : 'Next 14 days · nothing due'}>
        {soon.length ? <ul className="lines">{soon.slice(0, 8).map((e: any) => <li key={e.label + e.date}><span>{e.label}{e.overdue && <em className="bad"> overdue</em>}</span><span className="muted">{dateText(e.date)}</span><b>{money(-e.amount)}</b></li>)}</ul> : <Empty>Nothing scheduled. Add bills under Money, Income and bills.</Empty>}
      </Fold>
      <Fold title="Before extra work is optional">
        <ul className="lines">{checks.map(([name, ok, note]) => <li key={name}><span>{ok === null ? '? ' : ok ? '✓ ' : '✗ '}{name}<br /><small>{note}</small></span></li>)}</ul>
      </Fold>
    </Card>
  )
}

/** What happened since a review more than two weeks ago. */
function SinceAway({ l, onLook }: { l: Ledger; onLook: (d: Drill) => void }) {
  const { db, today } = useApp()
  const last = lastReview(db)
  if (!last || dayGap(last, today) <= 14) return null
  const rows = l.rows.filter((r) => r.flow === 'Spending' && r.date > last)
  const big = [...rows].sort((a, b) => b.amount - a.amount).slice(0, 3)
  return (
    <Card title={`Since your review on ${dateText(last)}`}>
      <p><b>{money(rows.reduce((n, r) => n + r.amount, 0))}</b> spent in {new Set(rows.map((r) => r.txnId)).size} entries. {big.length ? 'The largest:' : 'Nothing new is recorded.'}</p>
      <ul className="lines">{big.map((r) => <li key={r.txnId + r.categoryId}><button className="row-link" onClick={() => onLook({ kind: 'txns', key: r.txnId, month: '' })}><span>{r.merchant}<br /><small>{dateText(r.date)} · {r.category}</small></span><b>{money(r.amount)}</b></button></li>)}</ul>
    </Card>
  )
}

export default function Home({ params }: { params: URLSearchParams }) {
  const { db, a, today, go } = useApp()
  const l = useMemo(() => ledger(db, a, today), [db, a, today])
  const due = reviewDue(db, today)
  const [chosen, setChoice] = useState<Choice | null>(shownChoice)
  const [custom, setCustom] = useState<Partial<Range>>(shownCustom)
  // Last calendar month unless nothing at all is recorded for it.
  const choice = chosen ?? (choosePeriod(l, 'last').current.ranges.some((r) => l.rows.some((x) => x.date >= r.from && x.date <= r.to)) ? 'last' : 'now')
  const p = useMemo(() => choosePeriod(l, choice, custom), [l, choice, custom])
  const all = useMemo(() => buildInsights(db, a, today, l, p), [db, a, today, l, p])
  const insights = useMemo(() => visible(db, all, today), [db, all, today])
  const brief = useMemo(() => briefing(db, a, today), [db, a, today])
  const figures = snapshot(db, a, l, p)
  const words = picture(db, a, l, p)
  const states = health(db, a, l)

  // Each finding is shown once. Only a threat to paying the bills goes above spending.
  const critical = insights.filter((i) => i.level === 'act' && i.domain === 'stability').slice(0, 2)
  const needs = insights.filter((i) => !critical.includes(i) && (i.level === 'act' || i.blocking || i.category === 'risk')).slice(0, 3)
  const rest = insights.filter((i) => !needs.includes(i) && !critical.includes(i))
  const changing = rest.filter((i) => i.category === 'diagnostic' || i.category === 'progress' || i.category === 'predictive')
  const chances = rest.filter((i) => i.category === 'opportunity')

  const drill = params.get('drill') ? { kind: params.get('drill') as Drill['kind'], key: params.get('key') ?? '', month: params.get('month') ?? '' } : null
  const finding = drill && all.find((i) => i.id === params.get('finding'))
  const ids = finding && !finding.scope && finding.txnIds ? new Set(finding.txnIds) : null
  const scope = finding?.scope ?? (ids ? { current: { ranges: [{ from: '0000-01-01', to: today }], factor: 1 }, earlier: { ranges: [], factor: 1 }, label: '', againstLabel: '', note: '', match: (r: { txnId: string }) => ids.has(r.txnId) } : undefined)
  const onLook = (d: Drill) => go(drillRoute(d))
  const figure = (id: string) => (id === 'cash' ? go('money?tab=Income and bills') : onLook({ kind: id === 'spending' ? 'month' : id === 'retained' ? 'retained' : 'income', key: 'all', month: '' }))
  const pick = (next: Choice) => {
    if (next === 'custom' && !custom.from) setCustom((shownCustom = { from: p.now.from, to: p.now.to > today ? today : p.now.to }))
    shownChoice = next; setChoice(next)
  }
  const dates = (patch: Partial<Range>) => setCustom((shownCustom = { ...custom, ...patch }))
  const trend = l.months.slice(-12)
  return (
    <div className="home">
      <Checklist when="starting" />
      <div className="home-bar">
        <label className="period"><span className="sr">Period</span>
          <select value={choice} onChange={(e) => pick(e.target.value as Choice)}>{CHOICES.map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select></label>
        {choice === 'custom' && <span className="row dates"><input type="date" aria-label="From" max={today} value={custom.from ?? ''} onChange={(e) => dates({ from: e.target.value })} /><input type="date" aria-label="To" max={today} value={custom.to ?? ''} onChange={(e) => dates({ to: e.target.value })} /></span>}
        <button className={due ? '' : 'quiet'} onClick={() => go(`review?kind=${due ?? 'weekly'}`)}>{due ? `${due === 'monthly' ? 'Monthly' : 'Weekly'} review due` : 'Review'}</button>
      </div>
      <Snapshot figures={figures} onLook={figure} />
      <Basis p={p} figures={figures} />
      {!!critical.length && <Card className="critical"><InsightList items={critical} limit={2} /></Card>}
      <div className="home-grid">
        <div className="a-where"><Where l={l} p={p} lead={words.spending} onLook={onLook} /></div>
        <Card title="Income and spending" className="a-trend" aside={<span className="muted">Last {trend.length} months</span>}>
          {trend.length ? <IncomeSpending l={l} months={trend} onPick={(m) => onLook({ kind: 'month', key: '', month: m })} /> : <Empty>Import transactions to see the trend.</Empty>}
        </Card>
        <Card title="What's changing" className="a-changing" aside={<span className="muted">{p.label}</span>}>
          <InsightList items={changing} limit={3} empty={!p.earlier.ranges.length ? 'There is no comparable earlier period for these dates.' : 'No change stands out from your usual.'} />
        </Card>
        <Card title="Needs attention" className="a-needs"><InsightList items={needs} limit={3} /></Card>
        <Card title="Financial health" className="a-health" aside={<span className="muted">As of today</span>}>
          {words.coverage && <p className="lead">{words.coverage}</p>}
          <ul className="health">{states.map((h) => <li key={h.id}>
            <button onClick={() => go(h.to)}>
              <span className="dim">{h.title}</span>
              <span className={`state ${h.status}`}><i aria-hidden="true">{STATUS_MARK[h.status]}</i> {HEALTH_LABEL[h.status]}</span>
              <span className="value">{h.value}</span>
              <span className="conf">{h.confidence}</span>
            </button>
          </li>)}</ul>
        </Card>
        <Card title="Ways to spend with intention" className="a-chances"><InsightList items={chances} limit={3} empty="None found in the records. Nothing has to change." /></Card>
        <div className="a-progress"><Progress l={l} /></div>
      </div>
      <SinceAway l={l} onLook={onLook} />
      {!!rest.length && <Fold title={`All findings · ${insights.length}`}><Card><InsightList items={insights} limit={12} /></Card></Fold>}
      {!!l.lastComplete && <Fold title={brief.title}><Card title="Briefing"><div className="prose">{brief.lines.map((x) => <p key={x}>{friendlyDates(x, today)}</p>)}</div></Card></Fold>}
      <Checklist when="done" />
      {drill && <Investigate key={params.toString()} l={l} drill={drill} period={p} scope={scope} title={finding ? friendlyDates(finding.title, today) : undefined} onClose={() => (history.state?.inApp ? history.back() : go('home'))} />}
    </div>
  )
}
