import { byName } from '../data/model.ts'
import { useState } from 'react'
import { list, UNCAT_OUT, type Txn } from '../data/model.ts'
import { addMonths, money, monthName } from '../data/format.ts'
import { useApp } from './app.tsx'
import { Sheet, fromText } from './kit.tsx'
import { targetOps, targetNow } from '../logic/targets.ts'

/** Every category on one sheet. A box left blank is not changed. */
export function UsualSpending({ onClose }: { onClose: () => void }) {
  const { db, store, month, today, say } = useApp()
  const [rows] = useState(() => byName(list(db, 'accounts')).filter((x) => x.kind === 'expense' && !x.closed && x.id !== UNCAT_OUT))
  const [text, setText] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((c) => { const t = targetNow(db, c.id, month); return [c.id, t ? String(t.amount / 100) : ''] })))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  /** What a typical recent month cost, where there is history. */
  const usual = (id: string) => {
    const by = Array.from({ length: 6 }, (_, i) => addMonths(today.slice(0, 7), i - 6))
      .map((m) => (list(db, 'txns') as Txn[]).filter((t) => !t.voided && t.date.startsWith(m)).flatMap((t) => t.postings).filter((p) => p.accountId === id).reduce((n, p) => n + p.amount, 0))
      .filter((v) => v > 0).sort((a, b) => a - b)
    return by.length ? by[Math.floor(by.length / 2)] : null
  }
  const save = async () => {
    setError(''); setBusy(true)
    try {
      const amounts = Object.fromEntries(rows.map((c) => [c.id, fromText({ k: c.id, label: c.name, type: 'money', optional: true }, text[c.id]) as number | null]))
      const ops = targetOps(store.db, amounts, month)
      if (!ops.length) throw new Error('Type at least one amount.')
      await store.apply(ops, 'Set usual spending')
      say('Usual spending saved')
      onClose()
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <Sheet title="Usual spending" onClose={onClose}>
      <p className="muted">A rough monthly figure for each. Leave blank what does not apply, and leave out bills you have already added. Applies from {monthName(month)}.</p>
      <form className="balances" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <ul className="lines">{rows.map((c) => <li key={c.id}>
          <span><b>{c.name}</b>{usual(c.id) !== null && <><br /><small>usually about {money(usual(c.id))}</small></>}</span>
          <input inputMode="decimal" aria-label={`${c.name} a month`} placeholder="A month" value={text[c.id]} onChange={(e) => setText({ ...text, [c.id]: e.target.value })} />
        </li>)}</ul>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row"><button type="submit" disabled={busy}>Save</button></div>
      </form>
    </Sheet>
  )
}

export function SpendingButton() {
  const { canEdit } = useApp()
  const [open, setOpen] = useState(false)
  if (!canEdit) return null
  return <><button className="quiet" onClick={() => setOpen(true)}>Set usual spending</button>{open && <UsualSpending onClose={() => setOpen(false)} />}</>
}
