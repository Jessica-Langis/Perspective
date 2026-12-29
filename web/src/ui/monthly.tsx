import { money } from '../data/format.ts'

/** Where a month of regular pay goes: the same two answers on every screen. */
export function Waterfall({ monthly: m }: { monthly: any }) {
  if (!m) return <p className="muted">Needs take-home pay and usual spending before anything can be called left over.</p>
  const rows: [string, number, boolean?][] = [
    ['Take-home from regular jobs', m.takeHome], ['Required debt payments', -m.required], ['Bills', -m.bills], ['Everyday spending', -m.everyday],
    ['Yearly costs, a month’s share', -m.irregular], ['Tax to set aside', -m.tax], ['Left from regular pay', m.left, true],
    ...(m.fixed === null ? [] : [['Your own spare amount, used instead', m.fixed] as [string, number]]),
    ['Extra-job pay kept for debt and savings', m.extraKept], ['Planned investing', -m.invest], ['Free to direct', m.free, true],
  ]
  return (
    <details>
      <summary>How this is worked out</summary>
      <ul className="lines">{rows.filter(([, v, total]) => total || v).map(([label, v, total]) => <li key={label}><span>{total ? <b>{label}</b> : label}</span><b>{money(v)}</b></li>)}</ul>
    </details>
  )
}
