import { useEffect, useState } from 'react'
import { useApp, Records, Setting } from '../ui/app.tsx'
import { Card, Table, Tabs, Stat, Empty, LineChart, Form, Bars, Fold, type Field } from '../ui/kit.tsx'
import { money, pct, dateText } from '../data/format.ts'
import { list, toWorld } from '../data/model.ts'
import { hasWealth } from '../logic/home.ts'

function NetWorth() {
  const { db, a } = useApp()
  const w = a.wealth
  const known = hasWealth(db)
  const total = (c: number) => (known ? money(c) : 'Unknown')
  const targets: [string, string][] = [...list(db, 'assets').map((x): [string, string] => [x.id, x.name]), ...list(db, 'accounts').filter((x) => ['retirement', 'investment'].includes(x.subtype)).map((x): [string, string] => [x.id, x.name])]
  return (
    <>
      <div className="stats"><Stat label="Net worth" value={total(w.totals.net)} /><Stat label="Liquid" value={total(w.totals.liquid)} /><Stat label="Retirement" value={total(w.totals.retirement)} /><Stat label="Property and other" value={total(w.totals.property)} /><Stat label="Debts" value={total(w.totals.debts)} /></div>
      <Card title="Over time"><LineChart series={[{ name: 'Net worth', points: w.history.map((h: any) => h.net) }, { name: 'Debts', points: w.history.map((h: any) => h.debts) }]} labels={[w.history[0]?.date, w.history.at(-1)?.date]} /></Card>
      <Card title="What you own and owe">
        <Table rows={w.lines} keyOf={(l: any) => l.id} columns={[{ head: 'Name', cell: (l: any) => l.name, sort: (l: any) => l.name }, { head: 'Group', cell: (l: any) => l.group }, { head: 'As of', cell: (l: any) => <>{dateText(l.asOf)}{l.stale && <span className="warn"> ● old value</span>}</> }, { head: 'Value', num: true, cell: (l: any) => money(l.value), sort: (l: any) => l.value }]} />
        {w.notes.map((n: string) => <p key={n} className="muted">{n}</p>)}
      </Card>
      <Card title="Invested assets at your assumed rates">
        {!known ? <Empty>Enter balances or values to project them.</Empty> : <Table rows={a.wealthProjection} keyOf={(p: any) => String(p.years)} columns={[{ head: 'In', cell: (p: any) => `${p.years} year${p.years > 1 ? 's' : ''}` }, { head: 'Brokerage', num: true, cell: (p: any) => money(p.brokerage) }, { head: 'Retirement', num: true, cell: (p: any) => money(p.retirement) }, { head: 'Property', num: true, cell: (p: any) => money(p.property) }, { head: 'Money added', num: true, cell: (p: any) => money(p.added) }]} />}
      </Card>
      {!!w.allocation.length && <Card title="Allocation"><Bars items={w.allocation.map((s: any) => ({ key: s.name, value: s.value }))} /></Card>}
      <Fold title="Update values, assets and growth assumptions">
      <div className="grid">
        <Records title="Property and other assets" collection="assets" rows={list(db, 'assets')} fresh={() => ({ class: 'property', liabilityId: '', accountId: '' })}
          columns={[{ head: 'Asset', cell: (r) => r.name }, { head: 'Class', cell: (r) => r.class }]}
          fields={[{ k: 'name', label: 'Name', hint: 'A nickname, not an address' }, { k: 'class', label: 'Class', type: 'select', options: [['property', 'Property'], ['vehicle', 'Vehicle'], ['other', 'Other']] }, { k: 'liabilityId', label: 'Loan against it', type: 'select', options: [['', 'None'], ...list(db, 'accounts').filter((x) => x.kind === 'liability').map((x): [string, string] => [x.id, x.name])] }]} />
        <Records title="Valuations and statement balances" collection="valuations" rows={[...list(db, 'valuations')].sort((x, y) => String(y.date).localeCompare(x.date))} fresh={() => ({ holdings: [] })} prepare={(v) => ({ ...v, id: `${v.targetId}|${v.date}`, holdings: v.holdings ?? [] })}
          columns={[{ head: 'Date', cell: (r) => dateText(r.date) }, { head: 'Of', cell: (r) => db.assets.get(r.targetId)?.name ?? db.accounts.get(r.targetId)?.name }, { head: 'Value', num: true, cell: (r) => money(r.value) }]}
          fields={[{ k: 'targetId', label: 'Asset or account', type: 'select', options: targets }, { k: 'date', label: 'Date', type: 'date' }, { k: 'value', label: 'Value', type: 'money' }]} />
        <Records title="Investment money in and out" collection="flows" rows={list(db, 'flows')} fresh={() => ({ kind: 'contribution' })}
          columns={[{ head: 'Date', cell: (r) => dateText(r.date) }, { head: 'Kind', cell: (r) => r.kind }, { head: 'Amount', num: true, cell: (r) => money(r.amount) }]}
          fields={[{ k: 'accountId', label: 'Account', type: 'select', options: targets.filter(([id]) => db.accounts.has(id)) }, { k: 'date', label: 'Date', type: 'date' }, { k: 'kind', label: 'Kind', type: 'select', options: [['contribution', 'Contribution'], ['employer', 'Employer'], ['withdrawal', 'Withdrawal'], ['income', 'Dividends or interest'], ['fee', 'Fee']] }, { k: 'amount', label: 'Amount', type: 'money' }]} />
        <Setting title="Growth assumptions (yours, not forecasts)" id="assumptions" fields={[{ k: 'brokerageBp', label: 'Brokerage % a year', type: 'percent', zero: true }, { k: 'retirementBp', label: 'Retirement % a year', type: 'percent', zero: true }, { k: 'propertyBp', label: 'Property % a year', type: 'percent', zero: true }, { k: 'vehicleLossBp', label: 'Vehicle loss % a year', type: 'percent', zero: true }, { k: 'otherBp', label: 'Other % a year', type: 'percent', zero: true }, { k: 'monthlyInvest', label: 'Monthly investing', type: 'money', zero: true }]} />
      </div>
      </Fold>
    </>
  )
}

