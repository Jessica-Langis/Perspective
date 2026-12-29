import { useState } from 'react'
import { money } from '../data/format.ts'
import { balanceItems, balanceOps, ledgerOn, unstarted, TOLERANCE, type Entry, type Item } from '../logic/balances.ts'
import { openingBalance } from '../logic/pay.ts'
import { useApp } from './app.tsx'
import { Sheet, fromText, typed } from './kit.tsx'

type Row = { amount: string; adjust?: boolean; overdrawn?: boolean }

/** Every balance on one sheet. A row left blank is not changed. */
export function UpdateBalances({ onClose }: { onClose: () => void }) {
  const { db, a, store, today, say } = useApp()
  const [items] = useState(() => balanceItems(db))
  const [date, setDate] = useState(today)
  const [rows, setRows] = useState<Record<string, Row>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (id: string, more: Partial<Row>) => setRows({ ...rows, [id]: { ...(rows[id] ?? { amount: '' }), ...more } })
  const line = (id: string) => a.wealth.lines.find((l: any) => l.id === id)

  const now = (i: Item) => {
    const l = line(i.id)
    const value = i.kind === 'value' ? l?.value : ledgerOn(db, i.id, today) * (i.owed ? -1 : 1)
    return <>{i.owed ? 'owed ' : ''}{money(value ?? null)}{i.kind === 'value' && (l?.asOf ? <> as of {l.asOf}{l.stale && <span className="warn"> ● old</span>}</> : ' · no value recorded')}</>
  }
  const compare = (i: Item) => {
    const n = typed(rows[i.id]?.amount, 100)
    if (i.kind === 'value' || n === null || !date) return null
    if (unstarted(db, i.id)) return <small className="good">This becomes the starting balance.</small>
    const difference = openingBalance(i.owed ? 'liability' : 'asset', n, rows[i.id].overdrawn) - ledgerOn(db, i.id, date)
    if (Math.abs(difference) <= TOLERANCE) return <small className="good">✓ Matches your records</small>
    return <>
      <small className="warn">Your records show {money(ledgerOn(db, i.id, date) * (i.owed ? -1 : 1), true)}, a difference of {money(Math.abs(difference), true)}. Importing the statement may explain it.</small>
      <span className="row"><label className="check"><input type="checkbox" checked={!!rows[i.id].adjust} onChange={(e) => set(i.id, { adjust: e.target.checked })} /> <span>Add an adjustment so they agree</span></label></span>
    </>
  }
  const save = async () => {
    setError(''); setBusy(true)
    try {
      if (!date) throw new Error('Enter the date of these balances.')
      const entries: Entry[] = items.map((i) => ({ id: i.id, adjust: rows[i.id]?.adjust, overdrawn: rows[i.id]?.overdrawn,
        amount: fromText({ k: i.id, label: i.name, type: 'money', optional: true }, rows[i.id]?.amount ?? '') as number | null }))
      const { ops, results } = balanceOps(store.db, entries, date)
      if (!ops.length) throw new Error('Type at least one balance.')
      await store.apply(ops, 'Update balances')
      const off = results.filter((r) => Math.abs(r.difference) > TOLERANCE && !rows[r.id]?.adjust).length
      say(off ? `Saved. ${off} balance${off > 1 ? 's do' : ' does'} not match your records yet; see Home.` : 'Balances saved')
      onClose()
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <Sheet title="Update balances" onClose={onClose}>
      <p className="muted">Fill in what you have; leave the rest blank. For a card or loan, enter what you owe.</p>
      <form className="balances" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <label className="row"><span>Balances as of</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        {!items.length && <p className="empty">Add accounts under Money, or property under Wealth, first.</p>}
        <ul className="lines">{items.map((i) => <li key={i.id}>
          <span><b>{i.name}</b><br /><small>{now(i)}</small></span>
          <input inputMode="decimal" aria-label={`${i.name} balance`} placeholder={i.owed ? 'Owed' : 'Balance'} value={rows[i.id]?.amount ?? ''} onChange={(e) => set(i.id, { amount: e.target.value })} />
          <span className="under">
            {i.kind === 'ledger' && !i.owed && !!rows[i.id]?.amount && <label className="check"><input type="checkbox" checked={!!rows[i.id].overdrawn} onChange={(e) => set(i.id, { overdrawn: e.target.checked })} /> <span>Overdrawn (below zero)</span></label>}
            {compare(i)}
          </span>
        </li>)}</ul>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row"><button type="submit" disabled={busy || !items.length}>Save</button></div>
      </form>
    </Sheet>
  )
}

export function BalancesButton({ className = '' }: { className?: string }) {
  const { canEdit } = useApp()
  const [open, setOpen] = useState(false)
  if (!canEdit) return null
  return <><button className={className} onClick={() => setOpen(true)}>Update balances</button>{open && <UpdateBalances onClose={() => setOpen(false)} />}</>
}
