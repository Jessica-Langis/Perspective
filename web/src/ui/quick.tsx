import { byName } from '../data/model.ts'
import { useState } from 'react'
import { uid, list } from '../data/model.ts'
import { payees, quickDefaults, quickTxn } from '../logic/quick.ts'
import { useApp } from './app.tsx'
import { Sheet, fromText, typed } from './kit.tsx'

/** Amount, payee, Save. The guessed category and account are shown and can be changed. */
export function QuickAdd({ onClose }: { onClose: () => void }) {
  const { db, store, today, say } = useApp()
  const blank = { amount: '', payee: '', direction: 'out', date: today, accountId: '', categoryId: '' }
  const [q, setQ] = useState(blank)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const found = quickDefaults(db, q.payee, q.direction)
  const pick = (kinds: string[]) => byName(list(db, 'accounts')).filter((x) => kinds.includes(x.kind) && !x.closed).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setQ({ ...q, [k]: e.target.value })
  const save = async (again: boolean) => {
    setError(''); setBusy(true)
    try {
      const amount = fromText({ k: 'amount', label: 'Amount', type: 'money', optional: true }, q.amount) as number | null
      const txn = quickTxn(db, { ...q, amount }, uid())
      await store.apply([{ c: 'txns', id: txn.id, v: txn }], 'Add transaction')
      say(`Saved ${txn.description}`)
      again ? setQ({ ...blank, date: q.date }) : onClose()
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  if (!list(db, 'accounts').some((x) => ['asset', 'liability'].includes(x.kind) && !x.closed)) return (
    <Sheet title="Quick add" onClose={onClose}>
      <p>Add a bank or card account first, so there is somewhere to put the money.</p>
      <div className="row"><button onClick={() => { location.hash = '#/money?tab=Accounts'; onClose() }}>Go to Accounts</button></div>
    </Sheet>
  )
  return (
    <Sheet title="Quick add" onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(false) }}>
        <label><span>Amount</span><input autoFocus inputMode="decimal" value={q.amount} onChange={set('amount')} /></label>
        <label><span>{q.direction === 'out' ? 'Paid to' : 'Received from'}</span><input list="payees" value={q.payee} onChange={set('payee')} />
          <datalist id="payees">{payees(db).map((p) => <option key={p} value={p} />)}</datalist></label>
        <label><span>Money</span><select value={q.direction} onChange={(e) => setQ({ ...q, direction: e.target.value, categoryId: '' })}><option value="out">Out</option><option value="in">In</option></select></label>
        <label><span>Category</span><select value={q.categoryId || found.categoryId} onChange={set('categoryId')}>{byName(list(db, 'accounts')).filter((x) => (x.kind === (q.direction === 'out' ? 'expense' : 'income') || x.id === 'transfer') && !x.closed).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          {q.payee.trim() && !q.categoryId && <small>{found.why}</small>}</label>
        <label><span>Account</span><select value={q.accountId || found.accountId} onChange={set('accountId')}>{pick(['asset', 'liability'])}</select></label>
        <label><span>Date</span><input type="date" required value={q.date} onChange={set('date')} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row">
          <button type="submit" disabled={busy}>Save</button>
          <button type="button" className="quiet" disabled={busy || typed(q.amount) === null} onClick={() => void save(true)}>Save and add another</button>
        </div>
      </form>
    </Sheet>
  )
}
