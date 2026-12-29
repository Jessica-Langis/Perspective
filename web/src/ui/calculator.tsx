import { useMemo, useState } from 'react'
import { engine } from '../engine.ts'
import { list, toWorld, uid, type Rec } from '../data/model.ts'
import { money, addDays, monthName, dateText } from '../data/format.ts'
import { annualGross, buildJob, payDays, perPeriod, type Change } from '../logic/pay.ts'
import { assertUnchanged } from '../logic/entry.ts'
import { useApp } from './app.tsx'
import { Card, Sheet, Table, Inputs, fromText, readAll, toTextAll, typed, type Field } from './kit.tsx'

const FREQUENCIES: [string, string][] = [['biweekly', 'Every two weeks'], ['semimonthly', 'Twice a month'], ['weekly', 'Weekly'], ['monthly', 'Monthly']]
const STEPS = ['Pay', 'Dates and raises', 'Benefits']
const BASIS: Record<string, string> = { salary: 'annual salary', hourly: 'hourly rate', paycheck: 'gross per paycheck' }

const hourly = (v: any) => v.payBasis === 'hourly'
const payFields = (people: [string, string][]): Field[] => [
  ...(people.length ? [{ k: 'personId', label: 'Who', type: 'select' as const, options: people }] : [{ k: 'newName', label: 'Your first name or alias', hint: 'Tells two earners apart' }, { k: 'newBirth', label: 'Birth year', type: 'int' as const, hint: 'Sets age limits for retirement and health accounts' }]),
  { k: 'employer', label: 'Employer (alias is fine)' },
  { k: 'supplemental', label: 'Extra or second job', type: 'check' },
  { k: 'payBasis', label: 'I know my pay as', type: 'select', options: [['salary', 'Annual salary'], ['hourly', 'Hourly rate'], ['paycheck', 'Amount per paycheck']] },
  { k: 'annualSalary', label: 'Annual salary', type: 'money', optional: true, show: (v) => v.payBasis === 'salary' },
  { k: 'hourlyRate', label: 'Hourly rate', type: 'money', optional: true, show: hourly },
  { k: 'hoursPerWeek', label: 'Hours a week', type: 'number', optional: true, show: hourly },
  { k: 'paidWeeks', label: 'Paid weeks a year', type: 'number', optional: true, show: hourly },
  { k: 'grossPerPay', label: 'Gross per paycheck', type: 'money', optional: true, show: (v) => v.payBasis === 'paycheck' },
  { k: 'frequency', label: 'Paid', type: 'select', options: FREQUENCIES },
  { k: 'firstPayDate', label: 'A pay date (the first, if new)', type: 'date' },
  { k: 'secondDay', label: 'Second pay day of the month', type: 'int', optional: true, show: (v) => v.frequency === 'semimonthly', hint: 'Blank means the last day' },
  { k: 'takeHomePerPay', label: 'Take-home per paycheck, if you know it', type: 'money', optional: true, hint: 'Leave blank to estimate it.' },
]
const DATES: Field[] = [{ k: 'hireDate', label: 'Employment started', type: 'date', optional: true }, { k: 'endDate', label: 'Employment ends', type: 'date', optional: true }]
const percent = (k: string, label: string): Field => ({ k, label, type: 'percent', zero: true })
const perPay = (k: string, label: string): Field => ({ k, label, type: 'money', zero: true })
const retiring = (v: any) => v.plan !== 'none'
const more = (v: any) => !!v.more
const BENEFITS: Field[] = [
  { k: 'plan', label: 'Retirement plan', type: 'select', options: [['none', 'None'], ['k401', '401(k)'], ['b403', '403(b)'], ['other', 'Other']] },
  ...[percent('traditionalBp', 'Traditional contribution %'), percent('rothBp', 'Roth contribution %'), percent('m1rate', 'Match: employer adds %'), percent('m1up', '…on the first % of pay')].map((f) => ({ ...f, show: retiring })),
  { k: 'more', label: 'More options', type: 'check' },
  ...[percent('m2rate', 'Second match tier %'), percent('m2up', '…up to % of pay')].map((f) => ({ ...f, show: more })),
  { k: 'relation', label: 'Related to another employer?', type: 'select', options: [['unknown', 'Unknown'], ['unrelated', 'No'], ['related', 'Yes']], show: more },
  { k: 'trueUp', label: 'Does the employer top up the match at year end?', type: 'select', options: [['unknown', 'Unknown'], ['yes', 'Yes'], ['no', 'No']], show: more },
  { k: 'stopsAtLimit', label: 'Payroll stops at the annual limit', type: 'check', show: more }, { k: 'fundsTaxReserve', label: 'Its pay funds the tax reserve', type: 'check', show: more },
  perPay('hsaPerPay', 'HSA per pay'), perPay('healthFsaPerPay', 'Health FSA per pay'), perPay('dependentCarePerPay', 'Dependent care per pay'),
]

