import { byName } from '../data/model.ts'
import { useState } from 'react'
import { list, uid, type DB } from '../data/model.ts'
import { saveOps } from '../logic/entry.ts'
import { useApp } from './app.tsx'
import { Form, Sheet, FieldError, type Field } from './kit.tsx'
import { billCategory } from '../logic/billcategory.ts'

export const EVERY: [string, string][] = [['month', 'Monthly'], ['week', 'Weekly'], ['twoWeeks', 'Every two weeks'], ['twiceMonth', 'Twice a month'], ['quarter', 'Quarterly'], ['halfYear', 'Twice a year'], ['year', 'Yearly'], ['once', 'Once']]
const KINDS: [string, string][] = [['bill', 'Bill'], ['income', 'Income'], ['payment', 'Card or loan payment']]

const options = (db: DB, kinds: string[]): [string, string][] => byName(list(db, 'accounts')).filter((x) => kinds.includes(x.kind) && !x.closed).map((x) => [x.id, x.name])

export const billFields = (db: DB): Field[] => [
  { k: 'name', label: 'Name' }, { k: 'kind', label: 'Kind', type: 'select', options: KINDS }, { k: 'every', label: 'How often', type: 'select', options: EVERY },
  { k: 'amount', label: 'Usual amount', type: 'money', hint: 'For a card payment, 0 means the whole balance' }, { k: 'firstDate', label: 'A due date', type: 'date' },
  { k: 'accountId', label: 'Paid from', type: 'select', options: [['', 'Main account'], ...options(db, ['asset'])] }, { k: 'categoryId', label: 'Category', type: 'select', options: [['', 'Guess from the name'], ...options(db, ['expense'])] },
  { k: 'liabilityId', label: 'Card or loan it pays', type: 'select', options: [['', 'None'], ...options(db, ['liability'])], show: (v) => v.kind === 'payment' },
  { k: 'variable', label: 'Amount varies', type: 'check' }, { k: 'highAmount', label: 'Highest to expect', type: 'money', zero: true, show: (v) => v.variable }, { k: 'confirmed', label: 'Can be counted on', type: 'check' },
]

/** A bill is saved with a category: the chosen one, or the guess from its name. */
export function withCategory(db: DB, bill: any) {
  if (bill.kind !== 'bill' || bill.categoryId) return bill
  const categoryId = billCategory(db, bill.name ?? '')
  if (!categoryId) throw new FieldError('categoryId', 'Choose a category, so this bill is not counted twice.')
  return { ...bill, categoryId }
}

/** What the guess will be, shown before saving. */
export function CategoryGuess({ db, text }: { db: DB; text: any }) {
  if (text.kind !== 'bill' || text.categoryId || !text.name) return null
  const guess = billCategory(db, text.name)
  return <p className="muted">{guess ? `Category: ${db.accounts.get(guess)!.name}, from the name. Change it above if that is wrong.` : 'No guess from this name: choose a category.'}</p>
}

/** A new bill, with a way to enter the next one straight away. */
export function AddBill({ onClose }: { onClose: () => void }) {
  const { db, store, say } = useApp()
  const fresh = () => ({ id: uid(), kind: 'bill', every: 'month', confirmed: true, bills: [] })
  const [bill, setBill] = useState(fresh)
  const [added, setAdded] = useState<string[]>([])
  return (
    <Sheet title="Add a bill" onClose={onClose}>
      {!!added.length && <p className="good" role="status">Added {added.join(', ')}. Add another, or close.</p>}
      <Form key={bill.id} fields={billFields(db)} value={bill} submit="Save bill" preview={(text) => <CategoryGuess db={db} text={text} />} onSave={async (v: any) => {
        await store.apply(saveOps(store.db, 'schedules', bill, withCategory(store.db, v)), 'Add bill')
        say(`${v.name} added`)
        setAdded([...added, v.name])
        setBill(fresh())
      }} />
    </Sheet>
  )
}

export function BillButton() {
  const { canEdit } = useApp()
  const [open, setOpen] = useState(false)
  if (!canEdit) return null
  return <><button onClick={() => setOpen(true)}>Add a bill</button>{open && <AddBill onClose={() => setOpen(false)} />}</>
}
