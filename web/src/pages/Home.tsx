import { useMemo, useState } from 'react'
import { useApp } from '../ui/app.tsx'
import { Checklist } from '../ui/setup.tsx'
import { Card, Stat, Empty, Bars } from '../ui/kit.tsx'
import { money, pct, addDays, monthName } from '../data/format.ts'
import { briefing, buildInsights, safeId, visible, type Insight } from '../logic/insights.ts'

const LEVEL = { act: 'Act', watch: 'Watch', idea: 'Opportunity', data: 'Missing information' }

export function InsightList({ items, limit = 6 }: { items: Insight[]; limit?: number }) {
  const { store, go, today, canEdit, run } = useApp()
  const [all, setAll] = useState(false)
  if (!items.length) return <Empty>Nothing needs attention with the information recorded.</Empty>
  const aside = (i: Insight, days: number | null) => {
    const id = safeId(i.id)
    return run(() => store.apply([{ c: 'insightStates', id, v: { id, signature: i.signature, impact: i.impact ?? 0, until: days ? addDays(today, days) : '' } }], 'Set aside insight'), days ? 'Snoozed' : 'Dismissed. It returns only if the figures change materially.')
  }
  return (
    <>
      <ul className="insights">{items.slice(0, all ? items.length : limit).map((i) => (
        <li key={i.id} className={i.level}>
          <details>
            <summary><span className="tag">{LEVEL[i.level]}</span><span className="title">{i.title}</span>{i.impact ? <span className="impact">{money(i.impact)} {i.basis}</span> : null}</summary>
            <p>{i.why}</p>
            {i.action && <p><b>You could:</b> {i.action}</p>}
            {!!i.evidence.length && <dl>{i.evidence.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
            <div className="row">
              {i.txnIds?.length ? <button className="quiet" onClick={() => go(`money?ids=${i.txnIds!.slice(0, 40).join(',')}`)}>See the {i.txnIds.length} transactions</button> : null}
              {i.go === 'documents' && <button className="quiet" onClick={() => go('documents')}>Open Documents</button>}
              {(i.go === 'money') && !i.txnIds && <button className="quiet" onClick={() => go('money')}>Open Money</button>}
              {canEdit && <><button className="quiet" onClick={() => aside(i, 14)}>Snooze 2 weeks</button>{i.level !== 'act' && <button className="quiet" onClick={() => aside(i, null)}>Dismiss</button>}</>}
            </div>
          </details>
        </li>))}</ul>
      {items.length > limit && <button className="quiet" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${items.length}`}</button>}
    </>
  )
}

export default function Home() {
  const { db, a, today, go } = useApp()
  const insights = useMemo(() => visible(db, buildInsights(db, a, today), today), [db, a, today])
  const brief = useMemo(() => briefing(db, a, today), [db, a, today])
  const month = today.slice(0, 7)
  const soon = a.cash.events.filter((e: any) => e.amount < 0 && e.date <= addDays(today, 14)).slice(0, 6)
  const goals = a.plan.chosen.goals
  const spent = a.spending.spendingTotal
  return (
    <>
      <Checklist />
      <div className="stats hero">
        <Stat label={`Safe to spend until ${a.cash.safe.until || 'next pay'}`} value={a.cash.everydayKnown ? money(a.cash.safe.amount) : 'Unknown'} tone={a.cash.safe.amount < 0 ? 'bad' : undefined} note={a.cash.everydayKnown ? 'After bills, reserves and your cash floor' : 'Import transactions or set budget targets'} />
        <Stat label="Net worth" value={money(a.wealth.totals.net)} note={`Debts ${money(a.plan.totalDebt)}`} />
        <Stat label={`Spent in ${monthName(month)}`} value={money(spent)} note={a.budget.baseline ? `${pct(Math.round((spent * 10000) / a.budget.baseline))} of baseline take-home` : 'Baseline unknown'} />
        <Stat label="Emergency and savings" value={money(goals.reduce((n: number, g: any) => n + g.allocated, 0))} note={`Tax reserve ${money(a.plan.taxReserve)}${a.taxReserve.totalGap > 0 ? `, ${money(a.taxReserve.totalGap)} short` : ''}`} />
      </div>
      <div className="grid">
        <Card title="What needs attention" className="span2"><InsightList items={insights} /></Card>
        <Card title={brief.title}><div className="prose">{brief.lines.map((l) => <p key={l}>{l}</p>)}</div></Card>
        <Card title="Due in the next two weeks" aside={<button className="quiet" onClick={() => go('money?tab=Bills')}>All bills</button>}>
          {soon.length ? <ul className="lines">{soon.map((e: any) => <li key={e.label + e.date}><span>{e.label}{e.overdue && <em className="bad"> overdue</em>}</span><span className="muted">{e.date}</span><b>{money(-e.amount)}</b></li>)}</ul> : <Empty>Nothing scheduled. Add bills under Money.</Empty>}
        </Card>
        <Card title="Goals" aside={<button className="quiet" onClick={() => go('plan')}>Plan</button>}>
          <Bars items={goals.map((g: any) => ({ key: g.name, value: g.allocated, mark: g.target }))} format={(v) => money(v)} />
          {!goals.length && <Empty>No savings goals yet.</Empty>}
        </Card>
      </div>
    </>
  )
}
