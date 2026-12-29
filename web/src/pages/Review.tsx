import { useEffect, useMemo, useState } from 'react'
import { addDays, money, monthName, dateText } from '../data/format.ts'
import { list, type Txn } from '../data/model.ts'
import { differences } from '../logic/balances.ts'
import { debtsOwed } from '../logic/debtpay.ts'
import { coverage as statements } from '../logic/documents.ts'
import { spendingChanges } from '../logic/home.ts'
import { buildInsights, safeId } from '../logic/insights.ts'
import { categoriseOps, finishOps, lastReview, sinceLast, uncategorised, type Kind } from '../logic/review.ts'
import { categorySide, moneySide } from '../logic/rules.ts'
import { useApp } from '../ui/app.tsx'
import { BalancesButton } from '../ui/balances.tsx'
import { Card, Empty } from '../ui/kit.tsx'

const STEPS: Record<Kind, string[]> = {
  weekly: ['New entries', 'Name the unnamed', 'Bills coming'],
  monthly: ['Statements', 'Name the unnamed', 'Balances', 'Bills that changed', 'What changed'],
}

function NewEntries() {
  const { db, today, go } = useApp()
  const s = sinceLast(db, today)
  return (
    <>
      <p><b>{s.txns.length}</b> dated after {dateText(s.date)}: {money(s.out)} out, {money(s.in)} in.</p>
      {s.txns.length ? <ul className="lines">{s.txns.slice(0, 30).map((t) => <li key={t.id}><span>{t.description}<br /><small>{dateText(t.date)} · {db.accounts.get(categorySide(db, t)?.accountId ?? '')?.name ?? 'Transfer'}</small></span><b>{money(moneySide(db, t)?.amount ?? 0, true)}</b></li>)}</ul> : <Empty>Nothing new. Use + Add, or import a statement under Documents.</Empty>}
      {!!s.txns.length && <button className="quiet" onClick={() => go(`money?ids=${s.txns.slice(0, 40).map((t) => t.id).join(',')}`)}>Something is wrong: open these</button>}
    </>
  )
}

function Unnamed() {
  const { db, store, canEdit, run } = useApp()
  const rows = uncategorised(db)
  const choices = (t: Txn) => list(db, 'accounts').filter((x) => x.kind === ((moneySide(db, t)?.amount ?? 0) > 0 ? 'income' : 'expense') && !x.closed && !x.id.startsWith('uncategorized'))
  const paysDebt = (t: Txn) => ((moneySide(db, t)?.amount ?? 0) < 0 && db.accounts.get(moneySide(db, t)!.accountId)?.kind === 'asset' ? debtsOwed(db) : [])
  const name = (t: Txn, categoryId: string) => {
    const ops = categoriseOps(store.db, t.id, categoryId)
    const named = ops.filter((o) => !o.id.startsWith('open-')).length
    void run(() => store.apply(ops, 'Categorise'), named > 1 ? `Named ${named} entries from this payee` : 'Named')
  }
  if (!rows.length) return db.txns.size ? <p className="good">✓ Everything has a category.</p> : <Empty>No entries yet.</Empty>
  return (
    <>
      <p className="muted">{rows.length} to name. Choosing one also names the others from the same payee.</p>
      <ul className="lines">{rows.slice(0, 10).map((t) => <li key={t.id}>
        <span>{t.description}<br /><small>{dateText(t.date)} · {money(moneySide(db, t)?.amount ?? 0, true)}</small></span>
        {canEdit && <select aria-label={`Category for ${t.description}`} value="" onChange={(e) => name(t, e.target.value)}><option value="">Category…</option>{choices(t).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}{paysDebt(t).map((x) => <option key={x.id} value={x.id}>Payment to {x.name}</option>)}</select>}
      </li>)}</ul>
    </>
  )
}

function BillsComing() {
  const { a, today, store, canEdit, run } = useApp()
  const soon = a.cash.events.filter((e: any) => e.amount < 0 && e.date <= addDays(today, 14))
  if (!soon.length) return <Empty>Nothing falls due in the next 14 days.</Empty>
  const paid = (e: any) => {
    const id = safeId(`${e.scheduleId}|${e.dueDate}`)
    void run(() => store.apply([{ c: 'done', id, v: { id, scheduleId: e.scheduleId, dueDate: e.dueDate } }], 'Mark dealt with'), 'Marked as dealt with')
  }
  return <ul className="lines">{soon.map((e: any) => <li key={e.label + e.date}><span>{e.label}{e.overdue && <em className="bad"> overdue</em>}<br /><small>{dateText(e.date)}</small></span><b>{money(-e.amount)}</b>{canEdit && e.scheduleId && <button className="quiet" onClick={() => paid(e)}>Done</button>}</li>)}</ul>
}

function Statements() {
  const { db, today, go } = useApp()
  const behind = statements(db, today).map((c) => ({ name: c.account.name as string, months: c.missing.filter((m) => m < today.slice(0, 7)) })).filter((c) => c.months.length)
  return (
    <>
      {behind.length ? <ul className="lines">{behind.map((c) => <li key={c.name}><span>{c.name}<br /><small>nothing for {c.months.map(monthName).join(', ')}</small></span></li>)}</ul> : db.batches.size ? <p className="good">✓ No month is missing from your bank and card accounts.</p> : <Empty>No statements have been imported yet.</Empty>}
      <p className="muted">Import last month's statements, then come back: your place is kept.</p>
      <button className="quiet" onClick={() => go('documents')}>Open Documents</button>
    </>
  )
}

