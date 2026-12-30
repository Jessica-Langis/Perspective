import { byName } from '../data/model.ts'
import { useEffect, useMemo, useState } from 'react'
import { addDays, money, monthName, dateText } from '../data/format.ts'
import { list, type Txn } from '../data/model.ts'
import { differences } from '../logic/balances.ts'
import { STEPS, stepsToDo, staleBalances, raisedCharges } from '../logic/reviewsteps.ts'
import { debtsOwed } from '../logic/debtpay.ts'
import { coverage as statements } from '../logic/documents.ts'
import { spendingChanges } from '../logic/home.ts'
import { safeId } from '../logic/insights.ts'
import { ledger } from '../logic/spending.ts'
import { Checks } from '../ui/checks.tsx'
import { doubles, irregular, moved } from '../logic/reviewsteps.ts'
import { unknownLoans } from '../logic/loans.ts'
import { possibleTransfers, transferPairs } from '../logic/transfers.ts'
import { intentions, progress } from '../logic/intentions.ts'
import { listed, running, subscriptions, summary } from '../logic/subscriptions.ts'
import { coverageByPrimary } from '../logic/spending.ts'
import { categoriseOps, finishOps, lastReview, sinceLast, uncategorised, type Kind } from '../logic/review.ts'
import { categorySide, moneySide } from '../logic/rules.ts'
import { useApp } from '../ui/app.tsx'
import { BalancesButton } from '../ui/balances.tsx'
import { Card, Empty } from '../ui/kit.tsx'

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
  const choices = (t: Txn) => byName(list(db, 'accounts')).filter((x) => (x.kind === ((moneySide(db, t)?.amount ?? 0) > 0 ? 'income' : 'expense') || x.id === 'transfer') && !x.closed && !x.id.startsWith('uncategorized'))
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
  const behind = staleBalances(db, a, today)
  const off = differences(db)
  return (
    <>
      {behind.length ? <><p>{behind.length} not updated or checked this month:</p><ul className="lines">{behind.map((r) => <li key={r.id}><span>{r.name}</span><span className="muted">{r.when ? `last ${dateText(r.when)}` : 'never'}</span></li>)}</ul></> : a.wealth.lines.length ? <p className="good">✓ Every balance was updated or checked this month.</p> : <Empty>No balances entered yet.</Empty>}
      {off.map((d) => <p key={d.id} className="warn">{d.name} differs from its statement by {money(Math.abs(d.difference), true)}.</p>)}
      <BalancesButton />
    </>
  )
}

function BillChanges() {
  const { db, a, today, store, canEdit, run, go } = useApp()
  const changed = useMemo(() => raisedCharges(db, a, today), [db, a, today])
  const useAmount = (bill: any, amount: number) => void run(() => store.apply([{ c: 'schedules', id: bill.id, v: { ...bill, amount } }], 'Update bill amount'), 'Bill updated')
  return (
    <>
      {changed.length ? <ul className="lines">{changed.map(({ insight: i, bill, amount }) => <li key={i.id}><span>{i.title}<br /><small>{i.why}{bill && bill.amount === amount ? ' ✓ Scheduled at the new amount.' : ''}</small></span>
        {bill && bill.amount !== amount ? canEdit && <button onClick={() => useAmount(bill, amount)}>Expect {money(amount, true)}</button>
          : !bill && <button className="quiet" onClick={() => go(`money?ids=${(i.txnIds ?? []).slice(0, 40).join(',')}`)}>See charges</button>}</li>)}</ul> : db.txns.size ? <p className="good">✓ No repeating charge went up.</p> : <Empty>Nothing recorded to compare yet.</Empty>}
      {a.cash.duplicates.map((d: any) => <p key={d.scheduleId} className="warn">“{d.name}” looks like pay already counted from {d.employer}.{' '}
        {canEdit && <button className="quiet" onClick={() => void run(() => store.apply([{ c: 'schedules', id: d.scheduleId, v: { ...db.schedules.get(d.scheduleId)!, separate: true } }], 'Count as separate income'), 'Now counted as well')}>It is separate income</button>}</p>)}
      <button className="quiet" onClick={() => go('money?tab=Income and bills')}>Open bills</button>
    </>
  )
}

function Changed() {
  const { db, a, today } = useApp()
  const spent = spendingChanges(db, today)
  const last = a.wealth.history.at(-2), net = a.wealth.totals.net
  const l = ledger(db, a, today), { state } = l
  const cover = coverageByPrimary(l)
  const found = subscriptions(db, today), subs = summary(found, listed(db))
  const fresh = found.filter((s) => running(s) && (s.isNew || s.was)).map((s) => `${s.name} ${s.was ? 'went up' : 'is new'}`)
  const tracked = intentions(db).map((i) => progress(l, i))
  const gaps = spent ? [spent.prior, spent.month].filter((m) => state(m).state !== 'complete') : []
  return (
    <ul className="lines">
      {gaps.map((m) => <li key={m}><span className="warn">▲ {monthName(m)} may be incomplete ({state(m).why.replace(/\.$/, '')}), so this comparison may mislead.</span></li>)}
      {spent ? <><li><span>Spending in {monthName(spent.month)}</span><b>{money(spent.total)}</b></li>
        <li><span>Income in {monthName(spent.month)}</span><b>{money(l.totals(spent.month).income)}</b></li>
        <li><span>Spending against {monthName(spent.prior)}</span><b>{spent.total >= spent.before ? '▲' : '▼'} {money(Math.abs(spent.total - spent.before))}</b></li>
        {spent.changes.map((c) => <li key={c.name}><span>— {c.name}</span><b>{c.now > c.before ? '▲' : '▼'} {money(Math.abs(c.now - c.before))}</b></li>)}</> : <li><span>Two full months of spending are needed to compare.</span></li>}
      <li><span>Net worth{last && `, against ${dateText(last.date)}`}</span><b>{money(net)}{last && ` (${net >= last.net ? '▲' : '▼'} ${money(Math.abs(net - last.net))})`}</b></li>
      {cover && <li><span>Extra-job pay<br /><small>{cover.gap ? `Ordinary spending needed ${money(cover.gap)} a month of it` : 'Regular income covered ordinary spending'}</small></span><b>{money(cover.supplemental)} a month</b></li>}
      {subs.count > 0 && <li><span>Subscriptions{fresh.length ? <><br /><small>{fresh.join(', ')}</small></> : null}</span><b>{money(subs.monthly)} a month</b></li>}
      {tracked.map((t) => <li key={t.intention.id}><span>{t.title}<br /><small>{t.summary}</small></span></li>)}
      {a.plan.monthly && <li><span>Free to direct each month</span><b>{money(a.plan.monthly.free)}</b></li>}
      {a.plan.chosen.goals.map((g: any) => <li key={g.name}><span>{g.name}</span><b>{money(g.allocated)} of {money(g.target)}</b></li>)}
    </ul>
  )
}