function Retirement() {
  const { db, a, today, store, canEdit, say } = useApp()
  const plan: any = db.settings.get('retirement')?.value ?? { people: [], accounts: [] }
  const people = list(db, 'people').slice(0, 2)
  const [result, setResult] = useState<{ data?: any; error?: string } | null>(null)
  const wanted = !!plan.people?.length
  useEffect(() => {
    if (!wanted) return setResult(null)
    const worker = new Worker(new URL('../retirement.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e) => setResult(e.data)
    worker.onerror = () => setResult({ error: 'The retirement projection could not run.' })
    worker.postMessage({ wasm: new URL('engine.wasm', document.baseURI).href, world: toWorld(db, today, '') })
    return () => worker.terminate()
  }, [db, today, wanted])
  const r: any = result?.data
  const [run, setRun] = useState('Expected')
  const current = { spending: plan.spending, inflationBp: 250, returnBeforeBp: 600, returnAfterBp: 500, volatilityBp: 1200, taxableSavings: 0, conversionFrom: plan.conversion?.fromYear, conversionTo: plan.conversion?.toYear, conversionAnnual: plan.conversion?.annual, ssCutBp: 0, ssCutYear: 0, ...plan }
  for (const [i, p] of people.entries()) {
    const s = plan.people?.find((x: any) => x.personId === p.id) ?? { birthMonth: 6, retireAge: 65, longevityAge: 92, claimMonths: 804, survivorClaimAge: 67 }
    Object.assign(current, { [`birth${i}`]: s.birthMonth, [`retire${i}`]: s.retireAge, [`long${i}`]: s.longevityAge, [`claim${i}`]: s.claimMonths / 12, [`ss${i}`]: s.statementFullAge })
  }
  const fields: Field[] = [
    ...people.flatMap((p, i): Field[] => [{ k: `birth${i}`, label: `${p.name}: birth month (1–12)`, type: 'int' }, { k: `retire${i}`, label: `${p.name}: retires at age`, type: 'int' }, { k: `long${i}`, label: `${p.name}: plan to age`, type: 'int' }, { k: `claim${i}`, label: `${p.name}: claim Social Security at`, type: 'int' }, { k: `ss${i}`, label: `${p.name}: monthly benefit at full age (from statement)`, type: 'money', zero: true }]),
    { k: 'spending', label: 'Yearly spending in retirement', type: 'money' }, { k: 'inflationBp', label: 'Inflation %', type: 'percent' }, { k: 'returnBeforeBp', label: 'Return while working %', type: 'percent' }, { k: 'returnAfterBp', label: 'Return in retirement %', type: 'percent' }, { k: 'volatilityBp', label: 'Yearly spread of returns %', type: 'percent' }, { k: 'taxableSavings', label: 'Yearly taxable saving', type: 'money', zero: true },
    { k: 'conversionFrom', label: 'Roth conversions from year', type: 'int', optional: true }, { k: 'conversionTo', label: '…through year', type: 'int', optional: true }, { k: 'conversionAnnual', label: 'Converted each year', type: 'money', zero: true }, { k: 'ssCutBp', label: 'Assumed Social Security cut %', type: 'percent', zero: true }, { k: 'ssCutYear', label: '…from year', type: 'int', zero: true },
  ]
  const save = async (v: any) => {
    const next = { ...plan, spending: v.spending, inflationBp: v.inflationBp, returnBeforeBp: v.returnBeforeBp, returnAfterBp: v.returnAfterBp, volatilityBp: v.volatilityBp, taxableSavings: v.taxableSavings, ssCutBp: v.ssCutBp, ssCutYear: v.ssCutYear,
      conversion: { fromYear: v.conversionFrom ?? 0, toYear: v.conversionTo ?? 0, annual: v.conversionAnnual },
      people: people.map((p, i) => ({ ...plan.people?.find((x: any) => x.personId === p.id), personId: p.id, birthMonth: v[`birth${i}`], retireAge: v[`retire${i}`], longevityAge: v[`long${i}`], claimMonths: v[`claim${i}`] * 12, survivorClaimAge: 67, statementFullAge: v[`ss${i}`], coverageWhileWorking: 'qualifying' })),
      accounts: list(db, 'accounts').filter((x) => ['retirement', 'investment'].includes(x.subtype)).map((x) => plan.accounts?.find((y: any) => y.accountId === x.id) ?? { accountId: x.id, name: x.name, owner: people[0].id, tax: x.subtype === 'retirement' ? 'traditional' : 'taxable', employerPlan: x.subtype === 'retirement', balance: 0, basis: 0 }) }
    await store.apply([{ c: 'settings', id: 'retirement', v: { id: 'retirement', value: next } }], 'Retirement settings'); say('Retirement settings saved')
  }
  const runs = r ? [r.expected, r.conservative, r.optimistic, ...r.stress] : []
  const shown = runs.find((x: any) => x.label === run) ?? runs[0]
  return (
    <>
      {result?.error && <p className="error">{result.error}</p>}
      {r ? <>
        <div className="stats">
          <Stat label="Simulations where money lasted" value={pct(r.monteCarlo.successBp)} note={`${r.monteCarlo.runs} runs; an estimate, not a promise`} />
          <Stat label="Median left at the end" value={money(r.monteCarlo.endingMedian)} note={`${money(r.monteCarlo.endingLow)} to ${money(r.monteCarlo.endingHigh)}`} />
          <Stat label={r.gapYear ? `Steady income in ${r.gapYear}, first year fully retired` : "Steady income in retirement"} value={money(r.gapIncome)} note={`Social Security and pensions, against ${money(r.gapSpending)} spending; savings cover the rest`} />
          <Stat label="Saved so far" value={money(r.traditional + r.roth + r.taxable)} />
        </div>
        <Card title="Savings through retirement (today's dollars)"><LineChart series={[{ name: 'Weak markets', points: r.monteCarlo.bands.map((b: any) => b.low) }, { name: 'Middle', points: r.monteCarlo.bands.map((b: any) => b.median) }, { name: 'Strong', points: r.monteCarlo.bands.map((b: any) => b.high) }]} labels={[String(r.monteCarlo.bands[0]?.year), String(r.monteCarlo.bands.at(-1)?.year)]} /></Card>
        <Fold title="Social Security estimates">
        <Card title="Social Security estimates"><Table rows={r.benefits} keyOf={(b: any) => b.personId} columns={[{ head: 'Who', cell: (b: any) => b.name }, { head: 'Own, monthly', num: true, cell: (b: any) => money(b.monthly) }, { head: 'Spousal add', num: true, cell: (b: any) => money(b.spousalMonthly) }, { head: 'If widowed', num: true, cell: (b: any) => money(b.survivorMonthly) }, { head: 'Basis', cell: (b: any) => (b.fromStatement ? 'Your statement' : 'Entered earnings') }]} /></Card>
        </Fold>
        <Fold title="Choices compared">
        <Card title="Choices compared"><Table rows={r.comparisons} keyOf={(c: any) => c.group + c.label} columns={[{ head: 'Question', cell: (c: any) => c.group }, { head: 'Choice', cell: (c: any) => <>{c.label}{c.current && ' ✓'}</> }, { head: 'Lasts', cell: (c: any) => (c.depletedYear ? `runs short ${c.depletedYear}` : 'whole plan') }, { head: 'Left at end', num: true, cell: (c: any) => money(c.ending) }, { head: 'Lifetime tax', num: true, cell: (c: any) => money(c.lifetimeTax) }]} /></Card>
        </Fold>
        <Fold title="Year by year">
        <Card title="Year by year" aside={<select aria-label="Scenario" value={shown.label} onChange={(e) => setRun(e.target.value)}>{runs.map((x: any) => <option key={x.label}>{x.label}</option>)}</select>}>
          <Table rows={shown.rows} keyOf={(y: any) => String(y.year)} page={15} columns={[{ head: 'Year', cell: (y: any) => y.year }, { head: 'Spending', num: true, cell: (y: any) => money(y.spending) }, { head: 'Social Security', num: true, cell: (y: any) => money(y.socialSecurity) }, { head: 'Required distribution', num: true, cell: (y: any) => money(y.requiredDistribution) }, { head: 'Tax', num: true, cell: (y: any) => money(y.tax) }, { head: 'Savings', num: true, cell: (y: any) => money(y.total) }, { head: 'Short', num: true, cell: (y: any) => <span className={y.shortfall ? 'bad' : ''}>{money(y.shortfall)}</span> }]} />
        </Card>
        </Fold>
        <Fold title="Assumptions and limits">
        <Card title="Assumptions and limits"><ul>{[...r.warnings, ...r.assumptions, ...r.notCovered].map((x: string) => <li key={x}>{x}</li>)}</ul></Card>
        </Fold>
      </> : !result && <Card><Empty>{wanted ? 'Running the simulations…' : 'Enter retirement settings below to see a projection.'}</Empty></Card>}
        <Fold title="Retirement settings" open={!r}>
      <Card title="Retirement settings">
        {!people.length ? <Empty>Add the adults under Plan, Taxes first.</Empty> : canEdit ? <Form key={db.settings.get('retirement')?._rev ?? 0} fields={fields} value={current} onSave={save} /> : <Empty>View only.</Empty>}
      </Card>
        </Fold>
    </>
  )
}

export default function Wealth() {
  const [tab, setTab] = useState('Net worth')
  return <><Tabs tabs={['Net worth', 'Retirement']} value={tab} onChange={setTab} />{tab === 'Net worth' ? <NetWorth /> : <Retirement />}</>
}