function Balances() {
  const { db, a, today } = useApp()
  const month = today.slice(0, 7)
  const checked: Record<string, { date: string }> = db.settings.get('balanceChecks')?.value ?? {}
  const rows = [...a.wealth.lines].map((l: any) => ({ id: l.id, name: l.name as string, when: (l.asOf ?? checked[l.id]?.date ?? null) as string | null }))
  const behind = rows.filter((r) => r.when?.slice(0, 7) !== month)
  const off = differences(db)
  return (
    <>
      {behind.length ? <><p>{behind.length} not updated or checked this month:</p><ul className="lines">{behind.map((r) => <li key={r.id}><span>{r.name}</span><span className="muted">{r.when ? `last ${dateText(r.when)}` : 'never'}</span></li>)}</ul></> : rows.length ? <p className="good">✓ Every balance was updated or checked this month.</p> : <Empty>No balances entered yet.</Empty>}
      {off.map((d) => <p key={d.id} className="warn">{d.name} differs from its statement by {money(Math.abs(d.difference), true)}.</p>)}
      <BalancesButton />
    </>
  )
}

function BillChanges() {
  const { db, a, today, go } = useApp()
  const changed = useMemo(() => buildInsights(db, a, today).filter((i) => i.id.startsWith('price-')), [db, a, today])
  return (
    <>
      {changed.length ? <ul className="lines">{changed.map((i) => <li key={i.id}><span>{i.title}<br /><small>{i.why}</small></span></li>)}</ul> : db.txns.size ? <p className="good">✓ No repeating charge went up.</p> : <Empty>Nothing recorded to compare yet.</Empty>}
      {a.cash.duplicates.map((d: any) => <p key={d.scheduleId} className="warn">“{d.name}” looks like pay already counted from {d.employer}.</p>)}
      <button className="quiet" onClick={() => go('money?tab=Income and bills')}>Open bills</button>
    </>
  )
}

function Changed() {
  const { db, a, today } = useApp()
  const spent = spendingChanges(db, today)
  const last = a.wealth.history.at(-2), net = a.wealth.totals.net
  return (
    <ul className="lines">
      {spent ? <><li><span>Spending in {monthName(spent.month)}</span><b>{money(spent.total)}</b></li>
        <li><span>Against {monthName(spent.prior)}</span><b>{spent.total >= spent.before ? '▲' : '▼'} {money(Math.abs(spent.total - spent.before))}</b></li>
        {spent.changes.map((c) => <li key={c.name}><span>— {c.name}</span><b>{c.now > c.before ? '▲' : '▼'} {money(Math.abs(c.now - c.before))}</b></li>)}</> : <li><span>Two full months of spending are needed to compare.</span></li>}
      <li><span>Net worth{last && `, against ${dateText(last.date)}`}</span><b>{money(net)}{last && ` (${net >= last.net ? '▲' : '▼'} ${money(Math.abs(net - last.net))})`}</b></li>
      {a.plan.monthly && <li><span>Free to direct each month</span><b>{money(a.plan.monthly.free)}</b></li>}
      {a.plan.chosen.goals.map((g: any) => <li key={g.name}><span>{g.name}</span><b>{money(g.allocated)} of {money(g.target)}</b></li>)}
    </ul>
  )
}

const VIEWS: Record<string, () => React.ReactNode> = { 'New entries': NewEntries, 'Name the unnamed': Unnamed, 'Bills coming': BillsComing, Statements, Balances, 'Bills that changed': BillChanges, 'What changed': Changed }

export default function Review({ params }: { params: URLSearchParams }) {
  const { db, store, today, canEdit, run, go } = useApp()
  const kind: Kind = params.get('kind') === 'monthly' ? 'monthly' : 'weekly'
  const steps = STEPS[kind], place = `review-${kind}`
  // Kept for this visit only, so leaving to import a statement does not start over.
  const [step, setStep] = useState(() => Math.min(Number(sessionStorage.getItem(place)) || 0, steps.length - 1))
  useEffect(() => sessionStorage.setItem(place, String(step)), [place, step])
  const View = VIEWS[steps[step]]
  const last = step === steps.length - 1
  const finish = async () => {
    if (canEdit) await run(() => store.apply(finishOps(store.db, kind, today), `Finish ${kind} review`), `${kind === 'monthly' ? 'Monthly' : 'Weekly'} review done`)
    sessionStorage.removeItem(place)
    go('home')
  }
  return (
    <>
      <div className="tabs" role="tablist">{(['weekly', 'monthly'] as const).map((k) => <button key={k} role="tab" aria-selected={k === kind} onClick={() => go(`review?kind=${k}`)}>{k === 'weekly' ? 'Weekly' : 'Monthly'}</button>)}</div>
      <p className="muted">{lastReview(db) ? `Last review finished ${lastReview(db)}.` : 'No review finished yet.'} Skip anything; nothing is lost.</p>
      <Card title={`${step + 1} of ${steps.length} · ${steps[step]}`}>
        <View />
        <div className="row review-steps">
          <button onClick={() => (last ? void finish() : setStep(step + 1))}>{last ? 'Finish review' : 'Next'}</button>
          {step > 0 && <button className="quiet" onClick={() => setStep(step - 1)}>Back</button>}
          <button className="quiet" onClick={() => go('home')}>Stop for now</button>
        </div>
      </Card>
    </>
  )
}
