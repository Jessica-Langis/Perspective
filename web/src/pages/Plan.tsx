import { byName } from '../data/model.ts'
import { useMemo, useRef, useState } from 'react'
import { assertUnchanged, provisionalTax } from '../logic/entry.ts'
import { debtsBesides, conditions, hasWealth } from '../logic/home.ts'
import { Waterfall } from '../ui/monthly.tsx'
import { useApp, Records, Setting } from '../ui/app.tsx'
import { goalNeed } from '../logic/goals.ts'
import { Card, Table, Tabs, Stat, Empty, LineChart, Sheet, Form, Bars, Fold, typed, type Field } from '../ui/kit.tsx'
import { money, pct, dateText } from '../data/format.ts'
import { AffordButton } from '../ui/afford.tsx'
import { list, uid, setting } from '../data/model.ts'
import { engine } from '../engine.ts'
import { toWorld } from '../data/model.ts'

const STRATEGY: Record<string, string> = { avalanche: 'Highest rate first', snowball: 'Smallest balance first', cashFlow: 'Free up payments first', hybrid: 'Small balances, then highest rate' }

/** A payoff with every rate known that actually ends; otherwise its interest total is not meaningful. */
const clears = (p: any, outcome: any) => !p.debts.some((d: any) => !d.terms) && (!p.totalDebt || !!outcome.debtFree)

function Goals() {
  const { db, a, today } = useApp()
  const p = a.plan, known = hasWealth(db), besides = known && p.totalDebt ? debtsBesides(p) : null
  return (
    <>
      <div className="stats">
        <Stat label="Free to direct" value={money(p.monthly?.free ?? null)} note={p.gap > 0 ? `${money(p.gap)} short each month` : 'a month, to debt and savings'} tone={p.gap > 0 ? 'bad' : undefined} />
        <Stat label="Total debt" value={known ? money(p.totalDebt) : 'Unknown'} note={known ? undefined : 'no balances entered'} />
        <Stat label={besides ? `Debt-free except ${besides.kept}` : 'Debt-free'} value={!known ? 'Not yet known' : !p.totalDebt ? 'No debt' : besides ? dateText(besides.date) : p.chosen.debtFree ? dateText(p.chosen.debtFree) : 'Not yet known'}
          note={besides && p.chosen.debtFree ? `everything by ${dateText(p.chosen.debtFree)}` : STRATEGY[p.chosen.strategy]} />
        <Stat label="Interest ahead" value={known && clears(p, p.chosen) ? money(p.chosen.interest) : 'Unknown'} note={!known || p.debts.some((d: any) => !d.terms) ? 'Needs the rate and payment of every debt' : !clears(p, p.chosen) ? 'Not paid off within 50 years, so a total means nothing' : p.minimumsNeverClear ? 'Minimum payments alone would never clear it' : p.chosen.interestSaved ? `${money(p.chosen.interestSaved)} less than minimums only` : ''} />
      </div>
      <Waterfall monthly={p.monthly} />
      <Records title="Savings goals and reserves" collection="buckets" rows={list(db, 'buckets')} preview={(text) => {
        const need = goalNeed({ target: typed(text.target, 100) ?? 0, allocated: typed(text.allocated, 100) ?? 0, targetDate: text.targetDate }, today)
        return need === null ? null : <p className="muted">{need ? `About ${money(need)} a month reaches it by that date.` : 'Already reached.'}</p>
      }} fresh={() => ({ ...(db.buckets.size ? { kind: 'sinking' } : { kind: 'emergency', name: 'Emergency fund' }), priority: 1, targetDate: '', accountId: '', plannedCostId: '', allocated: 0 })}
        prepare={(v) => { if (!(v.target > 0)) throw new Error('Enter a target above zero.'); return v }}
        columns={[{ head: 'Goal', cell: (r) => r.name }, { head: 'Saved', num: true, cell: (r) => money(r.allocated) }, { head: 'Target', num: true, cell: (r) => money(r.target) },
          { head: 'Finishes', cell: (r) => { const g = p.chosen.goals.find((x: any) => x.name === r.name); return !g ? '—' : <span className={g.onCourse ? '' : 'bad'}>{g.date ? dateText(g.date) : 'not on this plan'}{!g.onCourse && g.requiredPerMonth ? ` · needs ${money(g.requiredPerMonth)}/mo` : ''}</span> } }]}
        fields={[{ k: 'name', label: 'Name' }, { k: 'kind', label: 'Kind', type: 'select', options: [['emergency', 'Emergency fund'], ['sinking', 'Saving for a cost'], ['project', 'Project'], ['protected', 'Protected']] }, { k: 'target', label: 'Target', type: 'money' }, { k: 'targetDate', label: 'By (optional)', type: 'date', optional: true }, { k: 'allocated', label: 'Saved so far', type: 'money', zero: true },
          { k: 'accountId', label: 'Held in', type: 'select', options: [['', 'Checking and cash'], ...list(db, 'accounts').filter((x) => x.kind === 'asset').map((x): [string, string] => [x.id, x.name])] }, { k: 'priority', label: 'Priority (1 first)', type: 'int', zero: true },
          ...(db.planned.size ? [{ k: 'plannedCostId', label: 'Saving for a planned cost', type: 'select' as const, options: [['', 'No'], ...list(db, 'planned').map((x): [string, string] => [x.id, x.label])] as [string, string][] }] : [])]} />
      {p.backing.filter((b: any) => b.deficit > 0).map((b: any) => <p key={b.account} className="error">{b.account} holds {money(b.balance)} but {money(b.claimed)} is promised from it.</p>)}
    </>
  )
}