const starting = (j: any) => ({ more: !!j.matchTiers?.[1] || (j.relation ?? 'unknown') !== 'unknown', frequency: 'biweekly', plan: 'none', trueUp: 'unknown', relation: 'unknown', fundsTaxReserve: true, supplemental: false, vesting: [], ...j,
  payBasis: j.payBasis ?? (j.grossPerPay ? 'paycheck' : 'salary'), hoursPerWeek: j.hoursPerWeek ?? 40, paidWeeks: j.paidWeeks ?? 52,
  m1rate: j.matchTiers?.[0]?.rateBp, m1up: j.matchTiers?.[0]?.upToBp, m2rate: j.matchTiers?.[1]?.rateBp, m2up: j.matchTiers?.[1]?.upToBp })

type ChangeText = { from: string; amount: string; takeHome: string; kept: Change }
const dollars = (c: number | null | undefined) => (c === null || c === undefined ? '' : String(c / 100))

/** What the pay comes to, before it is saved. */
function Preview({ text }: { text: Record<string, any> }) {
  const { db, today } = useApp()
  const known = { payBasis: text.payBasis, frequency: text.frequency, annualSalary: typed(text.annualSalary, 100), hourlyRate: typed(text.hourlyRate, 100), hoursPerWeek: typed(text.hoursPerWeek), paidWeeks: typed(text.paidWeeks), grossPerPay: typed(text.grossPerPay, 100), takeHomePerPay: typed(text.takeHomePerPay, 100) }
  const annual = annualGross(known)
  const key = JSON.stringify([known, text.employer, text.supplemental, text.traditionalBp, text.rothBp, text.hsaPerPay, text.healthFsaPerPay, text.dependentCarePerPay, text.plan, text.id])
  // The engine that works out saved pay works out this draft, so the two agree.
  const draft = useMemo(() => {
    if (annual === null) return null
    try {
      const id = text.id as string
      const soon = addDays(today, 7)
      const job = { ...buildJob({ ...known, traditionalBp: typed(text.traditionalBp, 100) ?? 0, rothBp: typed(text.rothBp, 100) ?? 0, changes: [], fundsTaxReserve: true }), id, personId: text.personId || 'draft', employer: text.employer || 'This job', supplemental: !!text.supplemental, firstPayDate: soon, plan: text.plan, vesting: [], trueUp: 'unknown', relation: 'unknown',
        hsaPerPay: typed(text.hsaPerPay, 100) ?? 0, healthFsaPerPay: typed(text.healthFsaPerPay, 100) ?? 0, dependentCarePerPay: typed(text.dependentCarePerPay, 100) ?? 0, endDate: null, hireDate: null }
      const people = text.personId ? db.people : new Map(db.people).set('draft', { id: 'draft', name: 'You', birthYear: 1990, hsaCoverage: 'none' })
      const a = engine('analyze', toWorld({ ...db, people, jobs: new Map(db.jobs).set(id, job) }, today, today.slice(0, 7)))
      return { net: a.expectedPay.find((e: any) => e.jobId === id)?.takeHome as number | undefined, household: a.budget.baseline as number | null }
    } catch { return null }
  }, [db, today, key])
  if (annual === null) return <p className="muted">Enter the pay to see it by week, paycheck, month and year.</p>
  const net = draft?.net ?? null
  const periods = annualGross({ payBasis: 'paycheck', grossPerPay: 1, frequency: text.frequency })!
  const rows: [string, number][] = [['Per paycheck', periods], ['A week', 52], ['Average month', 12], ['A year', 1]]
  const year = Number(today.slice(0, 4)) + (today.slice(5) > '11-30' ? 1 : 0)
  const days = payDays(text.frequency, text.firstPayDate, typed(text.secondDay), year)
  const months = new Map<number, string[]>()
  for (let m = 1; m <= 12; m++) {
    const month = `${year}-${String(m).padStart(2, '0')}`
    const n = days.filter((d) => d.startsWith(month)).length
    if (n) months.set(n, [...(months.get(n) ?? []), monthName(month).split(' ')[0]])
  }
  const usual = [...months].sort((a, b) => b[1].length - a[1].length)[0]?.[0]
  return (
    <div aria-live="polite">
      <table className="compare">
        <thead><tr><th>Comes to</th><th className="num">Gross</th><th className="num">Take-home{!known.takeHomePerPay && ' (estimate)'}</th></tr></thead>
        <tbody>{rows.map(([label, n]) => <tr key={label}><td>{label}</td><td className="num">{money(Math.round(annual / n), true)}</td><td className="num">{net === null ? '—' : money(Math.round((net * periods) / n), true)}</td></tr>)}</tbody>
      </table>
      {!!months.size && net !== null && <ul className="lines">
        {[...months].sort((a, b) => a[0] - b[0]).map(([n, names]) => <li key={n}><span>{n === usual && months.size > 1 ? 'Most months' : names.length === 12 ? `Every month of ${year}` : `${names.join(', ')} ${year}`} ({n} deposit{n === 1 ? '' : 's'})</span><b>{money(net * n)}</b></li>)}
        {draft?.household != null && !text.supplemental && <li><span>Household take-home, average month</span><b>{money(draft.household)}</b></li>}
      </ul>}
      {text.supplemental && <p className="muted">An extra job is shown apart and is not counted on for regular bills.</p>}
      {!known.takeHomePerPay && <p className="muted">The estimate leaves out health premiums and other deductions it has not been told about.</p>}
    </div>
  )
}

