import { useState } from 'react'
import { money, dateText } from '../data/format.ts'
import { uid } from '../data/model.ts'
import { listed, listedYearly, listOps, running, seen, subscriptions, summary, type Listed, type Subscription } from '../logic/subscriptions.ts'
import { useApp } from './app.tsx'
import { Card, Empty, Fold, Form, Sheet, Stat } from './kit.tsx'

const EVERY = { weekly: 'a week', monthly: 'a month', quarterly: 'a quarter', yearly: 'a year' }

export function Subscriptions() {
  const { db, store, today, go, canEdit, run } = useApp()
  const [editing, setEditing] = useState<Listed | null>(null)
  const all = subscriptions(db, today)
  const mine = [...listed(db)].sort((a, b) => listedYearly(b) - listedYearly(a))
  const s = summary(all, mine)
  const save = async (item: Listed, remove = false) => {
    const ops = listOps(store.db, item, remove)
    await run(() => store.apply(ops, 'Subscription list'), remove ? 'Removed' : 'Saved')
    setEditing(null)
  }

  const rows = (list: Subscription[]) => (
    <ul className="subs">{list.map((x) => (
      <li key={x.id}>
        <button className="row-link" onClick={() => go(`money?ids=${x.txnIds.join(',')}`)} aria-label={`${x.name}: see the charges`}>
          <span><b>{x.name}</b>{x.isNew && !x.stopped && <span className="tag">New</span>}
            <small>{x.yearly ? `${money(x.yearly)} a year · ` : ''}last {dateText(x.last)} · since {dateText(x.first)}</small>
            {!!x.was && <small className="warn">Price went up from {money(x.was, true)}</small>}</span>
          <b>{money(x.amount, true)} <small>{x.cadence ? EVERY[x.cadence] : 'once'}</small></b>
        </button>
      </li>))}</ul>
  )

  const once = all.filter((x) => !x.cadence && !x.stopped)
  const ended = all.filter((x) => x.stopped)

  const byHand = (
    <>
      <Card title="Added by you" aside={canEdit && <button onClick={() => setEditing({ id: uid(), name: '', amount: 0, cadence: 'monthly', via: '' })}>Add</button>}>
        <p className="muted">For ones your bank line hides, such as those billed through Amazon. They count in the totals above, not again in spending.</p>
        {mine.length ? <ul className="subs">{mine.map((x) => (
          <li key={x.id}>
            <button className="row-link" disabled={!canEdit} onClick={() => setEditing(x)} aria-label={`${x.name}: change`}>
              <span><b>{x.name}</b><small>{money(listedYearly(x))} a year{x.via ? ` · billed through ${x.via}` : ''}</small>
                {seen(x, s.live) && <small className="warn">Also found in your bank entries, so counted once.</small>}</span>
              <b>{money(x.amount, true)} <small>{EVERY[x.cadence]}</small></b>
            </button>
          </li>))}</ul> : <Empty>Nothing added yet.</Empty>}
      </Card>
      {editing && <Sheet title={mine.some((x) => x.id === editing.id) ? 'Change subscription' : 'Add a subscription'} onClose={() => setEditing(null)}>
        <Form fields={[{ k: 'name', label: 'Name' }, { k: 'amount', label: 'Price', type: 'money' }, { k: 'cadence', label: 'How often', type: 'select', options: [['monthly', 'Monthly'], ['yearly', 'Yearly'], ['quarterly', 'Quarterly'], ['weekly', 'Weekly']] }, { k: 'via', label: 'Billed through', optional: true, hint: 'For example Amazon' }]}
          value={{ ...editing, amount: editing.amount || null }} onSave={(v) => save(v as Listed)}
          onDelete={mine.some((x) => x.id === editing.id) ? () => save(editing, true) : undefined} />
      </Sheet>}
    </>
  )

  return (
    <>
      <div className="stats">
        <Stat label="A month" value={money(s.monthly)} note={`${s.count} subscription${s.count === 1 ? '' : 's'}`} />
        <Stat label="A year" value={money(s.yearly)} />
      </div>
      <Card title="Found in your entries" aside={<span className="muted">Highest cost first</span>}>
        {s.live.length ? rows(all.filter(running)) : <Empty>{all.length ? 'Nothing is charging at the moment.' : 'No repeating charges found yet. It takes a few months of imported statements.'}</Empty>}
      </Card>
      {byHand}
      {!!once.length && <Fold title={`Charged once so far · ${once.length}`}><Card><p className="muted">Not counted until it shows how often it charges.</p>{rows(once)}</Card></Fold>}
      {!!ended.length && <Fold title={`No longer charging · ${ended.length}`}><Card>{rows(ended)}</Card></Fold>}
    </>
  )
}