function Debts() {
  const { db, a, store, canEdit } = useApp()
  const p = a.plan
  const known = hasWealth(db)
  // The same forecast Home shows, month by month.
  const now = a.scenarios.results[0]
  const [open, setOpen] = useState<any>(null)
  const kind = db.accounts.get(open?.accountId)?.subtype
  const promo = (v: any) => (typed(v.promoAprBp) ?? 0) > 0
  const openedRev = useRef<number | undefined>(undefined)
  const terms: Field[] = [{ k: 'aprBp', label: 'Interest rate %', type: 'percent' }, { k: 'minimum', label: 'Required monthly payment', type: 'money' }, { k: 'escrow', label: 'Of which escrow (tax and insurance)', type: 'money', zero: true, show: () => kind !== 'creditCard' }, { k: 'dueDay', label: 'Due day of month', type: 'int' },
    { k: 'promoAprBp', label: 'Promotional rate %', type: 'percent', zero: true }, { k: 'promoEnds', label: 'Promotion ends', type: 'date', optional: true, show: promo }, { k: 'deferredInterest', label: 'Deferred interest if not cleared', type: 'check', show: promo },
    { k: 'priority', label: 'Custom priority (0 = follow strategy)', type: 'int', zero: true }, { k: 'excluded', label: 'Pay as required, never faster', type: 'check' }, { k: 'payInFull', label: 'Card cleared every statement', type: 'check', show: () => kind !== 'loan' }]
  return (
    <>
      <Card title="Debts">
        <Table rows={p.debts} keyOf={(d: any) => d.accountId} onRow={canEdit ? (d: any) => { openedRev.current = db.debtTerms.get(d.accountId)?._rev; setOpen(d) } : undefined} empty={known ? 'No debts with a balance.' : 'No balances entered yet.'}
          columns={[{ head: 'Debt', cell: (d: any) => d.name }, { head: 'Owed', num: true, cell: (d: any) => money(d.owed), sort: (d: any) => d.owed }, { head: 'Rate', num: true, cell: (d: any) => (d.terms ? pct(d.terms.aprBp) : <span className="warn">Enter terms</span>) },
            { head: 'Payment', num: true, cell: (d: any) => (d.terms ? money(d.terms.minimum) : '—') }, { head: 'Paid off', cell: (d: any) => { const x = p.chosen.payoffs.find((y: any) => y.name === d.name); return x?.excluded ? 'As required' : dateText(x?.date) } }]} />
        {open && <Sheet title={`Terms · ${open.name}`} onClose={() => setOpen(null)}>
          <Form fields={terms} value={{ dueDay: 1, ...open.terms }} onSave={async (v) => { assertUnchanged(store.db, 'debtTerms', open.accountId, openedRev.current); await store.apply([{ c: 'debtTerms', id: open.accountId, v: { ...v, id: open.accountId, accountId: open.accountId } }], 'Save debt terms'); setOpen(null) }} />
        </Sheet>}
      </Card>
      <Card title="Debt and savings ahead">{known ? <LineChart series={[{ name: 'Debt', points: now.monthlyDebt }, { name: 'Savings', points: now.monthlySavings }]} labels={['Today', `${now.monthlyDebt.length - 1} months`]} /> : <Empty>Enter account balances to see this.</Empty>}{p.notes.map((n: string) => <p key={n} className="muted">{n}</p>)}</Card>
      <Fold title="Compare strategies and savings shares">
      <div className="grid">
        <Card title="Strategies compared">
          <Table rows={p.strategies} keyOf={(s: any) => s.strategy} columns={[{ head: 'Strategy', cell: (s: any) => <>{STRATEGY[s.strategy]}{s.strategy === p.chosen.strategy && ' ✓'}</> }, { head: 'Debt-free', cell: (s: any) => dateText(s.debtFree) }, { head: 'Interest', num: true, cell: (s: any) => (clears(p, s) ? money(s.interest) : '—') }]} />
        </Card>
        <Card title="Save or repay: where spare money goes">
          <Table rows={p.shares} keyOf={(s: any) => String(s.savingsShareBp)} columns={[{ head: 'To savings', cell: (s: any) => pct(s.savingsShareBp) }, { head: 'Debt-free', cell: (s: any) => dateText(s.debtFree) }, { head: 'Interest', num: true, cell: (s: any) => (clears(p, s) ? money(s.interest) : '—') }, { head: 'Saved in a year', num: true, cell: (s: any) => money(s.savingsAfterYear) }]} />
          <p className="muted">More to savings keeps cash available but costs interest. Investment returns and tax effects are not included in this comparison.</p>
        </Card>
      </div>
      </Fold>
      <Fold title="Try an extra amount"><Allocate /></Fold>
      <Fold title="Repayment settings"><Setting title="Repayment plan" id="planSettings" defaults={{ strategy: 'avalanche', savingsShareBp: 3000, quickWinLimit: 100000, supplementalDebtBp: 5000, supplementalSavingsBp: 3000, includeSupplemental: true }}
        fields={[{ k: 'strategy', label: 'Strategy', type: 'select', options: Object.entries(STRATEGY) }, { k: 'savingsShareBp', label: 'Share of spare money to savings %', type: 'percent' }, { k: 'quickWinLimit', label: 'Hybrid: clear balances under', type: 'money' }, { k: 'monthlyExtra', label: 'Fixed spare amount (optional)', type: 'money', optional: true },
          { k: 'includeSupplemental', label: 'Count supplemental income', type: 'check' }, { k: 'supplementalDebtBp', label: 'Supplemental to debt %', type: 'percent' }, { k: 'supplementalSavingsBp', label: 'Supplemental to savings %', type: 'percent' }]} /></Fold>
    </>
  )
}

