import { withLoans } from '../logic/loans.ts'
import { byName } from '../data/model.ts'
import { useMemo, useRef, useState } from 'react'
import { MonthlyPreview } from '../ui/pay.tsx'
import { Waterfall } from '../ui/monthly.tsx'
import { Jobs } from '../ui/calculator.tsx'
import { SpendingButton } from '../ui/spending.tsx'
import { BillButton, billFields, EVERY, withCategory, CategoryGuess } from '../ui/bills.tsx'
import { BalancesButton } from '../ui/balances.tsx'
import { valuedBalance } from '../logic/balances.ts'
import { monthlyFrom, openingBalance } from '../logic/pay.ts'
import { useApp, Records, Setting } from '../ui/app.tsx'
import { Subscriptions } from '../ui/subscriptions.tsx'
import { SortSheet } from '../ui/sort.tsx'
import { Checks } from '../ui/checks.tsx'
import { autoSortOps } from '../logic/sort.ts'
import { uncategorised } from '../logic/review.ts'
import { Card, Table, Tabs, Sheet, Form, Stat, Bars, Empty, LineChart, Fold, type Field } from '../ui/kit.tsx'
import { money, addMonths, monthName, dateText } from '../data/format.ts'
import { Rules } from './Documents.tsx'
import { isCategory, list, uid, UNCAT_OUT, type Txn, type DB, type Rec } from '../data/model.ts'
import { categorySide, moneySide, keyOf, merchantKey, preview, conflicts, type Rule } from '../logic/rules.ts'
import { safeId } from '../logic/insights.ts'
import { payOps, ruleOps, sameEntries, sameRule, turned } from '../logic/debtpay.ts'
import { extraPay, hasCash, settled } from '../logic/home.ts'
import { assertUnchanged, signedAmount } from '../logic/entry.ts'

const options = (db: DB, kinds: string[]): [string, string][] => byName(list(db, 'accounts')).filter((x) => kinds.includes(x.kind) && !x.closed).map((x) => [x.id, x.name])
const debts = (db: DB): [string, string][] => options(db, ['liability'])
const categories = (db: DB): [string, string][] => byName(list(db, 'accounts')).filter((x) => isCategory(x) && !x.closed).map((x) => [x.id, x.name])

function view(db: DB, t: Txn) {
  const m = moneySide(db, t), c = categorySide(db, t)
  const other = c ? db.accounts.get(c.accountId)?.name : t.postings.filter((p) => p !== m).map((p) => db.accounts.get(p.accountId)?.name).join(', ')
  // A loan payment with its interest reads as what it paid, not as a split.
  const paid = m && m.amount < 0 && db.accounts.get(m.accountId)?.kind === 'asset' ? t.postings.find((p) => p !== m && db.accounts.get(p.accountId)?.kind === 'liability') : undefined
  return { account: db.accounts.get(m?.accountId ?? '')?.name ?? '', category: paid ? `Payment: ${db.accounts.get(paid.accountId)?.name}` : c ? (t.postings.length > 2 ? 'Split' : other) : `Transfer: ${other}`, amount: m?.amount ?? 0 }
}

