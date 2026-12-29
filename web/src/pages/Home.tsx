import { useMemo, useState, type ReactNode } from 'react'
import { useApp } from '../ui/app.tsx'
import { BalancesButton } from '../ui/balances.tsx'
import { coverage, conditions, largestLater, spendingChanges, hasWealth, settled } from '../logic/home.ts'
import { addMonths } from '../data/format.ts'
import { reviewDue } from '../logic/review.ts'
import { Checklist } from '../ui/setup.tsx'
import { Card, Empty, Bars, Fold } from '../ui/kit.tsx'
import { money, pct, addDays, monthName, dateText, friendlyDates } from '../data/format.ts'
import { AffordButton } from '../ui/afford.tsx'
import { need } from '../logic/needs.ts'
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
      <ul className="insights">{items.slice(0, all ? items.length : limit).map((i) => {
        const n = need(i)
        return (
        <li key={i.id} className={i.level}>
          <details>
            <summary><span className="tag">{LEVEL[i.level]}</span><span className="title">{friendlyDates(n.title, today)}</span>{i.impact ? <span className="impact">{money(i.impact)} {i.basis}</span> : null}</summary>
            <p>{n.title === i.title ? '' : `${friendlyDates(i.title, today).replace(/\.$/, '')}. `}{friendlyDates(i.why, today)}</p>
            {i.action && <p><b>You could:</b> {friendlyDates(i.action, today)}</p>}
            {!!i.evidence.length && <dl>{i.evidence.map(([k, v]) => <div key={k}><dt>{friendlyDates(k, today)}</dt><dd>{friendlyDates(String(v), today)}</dd></div>)}</dl>}
            <div className="row">
              {canEdit && <><button className="quiet" onClick={() => aside(i, 14)}>Snooze 2 weeks</button>{i.level !== 'act' && <button className="quiet" onClick={() => aside(i, null)}>Dismiss</button>}</>}
            </div>
          </details>
          <button className="quiet fix" onClick={() => go(n.to)}>{n.button}</button>
        </li>)
      })}</ul>
      {items.length > limit && <button className="quiet" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${items.length}`}</button>}
    </>
  )
}

/** A headline figure that opens into what it is made of. */
function Tile({ label, value, note, tone, children }: { label: string; value: string; note: ReactNode; tone?: 'good' | 'warn' | 'bad'; children: ReactNode }) {
  return (
    <details className="tile">
      <summary><span className="label">{label}</span><strong className={tone ?? ''}>{value}</strong><span className="note">{note}</span></summary>
      {children}
    </details>
  )
}

const Parts = ({ rows }: { rows: [string, string][] }) => <ul className="lines">{rows.map(([k, v]) => <li key={k}><span>{k}</span><b>{v}</b></li>)}</ul>

export default function Home() {
  const { db, a, today, go } = useApp()
  const due = reviewDue(db, today)
  const insights = useMemo(() => visible(db, buildInsights(db, a, today), today), [db, a, today])
  const brief = useMemo(() => briefing(db, a, today), [db, a, today])
  const spent = useMemo(() => spendingChanges(db, today), [db, today])
  const safe = a.cash.safe, cover = coverage(a), totals = a.wealth.totals
  const checks = conditions(db, a, money)
  const known = hasWealth(db), sure = settled(db, today)
  const lastMonth = addMonths(today.slice(0, 7), -1)
  const briefed = [...db.txns.values()].some((t) => String(t.date).startsWith(lastMonth) && !t.postings.some((p: any) => p.accountId === 'opening-balances'))
  const toDo = checks.filter(([, ok]) => ok !== true).length
  const last = a.wealth.history.at(-2)
  const stale = a.wealth.lines.filter((l: any) => l.stale)
  const later = safe.until ? largestLater(db, safe.until, today) : null
  const extraOptional = cover && sure && cover.bp >= 10000 && !toDo
  const rise = spent ? spent.changes.find((c) => (spent.total >= spent.before ? c.now > c.before : c.now < c.before)) : undefined
  const soon = a.cash.events.filter((e: any) => e.amount < 0 && e.date <= addDays(today, 14))
  const goals = a.plan.chosen.goals
  const horizons = a.plan.monthly ? a.scenarios.results[0]?.horizons.filter((h: any) => [3, 6, 12, 24].includes(h.months)) ?? [] : []
  const dates: [string, string][] = [
    ...a.plan.chosen.payoffs.filter((p: any) => p.date && !p.excluded).map((p: any): [string, string] => [`${p.name} paid off`, p.date]),
    ...goals.filter((g: any) => g.date && g.allocated < g.target).map((g: any): [string, string] => [`${g.name} funded`, g.date]),
  ].sort((x, y) => x[1].localeCompare(y[1]))
  return (
    <>
      <Checklist when="starting" />
      <div className="home">
        <Tile label={safe.until ? `Free until ${dateText(safe.until)}` : 'Free until next pay'} value={a.cash.everydayKnown ? money(safe.amount) : 'Unknown'} tone={a.cash.everydayKnown && safe.amount < 0 ? 'bad' : undefined}
          note={<>{a.cash.everydayKnown ? `Cash ${money(safe.cash)} · committed ${money(safe.cash - safe.amount)}${sure ? '' : ' · early estimate: set usual spending'}` : 'Import transactions or set targets'}
            {later && <><br />Still ahead: {later.label} {money(later.amount)}, {dateText(later.date)}</>}</>}>
          <Parts rows={[['Cash and checking', money(safe.cash)], ...safe.obligations.map((o: any): [string, string] => [`${o.label}, ${dateText(o.dueDate)}`, money(-o.amount)]), ['Reserved', money(-safe.reserved)], ['Cash floor', money(-safe.floor)], ['Everyday spending until then', safe.everyday === null ? 'Unknown' : money(-safe.everyday)]]} />
          <button className="quiet" onClick={() => go('money?tab=Income and bills')}>Bills and forecast</button>
        </Tile>
        <Tile label="Regular pay covers the month" value={cover === null ? 'Unknown' : cover.bp >= 10000 ? 'Yes' : 'No'} tone={cover && sure ? (cover.bp >= 10000 ? 'good' : 'warn') : undefined}
          note={cover === null ? 'Needs pay and spending' : `${money(cover.baseline)} in · ${money(cover.required)} needed · ${!sure ? 'early estimate: set usual spending' : extraOptional ? 'extra work optional' : toDo ? `${toDo} to do before extra work is optional` : 'extra work still needed'}`}>
          <ul className="lines">{checks.map(([name, ok, note]) => <li key={name}><span>{ok === null ? '? ' : ok ? '✓ ' : '✗ '}{name}<br /><small>{note}</small></span></li>)}</ul>
          <button className="quiet" onClick={() => go('plan')}>Test stepping back</button>
        </Tile>
        <Card title="Needs you" aside={<button className={due ? '' : 'quiet'} onClick={() => go(`review?kind=${due ?? 'weekly'}`)}>{due ? `${due === 'monthly' ? 'Monthly' : 'Weekly'} review due` : 'Review'}</button>}><InsightList items={insights} limit={3} /></Card>
        <section className="changed" aria-label="What changed">
          <h2>What changed</h2>
          <Tile label={spent ? `Spending in ${monthName(spent.month)}` : 'Spending'} value={spent ? (spent.total === spent.before ? 'No change' : `${spent.total > spent.before ? '▲' : '▼'} ${money(Math.abs(spent.total - spent.before))}`) : 'Unknown'}
            note={!spent ? 'Two full months are needed to compare' : `${money(spent.total)}, against ${monthName(spent.prior)}${rise ? ` · mostly ${rise.name}` : ''}`}>
            {spent && <Parts rows={spent.changes.map((c): [string, string] => [c.name, `${c.now > c.before ? '▲' : '▼'} ${money(Math.abs(c.now - c.before))}`])} />}
            <button className="quiet" onClick={() => go('explore')}>Explore</button>
          </Tile>
          <Tile label="Net worth" value={known ? money(totals.net) : 'Unknown'} note={!known ? 'Enter your balances' : [last ? `${totals.net >= last.net ? '▲' : '▼'} ${money(Math.abs(totals.net - last.net))} since ${dateText(last.date)}` : `debts ${money(totals.debts)}`, stale.length ? `${stale.length} old` : ''].filter(Boolean).join(' · ')}>
            <Parts rows={[['Liquid', money(totals.liquid)], ['Retirement', money(totals.retirement)], ['Property and other', money(totals.property)], ['Debts', money(-totals.debts)]]} />
            {!!stale.length && <p className="warn">Old values: {stale.map((l: any) => l.name).join(', ')}.</p>}
            <div className="row"><BalancesButton /><button className="quiet" onClick={() => go('wealth')}>Every item</button></div>
          </Tile>
        </section>
      </div>
      <div className="home-more">
        <Fold title={soon.length ? `Coming up · ${soon.length} payment${soon.length === 1 ? '' : 's'}, ${money(-soon.reduce((n: number, e: any) => n + e.amount, 0))}` : 'Coming up · nothing in 14 days'}>
          <Card title="Next 14 days" aside={<button className="quiet" onClick={() => go('money?tab=Income and bills')}>All bills</button>}>
            {soon.length ? <ul className="lines">{soon.slice(0, 6).map((e: any) => <li key={e.label + e.date}><span>{e.label}{e.overdue && <em className="bad"> overdue</em>}</span><span className="muted">{dateText(e.date)}</span><b>{money(-e.amount)}</b></li>)}</ul>
              : <Empty>Nothing scheduled. Add bills under Money, Income and bills.</Empty>}
          </Card>
        </Fold>
        <Fold title="Ahead">
          <Card title="Ahead" aside={<><AffordButton /><button className="quiet" onClick={() => go('plan')}>Plan</button></>}>
            {!!dates.length && <Parts rows={dates.slice(0, 4).map(([name, date]): [string, string] => [name, dateText(date)])} />}
            {!sure && !!horizons.length && <p className="muted">Set what you usually spend, or import two months, to see savings and debt ahead.</p>}
            {sure && !!horizons.length && <table className="compare">
              <thead><tr><th>In</th><th className="num">Savings</th><th className="num">Debt</th><th className="num">Net worth</th></tr></thead>
              <tbody>{horizons.map((h: any) => <tr key={h.months}><th>{h.months} mo</th><td className="num">{money(h.savings)}</td><td className="num">{money(h.debt)}</td><td className="num">{money(h.netWorth)}</td></tr>)}</tbody>
            </table>}
            {!horizons.length && !dates.length && <Empty>Add pay, spending and goals to see what is ahead.</Empty>}
            {sure && !!horizons.length && <p className="muted">On the current plan and your own assumptions; not a promise.</p>}
          </Card>
        </Fold>
        <Fold title="Goals">
          <Card title="Goals" aside={<button className="quiet" onClick={() => go('plan?tab=Goals and debt')}>Edit</button>}>
            {a.plan.backing.filter((b: any) => b.deficit > 0).map((b: any) => <p key={b.account} className="error">{b.account} holds {money(b.balance)} but {money(b.claimed)} is promised from it.</p>)}
            <Bars items={goals.map((g: any) => ({ key: g.name, value: g.allocated, mark: g.target }))} format={(v) => money(v)} />
            {!goals.length && <Empty>No savings goals yet.</Empty>}
          </Card>
        </Fold>
        {briefed && <Fold title={brief.title}><Card title="Briefing"><div className="prose">{brief.lines.map((l) => <p key={l}>{friendlyDates(l, today)}</p>)}</div></Card></Fold>}
      </div>
      <Checklist when="done" />
    </>
  )
}