/** What one amount of money would do in each place it could go. */
function Allocate() {
  const { db, a, today } = useApp()
  const [amount, setAmount] = useState('500')
  const cents = Math.round(Number(amount) * 100) || 0
  const [rows, setRows] = useState<any[]>([])
  const compare = () => {
    const world: any = toWorld(db, today, '')
    const current = setting<any>(db, 'planSettings', {})
    const run = (monthlyExtra: number, savingsShareBp: number) => engine('analyze', { ...world, planSettings: { ...current, monthlyExtra, savingsShareBp } }).plan.chosen
    const base = a.plan.extra
    const now = run(base, a.plan.effectiveShareBp)
    const out = [['Keep as now', base, a.plan.effectiveShareBp], ['Add it to debt', base + cents, Math.round((a.plan.effectiveShareBp * base) / (base + cents || 1))], ['Add it to savings', base + cents, Math.round((a.plan.effectiveShareBp * base + 10000 * cents) / (base + cents || 1))]] as const
    setRows(out.map(([name, extra, share]) => { const r = run(Math.max(0, extra), Math.min(10000, Math.max(0, share))); return { name, debtFree: r.debtFree, interest: r.interest, saved: now.interest - r.interest, savings: r.savingsAfterYear } }))
  }
  const debt = a.plan.debts.filter((d: any) => d.terms && !d.terms.excluded).sort((x: any, y: any) => y.terms.aprBp - x.terms.aprBp)[0]
  const retire = list(db, 'jobs').filter((j) => !j.supplemental && j.plan !== 'none')
  return (
    <Card title="What would an extra amount each month do?">
      <div className="filters"><label>Extra per month ($)<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label><button onClick={compare} disabled={!cents}>Compare</button></div>
      {!!rows.length && <Table rows={rows} keyOf={(r) => r.name} columns={[{ head: 'Choice', cell: (r) => r.name }, { head: 'Debt-free', cell: (r) => r.debtFree ?? '—' }, { head: 'Interest ahead', num: true, cell: (r) => (r.debtFree ? money(r.interest) : '—') }, { head: 'Interest avoided', num: true, cell: (r) => (r.debtFree && rows[0].debtFree ? money(r.saved) : '—') }, { head: 'Savings in a year', num: true, cell: (r) => money(r.savings) }]} />}
      <p className="muted">Trade-offs: money sent to debt earns its interest rate{debt ? ` (up to ${pct(debt.terms.aprBp)} on ${debt.name})` : ''} but cannot be spent in an emergency. Retirement contributions{retire.length ? '' : ' (no plan recorded)'} may earn an employer match and lower tax; see Plan, Taxes for the match you may be missing. These estimates assume unchanged rates and spending.</p>
    </Card>
  )
}

