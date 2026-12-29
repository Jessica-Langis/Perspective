import { money } from '../data/format.ts'
import { monthlyFrom } from '../logic/pay.ts'
import { typed } from './kit.tsx'

export function MonthlyPreview({ text }: { text: any }) {
  const amount = typed(text.payAmount, 100)
  return <p className="muted" aria-live="polite">{amount && amount > 0 ? <>Comes to <b>{money(monthlyFrom(amount, text.per), true)}</b> a month.</> : 'The monthly figure is worked out for you.'}</p>
}