/** Add or change pay in three short steps; it can be saved from any of them. */
export function PayCalculator({ job, onClose }: { job: Rec | null; onClose: () => void }) {
  const { db, store, say } = useApp()
  const [opened] = useState(() => starting(job ?? { id: uid() }))
  const [people] = useState(() => list(db, 'people').map((p): [string, string] => [p.id, p.name]))
  const [fields] = useState(() => [...payFields(people), ...DATES, ...BENEFITS])
  const [text, setText] = useState<Record<string, any>>(() => ({ ...toTextAll(fields, opened), id: opened.id }))
  const [changes, setChanges] = useState<ChangeText[]>(() => (opened.changes ?? []).map((c: Change) => ({ from: c.from, amount: c.basis === opened.payBasis ? dollars(c.amount) : '', takeHome: dollars(c.takeHomePerPay), kept: c })))
  const [step, setStep] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const isNew = !job
  const act = async (fn: () => Promise<void>) => { setError(''); setBusy(true); try { await fn() } catch (e: any) { setError(e.message) } finally { setBusy(false) } }
  const cell = (k: string, i: number, value: string) => setChanges(changes.map((c, n) => (n === i ? { ...c, [k]: value } : c)))
  const save = () => act(async () => {
    const v = { ...opened, ...readAll(fields, text) }
    const list = changes.map((c) => ({ ...c.kept, from: c.from, amount: fromText({ k: 'amount', label: 'New pay', type: 'money', optional: true }, c.amount) as number | null, takeHomePerPay: fromText({ k: 'takeHome', label: 'New take-home', type: 'money', optional: true }, c.takeHome) as number | null,
      // An untouched change stated another way keeps its worked-out figure.
      basis: c.amount ? v.payBasis : c.kept.basis }))
    if (!v.firstPayDate) throw new Error('Enter a pay date.')
    const { newName, newBirth, more: _more, ...record } = buildJob({ ...v, changes: list })
    const person = people.length ? null : { id: uid(), name: newName, birthYear: newBirth, hsaCoverage: 'none', hsaMonths: null, traditionalIra: 0, rothIra: 0 }
    if (!isNew) assertUnchanged(store.db, 'jobs', opened.id, opened._rev)
    delete record._rev
    await store.apply([...(person ? [{ c: 'people' as const, id: person.id, v: person }] : []), { c: 'jobs', id: record.id, v: { ...record, personId: person?.id ?? record.personId } }], `${isNew ? 'Add' : 'Change'} pay`)
    say(`Pay from ${record.employer} saved`)
    onClose()
  })
  const remove = () => confirm('Delete this job?') && void act(async () => { assertUnchanged(store.db, 'jobs', opened.id, opened._rev); await store.apply([{ c: 'jobs', id: opened.id, v: null }], 'Delete job'); onClose() })
  const shown = step === 0 ? payFields(people) : step === 1 ? DATES : BENEFITS
  return (
    <Sheet title={`${isNew ? 'Add pay' : 'Pay'} · step ${step + 1} of 3`} onClose={onClose}>
      <div className="tabs" role="tablist">{STEPS.map((s, i) => <button key={s} type="button" role="tab" aria-selected={i === step} onClick={() => setStep(i)}>{s}</button>)}</div>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Inputs fields={shown} text={text} setText={setText} />
        {step === 1 && <div className="wide-row">
          <h3>Pay changes</h3>
          <p className="muted">A raise or new rate from a date on. Earlier paychecks keep the earlier pay.</p>
          {changes.map((c, i) => <div className="filters" key={i}>
            <label>From<input type="date" value={c.from} onChange={(e) => cell('from', i, e.target.value)} /></label>
            <label>New {BASIS[text.payBasis]}<input inputMode="decimal" value={c.amount} placeholder={c.amount ? '' : c.kept.grossPerPay ? `${dollars(c.kept.grossPerPay)} a paycheck` : ''} onChange={(e) => cell('amount', i, e.target.value)} /></label>
            <label>Take-home per paycheck, if known<input inputMode="decimal" value={c.takeHome} onChange={(e) => cell('takeHome', i, e.target.value)} /></label>
            <button type="button" className="quiet" onClick={() => setChanges(changes.filter((_, n) => n !== i))}>Remove</button>
          </div>)}
          <button type="button" className="quiet" onClick={() => setChanges([...changes, { from: '', amount: '', takeHome: '', kept: { from: '' } }])}>Add a pay change</button>
        </div>}
        <div className="wide-row"><Preview text={text} /></div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row">
          <button type="submit" disabled={busy}>Save</button>
          {step > 0 && <button type="button" className="quiet" onClick={() => setStep(step - 1)}>Back</button>}
          {step < 2 && <button type="button" className="quiet" onClick={() => setStep(step + 1)}>Next: {STEPS[step + 1].toLowerCase()}</button>}
          {!isNew && <button type="button" className="danger" disabled={busy} onClick={remove}>Delete</button>}
        </div>
      </form>
    </Sheet>
  )
}

export function Jobs() {
  const { db, canEdit } = useApp()
  const [open, setOpen] = useState<Rec | 'new' | null>(null)
  return (
    <Card title="Jobs" aside={canEdit && <button onClick={() => setOpen('new')}>Add pay</button>}>
      <Table rows={list(db, 'jobs')} keyOf={(r) => r.id} onRow={canEdit ? setOpen : undefined} empty="No jobs yet. Add pay to start."
        columns={[
          { head: 'Employer', cell: (r: any) => <>{r.employer}{r.supplemental && <span className="tag">Extra job</span>}{r.endDate && <span className="muted"> ends {dateText(r.endDate)}</span>}</> },
          { head: 'Who', cell: (r: any) => db.people.get(r.personId)?.name },
          { head: 'Gross per pay', num: true, cell: (r: any) => money(r.grossPerPay, true) },
          { head: 'A year', num: true, cell: (r: any) => money(annualGross(r.payBasis ? r : { ...r, payBasis: 'paycheck' })) },
        ]} />
      {open && <PayCalculator job={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </Card>
  )
}