function PayTax() {
  const { db, a } = useApp()
  const people: [string, string][] = list(db, 'people').map((p) => [p.id, p.name])
  const jobs: [string, string][] = list(db, 'jobs').map((j) => [j.id, j.employer])
  const t = a.tax, lim = a.limits
  const provisional = provisionalTax(t)
  const amounts = ([['gross', 'Gross pay'], ['net', 'Net pay'], ['federalTax', 'Federal withholding'], ['socialSecurityTax', 'Social Security'], ['medicareTax', 'Medicare (incl. additional)'], ['stateTax', 'State tax'], ['waPaidLeave', 'WA Paid Leave'], ['waCares', 'WA Cares'], ['traditional', 'Traditional 401(k)/403(b)'], ['roth', 'Roth 401(k)'], ['employerMatch', 'Employer match'], ['employerOther', 'Other employer contribution'], ['hsa', 'HSA'], ['employerHsa', 'Employer HSA'], ['healthFsa', 'Health FSA'], ['dependentCare', 'Dependent care FSA'], ['otherPretax', 'Other pre-tax (health, dental)'], ['otherPosttax', 'Other after-tax']] as const).map(([k, label]): Field => ({ k, label, type: 'money', optional: k === 'net', zero: k !== 'gross' && k !== 'federalTax' && k !== 'net' }))
  return (
    <>
      <div className="stats">
        <Stat label={`Federal tax estimate ${lim.year}`} value={money(t.totalTax)} note={t.supported ? `Rules ${t.ruleVersion}, checked ${dateText(t.verifiedOn)}` : 'Year not supported'} />
        {provisional
          ? <Stat label={provisional.estimate < 0 ? 'Refund, provisional' : 'Still to pay, provisional'} value={money(Math.abs(provisional.estimate))} note={provisional.note} tone="warn" />
          : <Stat label={t.balance !== null && t.balance < 0 ? 'Projected refund' : 'Projected still to pay'} value={t.balance === null ? 'Unknown' : money(Math.abs(t.balance))} />}
        <Stat label="Extra per paycheck to avoid a tax penalty" value={t.extraForSafeHarbor === null ? '—' : money(t.extraForSafeHarbor)} />
        <Stat label="Tax reserve" value={a.plan.taxReserve || db.taxItems.size ? money(a.plan.taxReserve) : 'Unknown'} note={a.taxReserve.totalGap > 0 ? `${money(a.taxReserve.totalGap)} short; save ${money(a.taxReserve.requiredPerPaycheck)} a paycheck` : db.taxItems.size ? 'covers what is entered' : 'no tax amounts entered'} tone={a.taxReserve.totalGap > 0 ? 'warn' : undefined} />
      </div>
      {!!t.withheldBecause.length && <Card title="Why some figures are withheld"><ul>{t.withheldBecause.map((r: string) => <li key={r}>{r}</li>)}</ul></Card>}
      <Fold title={`Contribution limits ${lim.year}`}>
      <Card title={`Contribution limits ${lim.year}`}>
        <Table rows={lim.limits} keyOf={(l: any) => `${l.who}|${l.name}|${l.toDate}|${l.limit}|${l.note}`} empty="Add people and jobs to check limits."
          columns={[{ head: 'Contribution', cell: (l: any) => <>{l.who && `${l.who}: `}{l.name}{l.note && <small className="muted"> {l.note}</small>}</> }, { head: 'So far', num: true, cell: (l: any) => money(l.toDate) }, { head: 'Projected', num: true, cell: (l: any) => money(l.projected) }, { head: 'Limit', num: true, cell: (l: any) => (l.limit === null ? 'Unknown' : money(l.limit)) }, { head: 'Status', cell: (l: any) => <span className={l.status === 'over' || l.status === 'exceeded' ? 'bad' : l.status === 'near' ? 'warn' : 'muted'}>{l.status}{l.excess > 0 ? ` by ${money(l.excess)}` : ''}</span> }]} />
        {!!lim.matches.length && <Table rows={lim.matches} keyOf={(m: any) => m.person + m.employer} columns={[{ head: 'Employer match', cell: (m: any) => `${m.person}: ${m.employer}` }, { head: 'Available', num: true, cell: (m: any) => money(m.available) }, { head: 'Expected', num: true, cell: (m: any) => money(m.expected) }, { head: 'Missed', num: true, cell: (m: any) => <span className={m.missed > 0 ? 'bad' : ''}>{money(m.missed)}</span> }, { head: 'Suggested %', cell: (m: any) => (m.suggestedPercentBp ? pct(m.suggestedPercentBp) : '—') }]} />}
      </Card>
      </Fold>
      <Fold title="How the estimate was reached">
      <Card title="How the tax estimate was reached">
        {t.steps.length ? <ul className="lines">{t.steps.map((s: any, i: number) => <li key={i}><span>{s.label}</span><b>{money(s.amount)}</b></li>)}</ul> : <Empty>Enter jobs, paychecks and a filing status.</Empty>}
        {t.notes.map((n: string) => <p key={n} className="muted">{n}</p>)}
        <details><summary>Sources and assumptions</summary><ul>{[...new Set<string>([...t.sources, ...lim.assumptions, ...lim.notCovered])].map((s: string) => <li key={s}>{s}</li>)}</ul></details>
      </Card>
      </Fold>
      <Fold title="People">
      <Records title="People" collection="people" rows={list(db, 'people')} fresh={() => ({ hsaCoverage: 'none', hsaMonths: null, traditionalIra: 0, rothIra: 0 })}
        columns={[{ head: 'Name', cell: (r) => r.name }, { head: 'Born', cell: (r) => r.birthYear }]}
        fields={[{ k: 'name', label: 'First name or alias' }, { k: 'birthYear', label: 'Birth year', type: 'int' }, { k: 'hsaCoverage', label: 'HSA coverage', type: 'select', options: [['none', 'None'], ['selfOnly', 'Self only'], ['family', 'Family']] }, { k: 'hsaMonths', label: 'Months eligible this year', type: 'int', optional: true }, { k: 'traditionalIra', label: 'Traditional IRA this year', type: 'money', zero: true }, { k: 'rothIra', label: 'Roth IRA this year', type: 'money', zero: true }]} />
      </Fold>
      <Fold title="Paychecks">
      <Card title="Expected paychecks, from your jobs">
        <Table rows={a.expectedPay} keyOf={(e: any) => e.jobId + e.date} page={8} empty="Add a job with its pay and first pay date."
          columns={[{ head: 'Date', cell: (e: any) => dateText(e.date) }, { head: 'Job', cell: (e: any) => e.employer }, { head: 'Gross', num: true, cell: (e: any) => money(e.gross, true) }, { head: 'Take-home', num: true, cell: (e: any) => <>{money(e.takeHome, true)}{e.source === 'estimate' && <span className="muted"> (estimate)</span>}</> }]} />
        <p className="muted">Estimates take off federal tax, Social Security, Medicare, Washington premiums and the deductions on the job. Health premiums and other deductions are not known: type your take-home on the job to replace the estimate. Nothing needs entering here.</p>
      </Card>
      <Records title="Paychecks" collection="paychecks" rows={[...list(db, 'paychecks')].sort((x, y) => String(y.payDate).localeCompare(x.payDate))} fresh={() => ({ kind: 'regular' })} prepare={(v) => ({ ...v, net: v.net ?? null })}
        empty="Deposits alone do not show gross pay or withholding. Add a paystub under Documents or enter one here."
        columns={[{ head: 'Date', cell: (r) => dateText(r.payDate), sort: (r) => r.payDate }, { head: 'Job', cell: (r) => db.jobs.get(r.jobId)?.employer }, { head: 'Kind', cell: (r) => r.kind }, { head: 'Gross', num: true, cell: (r) => money(r.gross, true) }, { head: 'Net', num: true, cell: (r) => money(r.net, true) }]}
        fields={[{ k: 'jobId', label: 'Job', type: 'select', options: jobs }, { k: 'payDate', label: 'Pay date', type: 'date' }, { k: 'kind', label: 'Kind', type: 'select', options: [['regular', 'Regular'], ['bonus', 'Bonus'], ['summary', 'Year-to-date totals']] }, ...amounts]} />
      </Fold>
      <Fold title="Filing, tax profile and amounts due" open={(db.settings.get('preferences')?.value?.filing ?? 'unset') === 'unset'}>
      <div className="grid">
        <Setting title="Filing and reserve" id="preferences" defaults={{ filing: 'unset', warnPercent: 90, taxReserve: 0, plannedPerPaycheck: 0 }}
          fields={[{ k: 'filing', label: 'Filing status', type: 'select', options: [['unset', 'Not set'], ['joint', 'Married, joint'], ['single', 'Single'], ['separate', 'Married, separate'], ['head', 'Head of household']] }, { k: 'taxReserve', label: 'Money in the tax reserve now', type: 'money', zero: true }, { k: 'plannedPerPaycheck', label: 'Planned saving per paycheck', type: 'money', zero: true }, { k: 'warnPercent', label: 'Warn at % of a limit', type: 'int' }]} />
        <Setting title="Tax profile" id="taxProfile" defaults={{ state: 'WA' }}
          fields={[{ k: 'children', label: 'Children under 17', type: 'int', zero: true }, { k: 'otherDependents', label: 'Other dependents', type: 'int', zero: true }, { k: 'itemized', label: 'Itemized deductions', type: 'money', zero: true }, { k: 'interestDividends', label: 'Interest and ordinary dividends', type: 'money', zero: true }, { k: 'qualifiedGains', label: 'Qualified dividends and long-term gains', type: 'money', zero: true }, { k: 'otherIncome', label: 'Other income', type: 'money', zero: true }, { k: 'priorYearTax', label: 'Last year total tax', type: 'money', optional: true }, { k: 'priorYearAgi', label: 'Last year AGI', type: 'money', optional: true }, { k: 'estimatedPaid', label: 'Estimated payments made', type: 'money', zero: true }, { k: 'state', label: 'State (two letters)' }, { k: 'waCapitalGains', label: 'WA-taxable long-term gains', type: 'money', zero: true }]} />
        <Records title="Tax amounts due" collection="taxItems" rows={list(db, 'taxItems')} fresh={() => ({ paid: 0 })} columns={[{ head: 'What', cell: (r) => r.label }, { head: 'Due', cell: (r) => dateText(r.dueDate) }, { head: 'Owed', num: true, cell: (r) => money(r.amount - r.paid) }]}
          fields={[{ k: 'label', label: 'What' }, { k: 'dueDate', label: 'Due', type: 'date' }, { k: 'amount', label: 'Amount', type: 'money' }, { k: 'paid', label: 'Paid', type: 'money', zero: true }]} />
      </div>
      </Fold>
    </>
  )
}