/** Edit one transaction, then offer to remember a category correction. */
function TxnSheet({ txn, onClose }: { txn: Txn | 'new'; onClose: () => void }) {
  const { db, store, today, say } = useApp()
  const [learn, setLearn] = useState<{ txn: Txn; categoryId: string } | null>(null)
  const old = txn === 'new' ? null : txn
  const m = old ? moneySide(db, old) : null
  const c = old ? categorySide(db, old) : null
  const splits = old ? old.postings.filter((p) => p !== m) : []
  const isSplit = splits.length > 1
  const fields: Field[] = [
    { k: 'date', label: 'Date', type: 'date' }, { k: 'description', label: 'Description' },
    { k: 'accountId', label: 'Account', type: 'select', options: options(db, ['asset', 'liability']) },
    { k: 'direction', label: 'Money', type: 'select', options: [['out', 'Out'], ['in', 'In']] },
    { k: 'amount', label: 'Amount', type: 'money' },
    ...(isSplit ? [] : [{ k: 'categoryId', label: 'Category, or the other account for a transfer', type: 'select' as const, options: categories(db), more: { label: 'Loan or card paid, or other account', options: options(db, ['asset', 'liability']) } }]),
    ...(old && db.accounts.get(m?.accountId ?? '')?.kind === 'asset'
      ? [{ k: 'all', label: 'Also set every entry with this exact amount and bank wording to this loan, now and from now on', type: 'check' as const, show: (v: any) => !!debtOf(v.categoryId) && v.direction === 'out' }] : []),
    { k: 'splitId', label: 'Split part of it into', type: 'select', options: [['', 'No split'], ...options(db, ['expense', 'income'])] },
    { k: 'splitAmount', label: 'Split amount', type: 'money', optional: true, show: (v) => !!v.splitId },
    { k: 'projectId', label: 'Project', type: 'select', options: [['', 'None'], ...list(db, 'projects').map((p): [string, string] => [p.id, p.name])] },
    { k: 'member', label: 'Household member', type: 'select', options: [['', 'Household'], ...list(db, 'people').map((p): [string, string] => [p.name, p.name])] },
    { k: 'incomeClass', label: 'Income kind', type: 'select', options: [['', 'Automatic'], ['baseline', 'Baseline'], ['supplemental', 'Supplemental'], ['oneTime', 'One-time'], ['reimbursement', 'Reimbursement'], ['other', 'Other']], show: (v) => v.direction === 'in' },
    { k: 'tags', label: 'Tags, comma separated', optional: true }, { k: 'voided', label: 'Void (keep, but count nothing)', type: 'check' },
  ]
  // The loan or card this entry pays: the one chosen, or the one it already pays with its interest.
  const debtOf = (chosen: string) => [isSplit ? splits.find((p) => db.accounts.get(p.accountId)?.kind === 'liability')?.accountId : chosen].find((id) => db.accounts.get(id ?? '')?.kind === 'liability')
  const value = old ? { date: old.date, description: old.description, accountId: m?.accountId, direction: (m?.amount ?? 0) > 0 ? 'in' : 'out', amount: Math.abs(m?.amount ?? 0), categoryId: splits[0]?.accountId, projectId: old.projectId ?? '', member: old.member ?? '', incomeClass: old.incomeClass ?? '', tags: c?.tags?.join(', ') ?? '', voided: old.voided, splitId: '' }
    : { date: today, direction: 'out', amount: null, categoryId: UNCAT_OUT }

  const save = async (typed: any) => {
    const v = { ...typed, amount: signedAmount(typed.direction, typed.amount) }
    if (old) assertUnchanged(store.db, 'txns', old.id, old._rev)
    const id = old?.id ?? uid()
    const tags = String(v.tags ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
    let parts = isSplit ? splits : [{ ...(c && splits[0]), accountId: v.categoryId, amount: -v.amount, tags }]
    if (v.splitId && v.splitAmount) {
      const cut = Math.sign(-v.amount) * Math.abs(v.splitAmount)
      const i = parts.findIndex((p) => Math.abs(p.amount) > Math.abs(cut))
      if (i < 0 || parts.some((p) => p.accountId === v.splitId)) throw new Error('The split must be smaller than a part, in a different category')
      parts = [...parts.map((p, k) => (k === i ? { ...p, amount: p.amount - cut, items: [] } : p)), { accountId: v.splitId, amount: cut, tags: [] }]
    }
    if (isSplit && parts.reduce((n, p) => n + p.amount, 0) !== -v.amount) throw new Error('A split transaction keeps its total; remove it and enter it again to change the amount')
    const recategorised = !!c && !isSplit && v.categoryId !== c.accountId
    const next: Txn = { ...old, id, date: v.date, description: v.description, projectId: v.projectId, member: v.member, incomeClass: v.incomeClass, voided: v.voided,
      locked: old?.locked || recategorised || !old, postings: [{ accountId: v.accountId, amount: v.amount }, ...parts] }
    // Money paid to a loan or card is split into what comes off it and the interest.
    const paysDebt = !isSplit && (v.categoryId !== c?.accountId && v.categoryId !== splits[0]?.accountId || (m?.amount ?? 0) > 0) && v.amount < 0 && !v.voided &&
      db.accounts.get(v.categoryId)?.kind === 'liability' && db.accounts.get(v.accountId)?.kind === 'asset' && parts.length === 1
    const paid = paysDebt ? payOps(store.db, [{ ...next, postings: [next.postings[0], { accountId: UNCAT_OUT, amount: -v.amount, tags }] }], v.categoryId) : []
    const debtId = v.all && old ? debtOf(v.categoryId) : undefined
    if (debtId) {
      const others = sameEntries(store.db, old!), rule = sameRule(store.db, old!, debtId)
      const draft = { ...next, postings: [next.postings[0], { accountId: UNCAT_OUT, amount: -v.amount, tags }] }
      const outward = others.map((o) => ((moneySide(store.db, o)?.amount ?? 0) > 0 ? turned(store.db, o) ?? o : o))
      const moved = payOps(store.db, paysDebt ? [draft, ...outward] : outward, debtId)
      await store.applyAll([...(paysDebt ? [] : [{ c: 'txns' as const, id, v: next }]), ...moved, { c: 'rules', id: rule.id, v: rule }], 'Set loan payments')
      say(`Saved. ${others.length} other ${others.length === 1 ? 'entry' : 'entries'} matched, and later ones will too.`)
      return onClose()
    }
    await store.apply(paid.length ? paid : [{ c: 'txns', id, v: next }], `${old ? 'Edit' : 'Add'} transaction`)
    if (paysDebt || (recategorised && keyOf(next) && isCategory(db.accounts.get(v.categoryId)))) setLearn({ txn: next, categoryId: v.categoryId })
    else onClose()
  }

  if (learn) return <Learn txn={learn.txn} categoryId={learn.categoryId} onClose={onClose} />
  return (
    <Sheet title={old ? 'Transaction' : 'Add a transaction'} onClose={onClose}>
      {old?.memo && <p className="muted">Bank wording: {old.memo}</p>}
      {isSplit && <ul className="lines">{splits.map((p) => <li key={p.accountId}><span>{db.accounts.get(p.accountId)?.name}</span><b>{money(Math.abs(p.amount), true)}</b></li>)}</ul>}
      {splits.some((p) => p.items?.length) && <ul className="lines">{splits.flatMap((p) => p.items ?? []).map((i, k) => <li key={k}><span>{i.name}</span><b>{money(i.amount, true)}</b></li>)}</ul>}
      {old?.docIds?.map((d) => <p key={d} className="muted">Source: {db.documents.get(d)?.name ?? 'document'}</p>)}
      <Form fields={fields} value={value} onSave={save} preview={(text) => old && text.all && debtOf(text.categoryId) ? <p className="muted">{sameEntries(db, old).length} other entries match{(() => { const n = sameEntries(db, old).filter((o) => (moneySide(db, o)?.amount ?? 0) > 0).length; return n ? `; ${n} recorded as money in will change to out` : '' })()}.</p> : null} onDelete={old ? async () => { assertUnchanged(store.db, 'txns', old.id, old._rev); await store.apply([{ c: 'txns', id: old.id, v: null }], 'Delete transaction'); say('Deleted. Undo is at the top.'); onClose() } : undefined} />
    </Sheet>
  )
}

function Learn({ txn, categoryId, onClose }: { txn: Txn; categoryId: string; onClose: () => void }) {
  const { db, store, run } = useApp()
  const side = moneySide(db, txn)!
  // A loan payment repeats to the cent, so it is told by its exact amount.
  const loan = db.accounts.get(categoryId)?.kind === 'liability'
  const [narrow, setNarrow] = useState(loan)
  const [contains, setContains] = useState(keyOf(txn))
  const size = Math.abs(side.amount)
  const low = loan ? size : Math.round(size * 0.75), high = loan ? size : Math.round(size * 1.25)
  const rule: Rule = { id: safeId(`r-${contains}${narrow ? `-${side.accountId}-${size}` : ''}`), contains, categoryId, priority: 1, enabled: true, source: 'learned',
    ...(narrow ? { accountId: side.accountId, min: low, max: high } : {}) }
  // With no words to go on, only the account and amount can tell one from another.
  const usable = !!contains.trim() || (loan && narrow)
  const hits = preview(db, rule)
  const clash = conflicts(db, rule)
  const remember = (history: boolean) => run(async () => { await store.apply([{ c: 'rules', id: rule.id, v: rule }, ...(history ? ruleOps(db, rule) : [])], 'Learn rule'); onClose() }, 'Remembered')
  return (
    <Sheet title="Remember this?" onClose={onClose}>
      <p>Saved. {loan ? <>Should payments like this go to <b>{db.accounts.get(categoryId)?.name}</b> from now on?</> : <>Should <b>{db.accounts.get(categoryId)?.name}</b> be used for similar entries?</>}</p>
      <div className="form">
        <label><span>When the description contains</span><input value={contains} onChange={(e) => setContains(e.target.value)} /></label>
        <label className="check"><span>{loan ? `Only from this account and for exactly ${money(size, true)}` : `Only from this account and for similar amounts (${money(low)}–${money(high)})`}</span><input type="checkbox" checked={narrow} onChange={(e) => setNarrow(e.target.checked)} /></label>
      </div>
      <p className="muted">{hits.length} earlier entr{hits.length === 1 ? 'y' : 'ies'} would change. Entries you corrected by hand stay as they are.</p>
      {!!hits.length && <ul className="lines">{hits.slice(0, 5).map((h) => <li key={h.before.id}><span>{h.before.description}</span><span className="muted">{dateText(h.before.date)}</span><b>{view(db, h.before).category}</b></li>)}</ul>}
      {!!clash.length && <p className="error">Conflicts with: {clash.map((r) => `"${r.contains}"`).join(', ')}. The higher priority or more specific rule wins.</p>}
      <div className="row">
        <button onClick={() => remember(false)} disabled={!usable}>Future matches</button>
        <button onClick={() => remember(true)} disabled={!usable || !hits.length}>Future and {hits.length} earlier</button>
        <button className="quiet" onClick={onClose}>Just this one</button>
      </div>
    </Sheet>
  )
}

/** Files every unnamed entry that clearly belongs somewhere, and offers the rest by payee. */
function AutoSort() {
  const { db, store, canEdit, run } = useApp()
  const [sorting, setSorting] = useState(false)
  const unsorted = uncategorised(db)
  const left = unsorted.length
  // Purchases should leave a card. A card whose unsorted entries mostly arrive was likely imported the wrong way round.
  const reversed = list(db, 'accounts').filter((a) => {
    if (a.subtype !== 'creditCard') return false
    const mine = unsorted.map((t) => moneySide(db, t)).filter((m) => m?.accountId === a.id)
    return mine.length >= 10 && mine.filter((m) => m!.amount > 0).length > mine.length * 0.7
  })
  const arriving = unsorted.filter((t) => (moneySide(db, t)?.amount ?? 0) > 0).length
  if (!canEdit || (!left && !sorting)) return null
  const sort = () => {
    const ops = autoSortOps(store.db)
    const rest = uncategorised(store.db).length - ops.length
    void run(() => store.applyAll(ops, 'Auto-sort'),
      !ops.length ? 'Nothing could be sorted automatically' : `Sorted ${ops.length}${rest ? `, ${rest} left to choose` : ''}`)
  }
  return (
    <div className="row autosort">
      <button onClick={sort}>Auto-sort</button>
      <button className="quiet" onClick={() => setSorting(true)}>Sort by payee</button>
      <span className="muted">{left} uncategorized{arriving ? `, ${arriving} of them money in` : ''}</span>
      {reversed.map((a) => <p key={a.id} className="warn">{a.name}: most unsorted entries show as money in. If they are purchases, the statement was imported with its signs reversed. Undo that import under Documents and import it again with “Spending shows as positive” switched the other way.</p>)}
      {sorting && <SortSheet onClose={() => setSorting(false)} />}
    </div>
  )
}

function Transactions({ ids }: { ids: string[] }) {
  const { db, store, canEdit, run, go } = useApp()
  const [q, setQ] = useState('')
  const [account, setAccount] = useState('')
  const [category, setCategory] = useState('')
  const [only, setOnly] = useState(ids)
  const [open, setOpen] = useState<Txn | 'new' | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [bulk, setBulk] = useState('')
  const [picking, setPicking] = useState(false)
  const rows = useMemo(() => (list(db, 'txns') as Txn[]).map((t) => ({ t, ...view(db, t) }))
    .filter((r) => (!only.length || only.includes(r.t.id)) && (!account || r.t.postings.some((p) => p.accountId === account)) && (!category || r.t.postings.some((p) => p.accountId === category)) &&
      (!q || `${r.t.description} ${r.t.date} ${r.category} ${r.account} ${(r.amount / 100).toFixed(2)}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => b.t.date.localeCompare(a.t.date)), [db, q, account, category, only])
  const switchBulk = () => run(async () => {
    const ops = [...picked].flatMap((id) => {
      const t = store.db.txns.get(id) as Txn | undefined, next = t && turned(store.db, t)
      return next ? [{ c: 'txns' as const, id, v: next }] : []
    })
    if (!ops.length) throw new Error('Split entries have to be changed one at a time.')
    await store.applyAll(ops, 'Switch money in and out')
    setPicked(new Set())
  }, 'Switched. Undo is at the top.')
  const applyBulk = () => run(async () => {
    if (db.accounts.get(bulk)?.kind === 'liability') {
      const ops = payOps(store.db, [...picked].map((id) => store.db.txns.get(id) as Txn).filter(Boolean), bulk)
      if (!ops.length) throw new Error('Only money paid out of a bank account can pay a loan or card. If these are recorded as money in, press Switch in/out first.')
      await store.applyAll(ops, 'Bulk loan payment')
    } else await store.apply([...picked].flatMap((id) => {
      const t = db.txns.get(id) as Txn, c = t && categorySide(db, t)
      return c && t.postings.length === 2 ? [{ c: 'txns' as const, id, v: { ...t, locked: true, postings: t.postings.map((p) => (p === c ? { ...p, accountId: bulk } : p)) } }] : []
    }), 'Bulk category')
    setPicked(new Set())
  }, 'Categories changed')
  return (
    <Card title="Transactions" aside={canEdit && <>
      <button className="quiet" aria-pressed={picking} onClick={() => { setPicking(!picking); setPicked(new Set()) }}>{picking ? 'Done' : 'Select'}</button>
      <button className="quiet" onClick={() => go('documents')}>Import</button>
      <button onClick={() => setOpen('new')}>Add</button></>}>
      <div className="filters">
        <input type="search" placeholder="Search" aria-label="Search transactions" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Account" value={account} onChange={(e) => setAccount(e.target.value)}><option value="">All accounts</option>{options(db, ['asset', 'liability']).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All categories</option>{categories(db).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        {!!only.length && <button className="quiet" onClick={() => setOnly([])}>Clear selection from insight</button>}
      </div>
      {!!picked.size && <div className="filters"><b>{picked.size} selected</b><select aria-label="New category" value={bulk} onChange={(e) => setBulk(e.target.value)}><option value="">Set category to…</option>{categories(db).map(([v, l]) => <option key={v} value={v}>{l}</option>)}<optgroup label="Payment to a loan or card">{debts(db).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</optgroup></select><button disabled={!bulk} onClick={applyBulk}>Apply</button><button className="quiet" onClick={switchBulk}>Switch in/out</button><button className="quiet" onClick={() => setPicked(new Set())}>Clear</button></div>}
      <Table rows={rows} keyOf={(r) => r.t.id} onRow={canEdit ? (r) => setOpen(r.t) : undefined} empty="No transactions match. Import statements under Documents."
        columns={[
          ...(canEdit ? [{ head: 'Pick', hide: !picking, cell: (r: any) => <input type="checkbox" aria-label={`Select ${r.t.description}`} checked={picked.has(r.t.id)} onClick={(e) => e.stopPropagation()} onChange={() => setPicked((s) => { const n = new Set(s); n.has(r.t.id) ? n.delete(r.t.id) : n.add(r.t.id); return n })} /> }] : []),
          { head: 'Date', cell: (r: any) => dateText(r.t.date), sort: (r: any) => r.t.date },
          { head: 'Description', cell: (r: any) => <>{r.t.voided ? <s>{r.t.description}</s> : r.t.description}{r.t.docIds?.length ? ' 📎' : ''}</>, sort: (r: any) => r.t.description.toLowerCase() },
          { head: 'Category', cell: (r: any) => r.category, sort: (r: any) => r.category ?? '' },
          { head: 'Account', cell: (r: any) => r.account, sort: (r: any) => r.account, hide: true },
          { head: 'Amount', num: true, cell: (r: any) => <span className={r.amount > 0 ? 'good' : ''}>{money(r.amount, true)}</span>, sort: (r: any) => r.amount },
        ]} />
      {open && <TxnSheet txn={open} onClose={() => setOpen(null)} />}
    </Card>
  )
}

function Accounts() {
  const { db, a, store, today } = useApp()
  const rows = list(db, 'accounts').filter((x) => x.kind === 'asset' || x.kind === 'liability')
  // A valuation or statement balance stands in for the entries here as it does under Wealth.
  const valued = (id: string) => valuedBalance(a, id)
  const shown = (id: string): number => valued(id)?.value ?? a.balances[id]
  const types: [string, string][] = [['checking', 'Checking'], ['savings', 'Savings'], ['creditCard', 'Credit card'], ['loan', 'Loan or mortgage'], ['retirement', 'Retirement'], ['investment', 'Investment'], ['cash', 'Cash'], ['other', 'Other']]
  return (
    <>
      <Records title="Accounts" aside={<BalancesButton className="quiet" />} collection="accounts" rows={rows} fresh={() => ({ subtype: 'checking', necessity: '', closed: false })}
        prepare={(v) => ({ ...v, kind: v.subtype === 'creditCard' || v.subtype === 'loan' ? 'liability' : 'asset' })}
        columns={[{ head: 'Name', cell: (r) => <>{r.name}{r.closed && <span className="muted"> (archived)</span>}</>, sort: (r) => r.name }, { head: 'Type', cell: (r) => types.find((t) => t[0] === r.subtype)?.[1] ?? r.subtype },
          { head: 'Balance', num: true, sort: (r) => shown(r.id),
            cell: (r) => <>{money(shown(r.id), true)}{valued(r.id) && <small className="muted" style={{ display: 'block', whiteSpace: 'normal' }}>as of {dateText(valued(r.id)!.asOf)}{shown(r.id) !== a.balances[r.id] && `; entries ${money(a.balances[r.id], true)}`}</small>}</> }]}
        fields={(r) => [{ k: 'name', label: 'Nickname', hint: 'Do not enter account numbers' }, { k: 'subtype', label: 'Type', type: 'select', options: types }, ...(store.db.accounts.has(r.id) ? [{ k: 'closed', label: 'Archived', type: 'check' as const }] : [])]} />
      <Card title="Opening balance">
        <p className="muted">Enter 0 to remove one. Enter what an account held on a date before your first import. For a card or loan, enter what you owe; no minus sign is needed.</p>
        <Form key={store.version} fields={[{ k: 'accountId', label: 'Account', type: 'select', options: rows.map((r): [string, string] => [r.id, r.name]) }, { k: 'date', label: 'As of', type: 'date' }, { k: 'amount', label: 'Balance or amount owed', type: 'money' }, { k: 'overdrawn', label: 'Overdrawn (below zero)', type: 'check', show: (v) => db.accounts.get(v.accountId)?.kind === 'asset' }]} value={{ date: today }} submit="Set opening balance"
          onSave={async (v) => { const id = `open-${v.accountId}`; const amount = openingBalance(db.accounts.get(v.accountId)?.kind, v.amount, v.overdrawn); await store.apply([{ c: 'txns', id, v: amount ? { id, date: v.date, description: 'Opening balance', postings: [{ accountId: v.accountId, amount }, { accountId: 'opening-balances', amount: -amount }] } : null }], 'Opening balance') }} />
      </Card>
    </>
  )
}

function BudgetTab() {
  const { db, a, month, setMonth, store, canEdit, today } = useApp()
  const b = withLoans(db, a.budget, month)
  const [editing, setEditing] = useState<any>(null)
  const openedRev = useRef<number | undefined>(undefined)
  const history = Array.from({ length: 6 }, (_, i) => addMonths(today.slice(0, 7), i - 6))
  const suggest = (id: string) => {
    const by = history.map((m) => (list(db, 'txns') as Txn[]).filter((t) => !t.voided && t.date.startsWith(m)).flatMap((t) => t.postings).filter((p) => p.accountId === id).reduce((n, p) => n + p.amount, 0)).filter((v) => v > 0)
    return by.length ? Math.round(by.sort((x, y) => x - y)[Math.floor(by.length / 2)] / 500) * 500 : null
  }
  return (
    <>
      <div className="filters"><button className="quiet" onClick={() => setMonth(addMonths(month, -1))} aria-label="Previous month">‹</button><h3>{monthName(month)}</h3><button className="quiet" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month">›</button></div>
      <div className="stats">
        <Stat label="Regular take-home" value={money(b.baseline)} note="A month, without extra jobs" />
        <Stat label="Spent" value={db.txns.size ? money(b.actualTotal) : 'Unknown'} note={db.targets.size ? `Targets ${money(b.targetTotal)}` : 'No targets set'} />
        <Stat label="Set aside for irregular costs" value={db.planned.size ? money(b.setAside) : 'None entered'} note={b.setAsideOneOff ? `each month: ${money(b.setAside - b.setAsideOneOff)} yearly, ${money(b.setAsideOneOff)} one-off` : 'each month'} />
        <Stat label="Left from regular pay" value={money(a.plan.monthly?.left ?? null)} note="a month, as things stand now" tone={a.plan.monthly && a.plan.monthly.left < 0 ? 'bad' : undefined} />
      </div>
      <Waterfall monthly={a.plan.monthly} />
      <Card title="Budget by category" aside={<SpendingButton />}>
        <Table empty="No targets yet. Set what you usually spend." rows={b.lines} keyOf={(l: any) => l.categoryId} onRow={canEdit ? (l: any) => { openedRev.current = db.targets.get(`${l.categoryId}|${month}`)?._rev; setEditing(l) } : undefined}
          columns={[{ head: 'Category', cell: (l: any) => l.name, sort: (l: any) => l.name }, { head: 'Target', num: true, cell: (l: any) => (l.target ? money(l.target) : '—'), sort: (l: any) => l.target },
            { head: 'Spent', num: true, cell: (l: any) => money(l.actual), sort: (l: any) => l.actual }, { head: 'Projected', num: true, hide: true, cell: (l: any) => money(l.projected) },
            { head: 'Usual', num: true, hide: true, cell: (l: any) => (l.average === null ? '—' : money(l.average)) },
            { head: 'Status', cell: (l: any) => <span className={l.status === 'over' ? 'bad' : l.status === 'atRisk' ? 'warn' : 'muted'}>{({ over: '▲ Over', atRisk: '● At risk', ok: '✓ On track', noTarget: 'No target' } as any)[l.status]}</span> }]} />
        {b.notes.map((n: string) => <p key={n} className="muted">{n}</p>)}
      </Card>
      {editing && <Sheet title={`Target · ${editing.name}`} onClose={() => setEditing(null)}>
        <p className="muted">Suggested from recent months: {suggest(editing.categoryId) === null ? 'no history yet' : money(suggest(editing.categoryId))}. A change applies from {monthName(month)}.</p>
        <Form fields={[{ k: 'amount', label: 'Monthly target', type: 'money' }, { k: 'strict', label: 'Strict limit', type: 'check' }, { k: 'carryover', label: 'Carry unused money over', type: 'check' }]} value={{ amount: editing.target || suggest(editing.categoryId), strict: editing.strict, carryover: editing.carryover }}
          onSave={async (v) => { const id = `${editing.categoryId}|${month}`; assertUnchanged(store.db, 'targets', id, openedRev.current); await store.apply([{ c: 'targets', id, v: { id, categoryId: editing.categoryId, fromMonth: month, ...v } }], 'Set target'); setEditing(null) }} />
      </Sheet>}
      <Fold title="Irregular costs, budget settings and your own take-home">
      <div className="grid">
        <Records title="Irregular and annual costs" collection="planned" rows={list(db, 'planned')} fresh={() => ({ yearly: true, categoryId: '' })}
          columns={[{ head: 'Name', cell: (r) => r.label }, { head: 'Due', cell: (r) => dateText(r.dueDate), sort: (r) => r.dueDate }, { head: 'Amount', num: true, cell: (r) => money(r.amount) }]}
          fields={[{ k: 'label', label: 'Name' }, { k: 'amount', label: 'Amount', type: 'money' }, { k: 'dueDate', label: 'Due', type: 'date' }, { k: 'categoryId', label: 'Category', type: 'select', options: [['', 'None'], ...options(db, ['expense'])] }, { k: 'yearly', label: 'Every year', type: 'check' }]} />
        <Setting title="Budget settings" id="budgetSettings" fields={[{ k: 'floor', label: 'Keep at least this much in checking', type: 'money', zero: true }, { k: 'otherReserved', label: 'Other money set aside', type: 'money', zero: true }, { k: 'ceiling', label: 'Optional monthly spending ceiling', type: 'money', optional: true }, { k: 'startMonth', label: 'Count carryover from', type: 'month', optional: true }]} />
        <Records title="Regular take-home (your own figure)" collection="baselines" rows={list(db, 'baselines')} fresh={() => ({ fromMonth: today.slice(0, 7), per: 'biweekly' })}
          preview={(text) => <MonthlyPreview text={text} />}
          prepare={(v) => { if (!(v.payAmount > 0)) throw new Error('Enter the take-home amount.'); return { ...v, id: v.fromMonth, amount: monthlyFrom(v.payAmount, v.per) } }}
          empty="Worked out from paychecks of jobs not marked supplemental." columns={[{ head: 'From', cell: (r) => dateText(r.fromMonth) }, { head: 'Monthly', num: true, cell: (r) => money(r.amount) }]}
          fields={(r) => { Object.assign(r, { per: r.per ?? 'monthly', payAmount: r.payAmount ?? r.amount }); return [{ k: 'fromMonth', label: 'From month', type: 'month' }, { k: 'per', label: 'Take-home is', type: 'select', options: [['weekly', 'Weekly'], ['biweekly', 'Every two weeks'], ['semimonthly', 'Twice a month'], ['monthly', 'Monthly'], ['year', 'A year']] }, { k: 'payAmount', label: 'Take-home amount', type: 'money', optional: true }] }} />
      </div>
      </Fold>
      <Card title="Paycheck by paycheck">
        <Table rows={b.paychecks} keyOf={(p: any) => p.date} empty="Enter jobs and a paycheck to plan by pay date."
          columns={[{ head: 'Pay date', cell: (p: any) => dateText(p.date) }, { head: 'Take-home', num: true, cell: (p: any) => money(p.takeHome) }, { head: 'Everyday', num: true, cell: (p: any) => money(p.everyday) }, { head: 'Set aside', num: true, cell: (p: any) => money(p.setAside) }, { head: 'Left', num: true, cell: (p: any) => <span className={p.left < 0 ? 'bad' : ''}>{money(p.left)}</span> }]} />
      </Card>
    </>
  )
}

function Bills() {
  const { db, a, store, canEdit, run, today } = useApp()
  const cash = a.cash
  const careful = cash.scenarios.find((s: any) => s.mode === 'conservative')
  const known = new Set(list(db, 'schedules').map((s) => merchantKey(s.name)))
  const found = a.recurring.filter((r: any) => !known.has(merchantKey(r.name)))
  return (
    <>
      <div className="stats">
        <Stat label="Scheduled bills a month" value={list(db, 'schedules').some((s) => s.kind !== 'income') ? money(a.monthlyBills) : 'None entered'} />
        <Stat label="Left from regular pay" value={money(a.plan.monthly?.left ?? null)} note="after bills, debts, spending and tax" tone={a.plan.monthly && a.plan.monthly.left < 0 ? 'bad' : undefined} />
      </div>
      <Waterfall monthly={a.plan.monthly} />
      <div className="row"><BillButton /></div>
      {cash.duplicates.map((d: any) => (
        <p key={d.scheduleId} className="warn" role="status">“{d.name}” looks like your pay from {d.employer}, which the job already brings in, so it is counted once.{' '}
          {canEdit && <button className="quiet" onClick={() => run(() => store.apply([{ c: 'schedules', id: d.scheduleId, v: { ...db.schedules.get(d.scheduleId)!, separate: true } }], 'Count as separate income'), 'Now counted as well')}>It is separate income</button>}</p>))}
      <Card title="Balance ahead">
        {hasCash(db) && !settled(db, today) && <p className="warn">Early estimate: everyday spending is not recorded yet, so these balances are likely too high.</p>}
        {careful && hasCash(db) ? <><LineChart series={cash.scenarios.map((s: any) => ({ name: s.mode === 'conservative' ? 'Cautious' : s.mode === 'planned' ? 'Budgeted' : 'Usual', points: s.points.map((p: any) => p.balance) }))} labels={[careful.points[0]?.date, careful.points.at(-1)?.date]} />
          <p>{careful.belowZero ? <span className="bad">▲ Cautious forecast goes below zero on {dateText(careful.belowZero)}.</span> : careful.belowFloor ? <span className="warn">● Dips below what you keep in checking on {dateText(careful.belowFloor)}.</span> : <span className="good">✓ Stays above what you keep in checking. Lowest: {money(careful.lowest.balance)} on {dateText(careful.lowest.date)}.</span>}</p></> : <Empty>Enter what is in checking to forecast.</Empty>}
        {hasCash(db) && cash.notes.map((n: string) => <p key={n} className="muted">{n}</p>)}
      </Card>
      <Card title="Coming up">
        <Table rows={cash.events} keyOf={(e: any) => e.label + e.date + e.scheduleId} page={8}
          columns={[{ head: 'Date', cell: (e: any) => dateText(e.date) }, { head: 'What', cell: (e: any) => <>{e.label}{e.overdue && <em className="bad"> overdue</em>}{(!e.confirmed || (e.kind === 'pay' && e.estimated)) && <span className="muted"> (estimate)</span>}</> }, { head: 'Amount', num: true, cell: (e: any) => <span className={e.amount > 0 ? 'good' : ''}>{money(e.amount, true)}</span> },
            { head: '', cell: (e: any) => canEdit && e.scheduleId ? <button className="quiet" onClick={() => run(() => store.apply([{ c: 'done', id: safeId(`${e.scheduleId}|${e.dueDate}`), v: { id: safeId(`${e.scheduleId}|${e.dueDate}`), scheduleId: e.scheduleId, dueDate: e.dueDate } }], 'Mark dealt with'), 'Marked as dealt with')}>Done</button> : null }]} />
      </Card>
      <Fold title="Scheduled bills and income" open={!list(db, 'schedules').length}>
      <Records title="Scheduled bills and income" collection="schedules" rows={list(db, 'schedules')} fresh={() => ({ kind: 'bill', every: 'month', confirmed: true, bills: [] })}
        preview={(text) => <CategoryGuess db={db} text={text} />} prepare={(v) => withCategory(db, v)}
        columns={[{ head: 'Name', cell: (r) => r.name, sort: (r) => r.name }, { head: 'How often', cell: (r) => EVERY.find((x) => x[0] === r.every)?.[1] }, { head: 'Amount', num: true, cell: (r) => money(r.amount), sort: (r) => r.amount }]}
        fields={billFields(db)} />
      {!!found.length && <Card title="Repeating charges noticed in your records">
        <Table rows={found} keyOf={(r: any) => r.name} columns={[{ head: 'Payee', cell: (r: any) => r.name }, { head: 'Cadence', cell: (r: any) => r.cadence }, { head: 'Yearly', num: true, cell: (r: any) => money(r.yearly), sort: (r: any) => r.yearly }, { head: 'Next', cell: (r: any) => dateText(r.nextDate) },
          { head: '', cell: (r: any) => canEdit ? <button className="quiet" onClick={() => run(() => { const id = uid(); return store.apply([{ c: 'schedules', id, v: { id, name: r.name, kind: 'bill', every: r.cadence === 'weekly' ? 'week' : r.cadence === 'yearly' ? 'year' : r.cadence === 'quarterly' ? 'quarter' : 'month', amount: r.typical, firstDate: r.nextDate, categoryId: r.rows[0]?.categoryId ?? '', confirmed: true, variable: r.high > r.low, highAmount: r.high > r.low ? r.high : 0, bills: [] } }], 'Schedule bill') }, 'Added to scheduled bills')}>Track</button> : null }]} />
      </Card>}
      </Fold>
    </>
  )
}

function Income() {
  const { db, a, today } = useApp()
  const months = new Map<string, number>()
  for (const l of a.spending.income) months.set(l.name, l.total)
  return (
    <>
    <Jobs />
    <Card title="Where income came from this month">
      <Bars items={[...months].map(([key, value]) => ({ key, value }))} />
      <div className="stats">
        <Stat label="Regular take-home (monthly)" value={money(a.budget.baseline)} />
        <Stat label="Extra-job pay this month" value={list(db, 'jobs').some((j) => j.supplemental) ? money(extraPay(db, today.slice(0, 7))) : '—'} />
        <Stat label="Kept after tax, monthly" value={a.plan.supplemental ? money(a.plan.supplemental.monthly) : '—'} note={a.plan.supplemental ? `${(a.plan.supplemental.retentionBp / 100).toFixed(0)}% of gross` : 'No extra job recorded'} />
      </div>
      <p className="muted">Paychecks and taxes are under Plan, Taxes.</p>
    </Card>
    </>
  )
}

// Links written before the tabs were regrouped.
const OLD_TABS: Record<string, string> = { Transactions: 'Activity', Bills: 'Income and bills', Income: 'Income and bills' }

export default function Money({ params }: { params: URLSearchParams }) {
  const asked = params.get('tab') ?? 'Activity'
  const [tab, setTab] = useState(OLD_TABS[asked] ?? asked)
  const ids = params.get('ids')?.split(',') ?? []
  return (
    <>
      <Tabs tabs={['Activity', 'Budget', 'Income and bills', 'Subscriptions', 'Accounts']} value={tab} onChange={setTab} />
      {tab === 'Activity' && <><AutoSort /><Checks /><Transactions ids={ids} /><Fold title="Category rules"><Rules /></Fold></>}
      {tab === 'Budget' && <BudgetTab />}
      {tab === 'Income and bills' && <><Income /><Bills /></>}
      {tab === 'Subscriptions' && <Subscriptions />}
      {tab === 'Accounts' && <Accounts />}
    </>
  )
}
