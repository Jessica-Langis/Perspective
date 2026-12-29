import { money, monthName } from '../data/format.ts'
import type { Ledger } from '../logic/spending.ts'

const short = (m: string) => monthName(m).slice(0, 3)
const axis = (c: number) => (c >= 100000 ? `$${Math.round(c / 100000)}k` : money(c))
/** A round number at or above the largest value, in cents. */
const ceiling = (max: number) => { const step = 10 ** Math.floor(Math.log10(Math.max(100000, max))); return Math.ceil(max / step) * step || step }

/** Recorded income, regular and extra, beside recorded spending, month by month. */
export function IncomeSpending({ l, months, onPick }: { l: Ledger; months: string[]; onPick: (month: string) => void }) {
  const rows = months.map((m) => ({ m, t: l.totals(m), state: l.state(m).state }))
  const top = ceiling(Math.max(1, ...rows.flatMap((r) => [r.t.income, r.t.spending])))
  const h = (v: number) => `${(Math.max(0, v) / top) * 100}%`
  return (
    <div className="trend">
      <div className="plot">
        <div className="scale" aria-hidden="true"><span>{axis(top)}</span><span>{axis(top / 2)}</span><span>$0</span></div>
        <ol>{rows.map(({ m, t, state }) => (
          <li key={m} className={state}>
            <button onClick={() => onPick(m)} aria-label={`${monthName(m)}${state === 'complete' ? '' : state === 'current' ? ', so far' : ', incomplete'}: regular income ${money(t.primary + t.otherIncome)}, extra income ${money(t.supplemental)}, spending ${money(t.spending)}. Look.`}
              title={`${monthName(m)}\nRegular ${money(t.primary + t.otherIncome)}\nExtra ${money(t.supplemental)}\nSpending ${money(t.spending)}`}>
              <span className="bar in"><i className="extra" style={{ height: h(t.supplemental) }} /><i className="main" style={{ height: h(t.primary + t.otherIncome) }} /></span>
              <span className="bar out"><i style={{ height: h(t.spending) }} /></span>
            </button>
            <span className="when">{short(m)}{state === 'complete' ? '' : '*'}</span>
          </li>))}</ol>
      </div>
      <p className="legend keys"><span className="k-main">Regular income</span><span className="k-extra">Extra income</span><span className="k-out">Spending</span></p>
      {rows.some((r) => r.state !== 'complete') && <p className="muted">* Not a complete month, so it is not used in comparisons.</p>}
    </div>
  )
}