function Scenarios() {
  const { db, a, today, store, canEdit, run } = useApp()
  const [months, setMonths] = useState(24)
  const [editing, setEditing] = useState<{ scenario: any; index: number } | null>(null)
  const [naming, setNaming] = useState(false)
  const unchanged = () => assertUnchanged(store.db, 'scenarios', editing!.scenario.id, editing!.scenario._rev)
  const jobs: [string, string][] = list(db, 'jobs').map((j) => [j.id, j.employer])
  const kinds: [string, string][] = [['endJob', 'A job ends'], ['payChange', 'Pay or hours change'], ['recurring', 'Monthly cost or saving'], ['oneTime', 'One-off cost'], ['financed', 'Purchase with a loan'], ['retirement', 'Retirement contribution change'], ['tax', 'Yearly tax change'], ['spendingTarget', 'Spending target'], ['allocation', 'Savings share or strategy'], ['invest', 'Monthly investing'], ['returns', 'Investment returns']]
  const is = (...k: string[]) => (v: any) => k.includes(v.kind)
  const fields: Field[] = [
    { k: 'kind', label: 'Change', type: 'select', options: kinds }, { k: 'label', label: 'Name', optional: true }, { k: 'date', label: 'From', type: 'date', show: (v) => v.kind !== 'allocation' }, { k: 'end', label: 'Until (optional)', type: 'date', optional: true, show: is('recurring') },
    { k: 'jobId', label: 'Job', type: 'select', options: jobs, show: is('endJob', 'payChange', 'retirement') }, { k: 'amount', label: 'Amount (price, monthly cost, or new gross per pay)', type: 'money', show: (v) => !['endJob', 'retirement', 'allocation', 'returns'].includes(v.kind) },
    { k: 'categoryId', label: 'Category', type: 'select', options: byName(a.scenarios.categories).map((c: any) => [c.id, c.name]), show: is('spendingTarget') }, { k: 'downPayment', label: 'Down payment', type: 'money', zero: true, show: is('financed') }, { k: 'rateBp', label: 'Rate % (loan, yearly rise or return)', type: 'percent', zero: true, show: is('financed', 'recurring', 'returns') }, { k: 'loanMonths', label: 'Loan months', type: 'int', show: is('financed') },
    { k: 'traditionalBp', label: 'Traditional %', type: 'percent', zero: true, show: is('retirement') }, { k: 'rothBp', label: 'Roth %', type: 'percent', zero: true, show: is('retirement') }, { k: 'savingsShareBp', label: 'Savings share %', type: 'percent', optional: true, show: is('allocation') },
    { k: 'strategy', label: 'Strategy', type: 'select', options: [['', 'Keep'], ...Object.entries(STRATEGY)], show: is('allocation') }, { k: 'asset', label: 'Asset class', type: 'select', options: [['', 'None'], ['property', 'Property'], ['vehicle', 'Vehicle'], ['other', 'Other'], ['brokerage', 'Brokerage'], ['retirement', 'Retirement']], show: is('returns', 'financed') },
    { k: 'replaces', label: 'Replaces an existing cost', type: 'select', options: [['', 'Nothing'], ...a.scenarios.replaceable.map((r: any): [string, string] => [r.id, r.name])], show: is('recurring', 'oneTime') },
  ]
  const results = a.scenarios.results
  // A projection from nothing is a row of zeros, which reads as an answer.
  const forecastable = hasWealth(db) && a.budget.baseline !== null
  const at = (r: any) => r.horizons.find((h: any) => h.months === months) ?? r.horizons.at(-1)
  const save = (s: any) => store.apply([{ c: 'scenarios', id: s.id, v: s }], 'Save scenario')
  const metrics: [string, (r: any) => any][] = [['Free to direct each month', (r) => money(at(r).sparePerMonth)], ['Savings', (r) => money(at(r).savings)], ['Debt', (r) => money(at(r).debt)], ['Interest paid', (r) => money(at(r).interest)], ['Unfunded shortfall', (r) => <span className={at(r).shortfall ? 'bad' : ''}>{money(at(r).shortfall)}</span>], ['Retirement savings', (r) => money(at(r).retirement)], ['Net worth', (r) => money(at(r).netWorth)], ['Against current path', (r) => money(at(r).againstCurrent)], ['Debt-free', (r) => dateText(r.debtFree)], ['First shortfall', (r) => (r.firstShortfall ? dateText(r.firstShortfall) : 'None')], ['Works without extra jobs', (r) => (at(r).independent ? '✓ Yes' : '✗ No')]]
  return (
    <>
      {!forecastable && <Card title="Compare paths"><Empty>Add pay and account balances to compare paths.</Empty></Card>}
      {forecastable && <Card title="Compare paths" aside={<label>After<select value={months} onChange={(e) => setMonths(Number(e.target.value))}>{[3, 6, 12, 24, 36, 60].map((m) => <option key={m} value={m}>{m} months</option>)}</select></label>}>
        <div className="scroll"><table className="compare"><thead><tr><th>Measure</th>{results.map((r: any) => <th key={r.name} className="num">{r.name}</th>)}</tr></thead>
          <tbody>{metrics.map(([name, get]) => <tr key={name}><th>{name}</th>{results.map((r: any) => <td key={r.name} className="num">{get(r)}</td>)}</tr>)}</tbody></table></div>
        {results.flatMap((r: any) => r.notes.map((n: string) => <p key={r.name + n} className="muted">{r.name}: {n}</p>))}
      </Card>}
      <Card title="Your scenarios" aside={canEdit && <button className="quiet" onClick={() => setNaming(true)}>Start blank</button>}>
        <div className="row templates"><AffordButton className="" /><AffordButton template="job" /><AffordButton template="monthly" /></div>
        {naming && <Sheet title="New scenario" onClose={() => setNaming(false)}>
          <Form fields={[{ k: 'name', label: 'Name' }]} value={{}} submit="Create" onSave={async (v) => { await save({ id: uid(), name: v.name.slice(0, 60), changes: [], baseVersion: 0 }); setNaming(false) }} />
        </Sheet>}
        {list(db, 'scenarios').map((s) => (
          <div key={s.id} className="scenario">
            <div className="row between"><h3>{s.name}</h3>{canEdit && <span className="row"><button className="quiet" onClick={() => setEditing({ scenario: s, index: s.changes.length })}>Add change</button><button className="quiet" onClick={() => run(() => save({ ...s, id: uid(), name: `${s.name} (copy)` }), 'Duplicated')}>Duplicate</button><button className="quiet" onClick={() => confirm(`Delete "${s.name}"? Records are not affected.`) && run(() => store.apply([{ c: 'scenarios', id: s.id, v: null }], 'Delete scenario'))}>Delete</button></span>}</div>
            <div className="chips">{s.changes.map((c: any, i: number) => <button key={i} className="chip" disabled={!canEdit} onClick={() => setEditing({ scenario: s, index: i })}>{c.label || kinds.find((k) => k[0] === c.kind)?.[1]} · {dateText(c.date)}</button>)}{!s.changes.length && <Empty>No changes yet.</Empty>}</div>
          </div>))}
        {!list(db, 'scenarios').length && <Empty>Pick a question above. Scenarios never change your records.</Empty>}
      </Card>
      {editing && <Sheet title={editing.scenario.name} onClose={() => setEditing(null)}>
        <Form fields={fields} value={editing.scenario.changes[editing.index] ?? { date: today, loanMonths: 60 }}
          onSave={async (c) => { unchanged(); const changes = [...editing.scenario.changes]; changes[editing.index] = { ...c, savingsShareBp: c.savingsShareBp ?? null }; await save({ ...editing.scenario, changes }); setEditing(null) }}
          onDelete={editing.index < editing.scenario.changes.length ? async () => { unchanged(); await save({ ...editing.scenario, changes: editing.scenario.changes.filter((_: any, i: number) => i !== editing.index) }); setEditing(null) } : undefined} />
      </Sheet>}
    </>
  )
}

