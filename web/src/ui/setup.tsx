import { useState } from 'react'
import { setupSteps } from '../logic/setup.ts'
import { useApp } from './app.tsx'
import { PayCalculator } from './calculator.tsx'
import { Card } from './kit.tsx'

/** Shown on Home until everything is entered, or it is put away. */
export function Checklist() {
  const { db, store, canEdit, go, run } = useApp()
  const [adding, setAdding] = useState(false)
  const steps = setupSteps(db)
  const left = steps.filter((s) => !s.done)
  if (!canEdit || !left.length || db.settings.get('checklist')?.value?.hidden) return null
  return (
    <Card title={`Get set up · ${steps.length - left.length} of ${steps.length} done`} aside={<button className="quiet" onClick={() => run(() => store.apply([{ c: 'settings', id: 'checklist', v: { id: 'checklist', value: { hidden: true } } }], 'Hide setup list'), 'Setup list hidden')}>Hide</button>}>
      <ul className="lines">{steps.map((s) => <li key={s.id}>
        <span>{s.done ? '✓ ' : ''}<b>{s.label}</b><br /><small>{s.why}</small></span>
        {!s.done && <button className={s === left[0] ? '' : 'quiet'} onClick={() => (s.id === 'pay' ? setAdding(true) : go(s.go))}>{s === left[0] ? 'Start' : 'Open'}</button>}
      </li>)}</ul>
      {adding && <PayCalculator job={null} onClose={() => setAdding(false)} />}
    </Card>
  )
}
