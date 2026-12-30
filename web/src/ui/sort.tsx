import { byName } from '../data/model.ts'
import { useState } from 'react'
import { list, UNCAT_IN, UNCAT_OUT } from '../data/model.ts'
import { money } from '../data/format.ts'
import { sortGroups, sortOps } from '../logic/sort.ts'
import { useApp } from './app.tsx'
import { Sheet } from './kit.tsx'

/** One choice per payee for everything still without a category. */
export function SortSheet({ onClose }: { onClose: () => void }) {
  const { db, store, say } = useApp()
  const [groups] = useState(() => sortGroups(db))
  const [picked, setPicked] = useState<Record<string, string>>(() => Object.fromEntries(groups.map((g) => [g.id, g.guess])))
  const [remember, setRemember] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const choices = (kind: string) => byName(list(db, 'accounts')).filter((x) => (x.kind === kind || x.id === 'transfer') && !x.closed && x.id !== UNCAT_IN && x.id !== UNCAT_OUT)
  const save = async () => {
    setError(''); setBusy(true)
    try {
      const ops = sortOps(store.db, groups, picked, remember)
      if (!ops.length) throw new Error('Choose at least one category.')
      await store.apply(ops, 'Sort categories')
      say('Categories saved')
      onClose()
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <Sheet title="Sort by payee" onClose={onClose}>
      {!groups.length ? <p className="empty">Everything has a category.</p> : <form className="balances" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <ul className="lines">{groups.map((g) => <li key={g.id}>
          <span><b>{g.name}</b><br /><small>{g.txns.length} {g.way === 'in' ? 'deposit' : 'payment'}{g.txns.length === 1 ? '' : 's'}, {money(g.total, true)}</small></span>
          <select aria-label={`Category for ${g.name}`} value={picked[g.id]} onChange={(e) => setPicked({ ...picked, [g.id]: e.target.value })}>
            <option value="">Leave for now</option>
            {choices(g.way === 'in' ? 'income' : 'expense').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </li>)}</ul>
        <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /><span>Use the same for these payees next time</span></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row"><button type="submit" disabled={busy}>Save</button></div>
      </form>}
    </Sheet>
  )
}

