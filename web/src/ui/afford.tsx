import { useState } from 'react'
import { useApp } from './app.tsx'
import { Form, Sheet, readAll, type Field } from './kit.tsx'
import { money, dateText } from '../data/format.ts'
import { list, uid, toWorld } from '../data/model.ts'
import { templateScenario, type Template, type Answers } from '../logic/templates.ts'
import { engine } from '../engine.ts'

const TITLES: Record<Template, string> = { buy: 'Can we afford…?', monthly: 'New monthly cost', job: 'Lose a job' }

function AffordSheet({ template, onClose }: { template: Template; onClose: () => void }) {
  const { db, today, store, canEdit, say } = useApp()
  const jobs = list(db, 'jobs')
  const is = (pay: string) => (v: any) => v.pay === pay
  const when: Field = { k: 'date', label: 'From', type: 'date' }
  const fields: Field[] = template === 'job'
    ? [{ k: 'jobId', label: 'Job', type: 'select', options: jobs.map((j): [string, string] => [j.id, j.employer]) }, when]
    : template === 'monthly'
      ? [{ k: 'name', label: 'What is it?', optional: true }, { k: 'amount', label: 'Cost each month', type: 'money' }, when]
      : [{ k: 'name', label: 'What is it?', optional: true }, { k: 'amount', label: 'Price', type: 'money' }, { k: 'date', label: 'When', type: 'date' },
        { k: 'pay', label: 'Paid with', type: 'select', options: [['cash', 'Money we have'], ['loan', 'A loan']] },
        { k: 'downPayment', label: 'Down payment', type: 'money', zero: true, show: is('loan') }, { k: 'rateBp', label: 'Loan rate %', type: 'percent', zero: true, show: is('loan') }, { k: 'loanMonths', label: 'Loan months', type: 'int', show: is('loan') }]
  const scenario = (v: any) => templateScenario(template, { name: '', pay: 'cash', amount: 0, downPayment: 0, rateBp: 0, loanMonths: 0, ...v, jobName: db.jobs.get(v.jobId)?.employer ?? '', jobId: v.jobId ?? '' } as Answers)
  const answer = (text: any) => {
    let results: any[]
    try { results = engine('analyze', { ...toWorld(db, today, ''), scenarios: [{ id: 'preview', ...scenario(readAll(fields, text)) }] }).scenarios.results } catch { return <p className="muted">Fill in the boxes to see the effect.</p> }
    const reached = (date: string | null) => (date ? dateText(date) : 'Not reached')
    const [now, then] = results, at = (r: any) => r.horizons.find((h: any) => h.months === 12)
    return (
      <>
        <p>{then.firstShortfall ? <span className="bad">▲ Money runs short on {dateText(then.firstShortfall, today)}.</span> : <span className="good">✓ No shortfall on the current plan.</span>}</p>
        <table className="compare"><thead><tr><th>In 12 months</th><th className="num">As now</th><th className="num">With this</th></tr></thead>
          <tbody>{([['Free each month', 'sparePerMonth'], ['Savings', 'savings'], ['Debt', 'debt'], ['Net worth', 'netWorth']] as const)
            // The engine's free figure leaves out a new loan's payment, which is stated below instead.
            .filter(([, k]) => !(k === 'sparePerMonth' && text.pay === 'loan')).map(([name, k]) => <tr key={k}><th>{name}</th><td className="num">{money(at(now)[k])}</td><td className="num">{money(at(then)[k])}</td></tr>)}</tbody></table>
        {!!now.goalDates.length && <table className="compare"><thead><tr><th>Goal reached</th><th className="num">As now</th><th className="num">With this</th></tr></thead>
          <tbody>{now.goalDates.map(([name, date]: [string, string | null], i: number) => <tr key={name}><th>{name}</th><td className="num">{reached(date)}</td><td className={then.goalDates[i][1] === date ? 'num' : 'num warn'}>{reached(then.goalDates[i][1])}</td></tr>)}</tbody></table>}
        {then.notes.map((n: string) => <p key={n}>{n}</p>)}
        <p className="muted">An estimate from your records and assumptions. Nothing changes unless you save it to compare.</p>
      </>
    )
  }
  return (
    <Sheet title={TITLES[template]} onClose={onClose}>
      {template === 'job' && !jobs.length ? <p className="empty">Add a job first, under Money, Income and bills.</p>
        : <Form fields={fields} value={{ date: today, loanMonths: 60 }} preview={answer} submit="Save to compare"
          onSave={async (v) => {
            if (!canEdit) throw new Error('Your role can view but not save.')
            const id = uid()
            await store.apply([{ c: 'scenarios', id, v: { id, ...scenario(v) } }], 'Save scenario')
            say('Saved under Plan, What if'); onClose()
          }} />}
    </Sheet>
  )
}

export function AffordButton({ template = 'buy', className = 'quiet' }: { template?: Template; className?: string }) {
  const [open, setOpen] = useState(false)
  return <><button className={className} onClick={() => setOpen(true)}>{TITLES[template]}</button>{open && <AffordSheet template={template} onClose={() => setOpen(false)} />}</>
}
