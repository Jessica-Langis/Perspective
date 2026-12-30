import { money, dateText } from '../data/format.ts'
import { running, subscriptions, summary, type Subscription } from '../logic/subscriptions.ts'
import { useApp } from './app.tsx'
import { Card, Empty, Fold, Stat } from './kit.tsx'

const EVERY = { weekly: 'a week', monthly: 'a month', quarterly: 'a quarter', yearly: 'a year' }

export function Subscriptions() {
  const { db, today, go } = useApp()
  const all = subscriptions(db, today)
  const s = summary(all)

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

  if (!all.length) return <Card title="Subscriptions"><Empty>No repeating charges found yet. It takes a few months of imported statements.</Empty></Card>
  return (
    <>
      <div className="stats">
        <Stat label="A month" value={money(s.monthly)} note={`${s.live.length} subscription${s.live.length === 1 ? '' : 's'}`} />
        <Stat label="A year" value={money(s.yearly)} />
      </div>
      <Card title="Subscriptions" aside={<span className="muted">Highest cost first</span>}>
        {s.live.length ? rows(all.filter(running)) : <Empty>Nothing is charging at the moment.</Empty>}
      </Card>
      {!!once.length && <Fold title={`Charged once so far · ${once.length}`}><Card><p className="muted">Not counted until it shows how often it charges.</p>{rows(once)}</Card></Fold>}
      {!!ended.length && <Fold title={`No longer charging · ${ended.length}`}><Card>{rows(ended)}</Card></Fold>}
    </>
  )
}