function Independence() {
  const { db, a, today } = useApp()
  const jobs = list(db, 'jobs').filter((j) => j.supplemental)
  const [off, setOff] = useState<string[]>(jobs.map((j) => j.id))
  const [extra, setExtra] = useState('0')
  const p = a.plan, baseline = a.budget.baseline
  const required = p.feasibility.spending + p.feasibility.minimums + p.taxFundingAlone
  const world: any = toWorld(db, today, '')
  const cost = Math.round(Number(extra) * 100) || 0
  const changes = [...off.map((jobId) => ({ kind: 'endJob', label: 'Ends', jobId, date: today, end: '', amount: 0 })), ...(cost > 0 ? [{ kind: 'recurring', label: 'Higher expenses', date: today, end: '', amount: cost }] : [])]
  // Recalculated only when the records or the choices change, not on every keystroke elsewhere.
  const test = useMemo(() => engine('analyze', { ...world, scenarios: [{ id: 'x', name: 'Without', changes, baseVersion: 0 }] }).scenarios.results, [db, today, off.join(), cost])
  const [now, without] = test
  const h = (r: any, m: number) => r.horizons.find((x: any) => x.months === m)
  const checks = conditions(db, a, money)
  return (
    <>
      <div className="stats">
        <Stat label="Baseline take-home" value={money(baseline)} note="a month" />
        <Stat label="Needed without extra jobs" value={p.spendingKnown ? money(required) : 'Unknown'} note="spending, payments and tax" />
        <Stat label="Coverage" value={baseline !== null && p.spendingKnown && required ? pct(Math.round((baseline * 10000) / required)) : 'Unknown'} tone={baseline !== null && baseline >= required ? 'good' : 'warn'} />
        <Stat label="Extra jobs add" value={p.supplemental ? money(p.supplemental.monthly) : '—'} note="a month after tax" />
      </div>
      <Card title="What has to be true before extra work is optional">
        <ul className="checks">{checks.map(([name, ok, note]) => <li key={name}><span className={ok === null ? 'muted' : ok ? 'good' : 'warn'}>{ok === null ? '? Unknown' : ok ? '✓ Met' : '✗ Not yet'}</span><b>{name}</b><span className="muted">{note}</span></li>)}</ul>
      </Card>
      <Card title="Test stepping back">
        <div className="filters">{jobs.map((j) => <label key={j.id} className="check"><input type="checkbox" checked={off.includes(j.id)} onChange={() => setOff(off.includes(j.id) ? off.filter((x) => x !== j.id) : [...off, j.id])} />End {j.employer}</label>)}<label>Higher expenses ($ a month)<input inputMode="decimal" value={extra} onChange={(e) => setExtra(e.target.value)} /></label></div>
        {!jobs.length && <Empty>Mark a job as supplemental under Money, Income and bills.</Empty>}
        {!(hasWealth(db) && a.budget.baseline !== null) ? <Empty>Add pay and account balances to test this.</Empty> : <div className="scroll"><table className="compare"><thead><tr><th>In 12 months</th><th className="num">As now</th><th className="num">Stepping back</th></tr></thead><tbody>
          {([['Free to direct each month', 'sparePerMonth'], ['Savings', 'savings'], ['Debt', 'debt'], ['Unfunded shortfall', 'shortfall'], ['Retirement contributions', 'contributed'], ['Net worth', 'netWorth']] as const).map(([name, k]) => <tr key={k}><th>{name}</th><td className="num">{money(h(now, 12)[k])}</td><td className="num">{money(h(without, 12)[k])}</td></tr>)}
          <tr><th>Debt-free</th><td className="num">{dateText(now.debtFree)}</td><td className="num">{dateText(without.debtFree)}</td></tr></tbody></table></div>}
        <p className="muted">For reduced hours or lower pay, add a “Pay or hours change” scenario.</p>
      </Card>
      {!!a.guidance.path.length && <Card title="The requirement over time"><LineChart series={[{ name: 'Needed', points: a.guidance.path.map((s: any) => s.needed) }, { name: 'Baseline pay', points: a.guidance.path.map((s: any) => s.pay) }]} labels={[a.guidance.path[0].month, a.guidance.path.at(-1).month]} /><p className="muted">Required payments end and dated goals pass; spending and tax held as now.</p></Card>}
    </>
  )
}