function Transfers() {
  const { db, a, today, go } = useApp()
  const twice = doubles(db, a, today)
  return (
    <>
      <Checks />
      {!!twice.length && <ul className="lines">{twice.map((i) => <li key={i.id}><span>{i.title}<br /><small>{i.why}</small></span><button className="quiet" onClick={() => go(`money?ids=${(i.txnIds ?? []).join(',')}`)}>See both</button></li>)}</ul>}
      {!twice.length && !possibleTransfers(db).length && !transferPairs(db).length && !unknownLoans(db).length && <p className="good">✓ Nothing left to settle.</p>}
    </>
  )
}

function Moved() {
  const { db, a, today } = useApp()
  const list = moved(db, a, today)
  if (!list.length) return <Empty>Nothing moved much against the same days before.</Empty>
  return <ul className="lines">{list.map((c) => <li key={c.key}><span>{c.key}<br /><small>{c.label} against {c.against}: {c.driver}</small></span><b>{c.delta > 0 ? '▲' : '▼'} {money(Math.abs(c.delta))}</b></li>)}</ul>
}

function ComingUp() {
  const { db, today } = useApp()
  const rows = irregular(db, today)
  if (!rows.length) return <Empty>No planned costs or tax bills are entered for the next year.</Empty>
  return (
    <>
      <p className="muted">Expected, not spent yet. The monthly figure is what is not yet set aside, spread to the due date.</p>
      <ul className="lines">{rows.map((c) => <li key={c.id}><span>{c.label}<br /><small>{dateText(c.date)} · {money(c.amount)}{c.held === null ? '' : ` · ${money(c.held)} set aside`}</small></span><b>{c.left ? `${money(c.perMonth)} a month` : 'Covered'}</b></li>)}</ul>
    </>
  )
}

const VIEWS: Record<string, () => React.ReactNode> = { 'Transfers and duplicates': Transfers, 'What moved': Moved, 'Coming up': ComingUp, 'New entries': NewEntries, 'Name the unnamed': Unnamed, 'Bills coming': BillsComing, Statements, Balances, 'Bills that changed': BillChanges, 'What changed': Changed }

export default function Review({ params }: { params: URLSearchParams }) {
  const kind: Kind = params.get('kind') === 'monthly' ? 'monthly' : 'weekly'
  return <Steps key={kind} kind={kind} />
}

function Steps({ kind }: { kind: Kind }) {
  const { db, a, store, today, canEdit, run, go } = useApp()
  const place = `review-${kind}`
  // Settled on arrival, so a step does not vanish the moment it is fixed.
  const [steps] = useState(() => stepsToDo(db, a, today, kind))
  const clear = STEPS[kind].filter((s) => !steps.includes(s))
  // Kept by name for this visit, so leaving to import a statement does not start over.
  const [step, setStep] = useState(() => Math.max(0, steps.indexOf(sessionStorage.getItem(place) ?? '')))
  useEffect(() => { if (steps[step]) sessionStorage.setItem(place, steps[step]) }, [place, steps, step])
  const View = steps.length ? VIEWS[steps[step]] : null
  const last = step >= steps.length - 1
  const finish = async () => {
    if (canEdit) await run(() => store.apply(finishOps(store.db, kind, today), `Finish ${kind} review`), `${kind === 'monthly' ? 'Monthly' : 'Weekly'} review done`)
    sessionStorage.removeItem(place)
    go('home')
  }
  return (
    <>
      <div className="tabs" role="tablist">{(['weekly', 'monthly'] as const).map((k) => <button key={k} role="tab" aria-selected={k === kind} onClick={() => go(`review?kind=${k}`)}>{k === 'weekly' ? 'Weekly' : 'Monthly'}</button>)}</div>
      <p className="muted">{lastReview(db) ? `Last review finished ${lastReview(db)}.` : 'No review finished yet.'} Skip anything; nothing is lost.</p>
      <Card title={View ? `${step + 1} of ${steps.length} · ${steps[step]}` : 'Nothing needs you'}>
        {View ? <View /> : <p className="good">✓ Every check is clear.</p>}
        <div className="row review-steps">
          <button onClick={() => (last ? void finish() : setStep(step + 1))}>{last ? 'Finish review' : 'Next'}</button>
          {step > 0 && <button className="quiet" onClick={() => setStep(step - 1)}>Back</button>}
          <button className="quiet" onClick={() => go('home')}>Stop for now</button>
        </div>
      </Card>
      {!!clear.length && <p className="muted">Nothing to do: {clear.join(', ').toLowerCase()}.</p>}
    </>
  )
}
