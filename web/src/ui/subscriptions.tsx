import { useState } from 'react'
import { money, dateText } from '../data/format.ts'
import { uid } from '../data/model.ts'
import { listed, listedYearly, listOps, markOps, running, within, subscriptions, summary, type Listed, type Subscription } from '../logic/subscriptions.ts'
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

  const mark = (x: Subscription, value: 'yes' | 'no' | null) => void run(() => store.apply(markOps(store.db, x.id, value), 'Subscription'), 'Saved')
  const rows = (list: Subscription[]) => (
    <ul className="subs">{list.map((x) => (
      <li key={x.id}>
        <button className="row-link" onClick={() => go(`money?ids=${x.txnIds.join(',')}`)} aria-label={`${x.name}: see the charges`}>
          <span><b>{x.name}</b>{x.isNew && !x.stopped && <span className="tag">New</span>}
            <small>{x.yearly ? `${money(x.yearly)} a year · ` : ''}last {dateText(x.last)} · since {dateText(x.first)}</small>
            {!!x.was && <small className="warn">Price went up from {money(x.was, true)}</small>}
            <small>{x.mark === 'yes' ? 'Confirmed by you' : x.mark === 'no' ? 'You said this is not one' : 'Detected from your entries'}{x.next && x.next >= today && !x.stopped ? ` · likely to renew about ${dateText(x.next)}` : ''}</small></span>
          <b>{money(x.amount, true)} <small>{x.cadence ? EVERY[x.cadence] : 'once'}</small></b>
        </button>
        {canEdit && <span className="row">
          {x.mark ? <button className="quiet" onClick={() => mark(x, null)}>Undo answer</button> : <>
            <button className="quiet" onClick={() => mark(x, 'yes')}>Confirm</button>
            <button className="quiet" onClick={() => mark(x, 'no')}>Not a subscription</button></>}
        </span>}
      </li>))}</ul>
  )

  const dismissed = all.filter((x) => x.mark === 'no')
  const once = all.filter((x) => !x.cadence && !x.stopped && x.mark !== 'no')
  const ended = all.filter((x) => x.stopped && x.mark !== 'no')

  const note = (x: Listed) => {
    const found = within(x, s.live)
    return found && <small className="warn">{found.how === 'same' ? 'Also found in your bank entries, so counted once.' : `Taken to be part of the ${found.name} charge below, so not added again.`}</small>
  }
  const byHand = (
    <>
      <Card title="Added by you" aside={canEdit && <button onClick={() => setEditing({ id: uid(), name: '', amount: 0, cadence: 'monthly', via: '' })}>Add</button>}>
        <p className="muted">For ones your bank line hides, such as those billed through Amazon. They count in the totals above, not again in spending.</p>
        {mine.length ? <ul className="subs">{mine.map((x) => (
          <li key={x.id}>
            <button className="row-link" disabled={!canEdit} onClick={() => setEditing(x)} aria-label={`${x.name}: change`}>
              <span><b>{x.name}</b><small>{money(listedYearly(x))} a year{x.via ? ` · billed through ${x.via}` : ''}</small>
                {note(x)}</span>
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
      {!!dismissed.length && <Fold title={`Not subscriptions · ${dismissed.length}`}><Card>{rows(dismissed)}</Card></Fold>}
      {!!ended.length && <Fold title={`May have stopped · ${ended.length}`}><Card>{rows(ended)}</Card></Fold>}
    </>
  )
}