function Projects() {
  const { db } = useApp()
  const rows: any[] = list(db, "projects").map((p: any) => {
    const txns = list(db, 'txns').filter((t) => t.projectId === p.id && !t.voided)
    const spent = txns.reduce((n, t) => n + t.postings.filter((x: any) => db.accounts.get(x.accountId)?.kind === 'expense').reduce((m: number, x: any) => m + x.amount, 0), 0)
    return { ...p, spent, txns }
  })
  return (
    <>
      <Records title="Projects" collection="projects" rows={rows} fresh={() => ({})} prepare={({ spent, txns, ...v }) => v}
        empty="Track a remodel or big purchase. Assign transactions to it in Money."
        columns={[{ head: 'Project', cell: (r) => r.name }, { head: 'Budget', num: true, cell: (r) => money(r.budget) }, { head: 'Spent', num: true, cell: (r) => money(r.spent) }, { head: 'Still planned', num: true, cell: (r) => money(r.planned) }, { head: 'Forecast total', num: true, cell: (r) => <span className={r.spent + r.planned > r.budget ? 'bad' : ''}>{money(r.spent + r.planned)}</span> }]}
        fields={[{ k: 'name', label: 'Name' }, { k: 'budget', label: 'Budget', type: 'money' }, { k: 'planned', label: 'Planned spending not yet paid', type: 'money', zero: true }]} />
      {rows.filter((r) => r.txns.length).map((r) => <Card key={r.id} title={`${r.name}: where it went`}><Bars items={Object.entries(r.txns.reduce((m: Record<string, number>, t: any) => { m[t.description] = (m[t.description] ?? 0) + Math.abs(t.postings[0].amount); return m }, {})).map(([key, value]) => ({ key, value: value as number }))} /></Card>)}
    </>
  )
}

function GoalsAndDebt() {
  return <><Goals /><Debts /><Fold title="Projects"><Projects /></Fold></>
}

// Links written before the tabs were regrouped.
const OLD_TABS: Record<string, string> = { Independence: 'Outlook', Savings: 'Goals and debt', Debt: 'Goals and debt', Projects: 'Goals and debt', 'Pay and taxes': 'Taxes', Scenarios: 'What if' }

export default function Plan({ params }: { params: URLSearchParams }) {
  const asked = params.get('tab') ?? 'Outlook'
  const [tab, setTab] = useState(OLD_TABS[asked] ?? asked)
  const tabs = { Outlook: Independence, 'Goals and debt': GoalsAndDebt, Taxes: PayTax, 'What if': Scenarios }
  const View = tabs[tab as keyof typeof tabs] ?? Independence
  return <><Tabs tabs={Object.keys(tabs)} value={tab} onChange={setTab} /><View /></>
}
