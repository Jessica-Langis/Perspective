import { useState } from 'react'
import { setupSteps, extraSteps, type Step } from '../logic/setup.ts'
import { useApp } from './app.tsx'
import { PayCalculator } from './calculator.tsx'
import { AddBill } from './bills.tsx'
import { UsualSpending } from './spending.tsx'
import { SortSheet } from './sort.tsx'
import { Card } from './kit.tsx'

/** Shown on Home until everything is entered, or it is put away. Settings can bring it back. */
export function Checklist() {
  const { db, store, canEdit, go, run } = useApp()
  const [open, setOpen] = useState('')
  const steps = setupSteps(db)
  const extras = extraSteps(db)
  const left = steps.filter((s) => !s.done)
  if (!canEdit || (!left.length && extras.every((s) => s.done)) || db.settings.get('checklist')?.value?.hidden) return null
  // The steps with their own sheet open it here, so nothing has to be hunted for.
  const sheets = ['pay', 'bills', 'spending', 'sort']
  const first = left[0] ?? extras.find((s) => !s.done)
  const line = (s: Step) => <li key={s.id}>
    <span>{s.done ? '✓ ' : ''}<b>{s.label}</b><br /><small>{s.why}</small></span>
    {!s.done && <button className={s.id === first?.id ? '' : 'quiet'} onClick={() => (sheets.includes(s.id) ? setOpen(s.id) : go(s.go))}>{s.id === first?.id ? 'Start' : 'Open'}</button>}
  </li>
  return (
    <Card title={`Get set up · ${steps.length - left.length} of ${steps.length} done`} aside={<button className="quiet" onClick={() => run(() => store.apply([{ c: 'settings', id: 'checklist', v: { ...db.settings.get('checklist'), id: 'checklist', value: { hidden: true } } }], 'Hide setup list'), 'Setup list hidden. Settings can show it again.')}>Hide</button>}>
      <ul className="lines">{steps.map(line)}</ul>
      <h3>Then, for sharper figures</h3>
      <ul className="lines">{extras.map(line)}</ul>
      {open === 'pay' && <PayCalculator job={null} onClose={() => setOpen('')} />}
      {open === 'bills' && <AddBill onClose={() => setOpen('')} />}
      {open === 'spending' && <UsualSpending onClose={() => setOpen('')} />}
      {open === 'sort' && <SortSheet onClose={() => setOpen('')} />}
    </Card>
  )
}
