// Things only the household can settle: transfers, and what a loan is for.
import { dateText, money } from '../data/format.ts'
import { PURPOSES, purposeOps, unknownLoans } from '../logic/loans.ts'
import { moneySide } from '../logic/rules.ts'
import { answerOps, linkOps, possibleTransfers, transferPairs } from '../logic/transfers.ts'
import { useApp } from './app.tsx'
import { Fold } from './kit.tsx'

export function Checks() {
  const { db, store, canEdit, run } = useApp()
  const loans = unknownLoans(db), pairs = transferPairs(db), maybe = possibleTransfers(db)
  if (!canEdit || (!loans.length && !pairs.length && !maybe.length)) return null
  const name = (id?: string) => (id ? db.accounts.get(id)?.name : '')
  return (
    <div className="checks">
      {loans.map((a) => (
        <label key={a.id} className="row"><span>What is <b>{a.name}</b> for?</span>
          <select value="" aria-label={`Purpose of ${a.name}`} onChange={(e) => void run(() => store.apply(purposeOps(store.db, a.id, e.target.value), 'Loan purpose'), 'Saved')}>
            <option value="">Choose…</option>{PURPOSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select></label>))}
      {!!pairs.length && <Fold title={`Transfers seen on both accounts · ${pairs.length}`}>
        <p className="muted">Linking counts each once, as neither spending nor income.</p>
        <ul className="lines">{pairs.slice(0, 20).map((p) => <li key={p.out.id}><span>{p.out.description}<br /><small>{dateText(p.out.date)} · {name(moneySide(db, p.out)?.accountId)} to {name(moneySide(db, p.in)?.accountId)}</small></span><b>{money(Math.abs(moneySide(db, p.out)!.amount), true)}</b></li>)}</ul>
        <button onClick={() => void run(() => store.applyAll(linkOps(store.db, transferPairs(store.db)), 'Link transfers'), `Linked ${pairs.length}`)}>Link {pairs.length === 1 ? 'it' : `all ${pairs.length}`}</button>
      </Fold>}
      {!!maybe.length && <Fold title={`Possible transfers to confirm · ${maybe.length}`}>
        <p className="muted">Only one side is recorded, so these still count until you say.</p>
        <ul className="lines">{maybe.slice(0, 10).map((t) => <li key={t.id}><span>{t.description}<br /><small>{dateText(t.date)} · {money(moneySide(db, t)?.amount ?? 0, true)}</small></span>
          <span className="row"><button onClick={() => void run(() => store.apply(answerOps(store.db, [t], true), 'Mark as transfer'), 'Marked as a transfer')}>Transfer</button>
            <button className="quiet" onClick={() => void run(() => store.apply(answerOps(store.db, [t], false), 'Not a transfer'), 'Kept as it is')}>Not one</button></span></li>)}</ul>
      </Fold>}
    </div>
  )
}
