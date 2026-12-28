import { money } from '../data/format.ts'
import { annualGross, monthlyFrom, perPeriod, type Pay } from '../logic/pay.ts'
import { typed } from './kit.tsx'

const ROWS: [string, string][] = [['weekly', 'Weekly'], ['biweekly', 'Every two weeks'], ['semimonthly', 'Twice a month'], ['monthly', 'Monthly'], ['year', 'A year']]

/** What the pay typed so far comes to, shown while typing. */
export function PayPreview({ text }: { text: any }) {
  const pay: Pay = { payBasis: text.payBasis, frequency: text.frequency, annualSalary: typed(text.annualSalary, 100), hourlyRate: typed(text.hourlyRate, 100), hoursPerWeek: typed(text.hoursPerWeek), paidWeeks: typed(text.paidWeeks), grossPerPay: typed(text.grossPerPay, 100) }
  const annual = annualGross(pay)
  if (annual === null) return <p className="muted">Enter the pay to see it by week, paycheck, month and year.</p>
  return (
    <div aria-live="polite">
      <ul className="lines">{ROWS.map(([k, label]) => <li key={k}><span>{label}{k === text.frequency && ' (your paycheck)'}</span><b>{money(perPeriod(annual, k), true)}</b></li>)}</ul>
      <p className="muted">Gross, before taxes and deductions. Averages over the year.</p>
    </div>
  )
}

export function MonthlyPreview({ text }: { text: any }) {
  const amount = typed(text.payAmount, 100)
  return <p className="muted" aria-live="polite">{amount && amount > 0 ? <>Comes to <b>{money(monthlyFrom(amount, text.per), true)}</b> a month.</> : 'The monthly figure is worked out for you.'}</p>
}
