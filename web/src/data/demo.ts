// Invented household for trying the app and for tests. No real records.
import { DEFAULT_ACCOUNTS, type Collection, type Op } from './model.ts'
import { addDays, addMonths } from './format.ts'

export function demoOps(today: string): Op[] {
  const ops: Op[] = []
  const put = (c: Collection, v: any) => { ops.push({ c, id: v.id, v }); return v }
  const set = (id: string, value: any) => put('settings', { id, value })
  let n = 0
  // A fixed sequence, so the sample looks the same every time.
  const rand = () => ((n = (n * 9301 + 49297) % 233280) / 233280)
  const month = today.slice(0, 7)
  const start = addMonths(month, -8)

  DEFAULT_ACCOUNTS.forEach((a) => put('accounts', a))
  const acct = (id: string, name: string, kind: string, subtype: string) => put('accounts', { id, name, kind, subtype, necessity: '', closed: false })
  acct('chk', 'Everyday checking', 'asset', 'checking')
  acct('sav', 'Rainy-day savings', 'asset', 'savings')
  acct('k401', 'Alex 401(k)', 'asset', 'retirement')
  acct('brk', 'Brokerage', 'asset', 'investment')
  acct('visa', 'Rewards card', 'liability', 'creditCard')
  acct('car', 'Car loan', 'liability', 'loan')
  acct('mtg', 'Mortgage', 'liability', 'loan')

  const txn = (date: string, description: string, account: string, amount: number, category: string, extra: object = {}) => {
    if (date > today) return
    put('txns', { id: `t${ops.length}`, date, description, postings: [{ accountId: account, amount }, { accountId: category, amount: -amount }], ...extra })
  }
  const open = (account: string, amount: number) => txn(`${start}-01`, 'Opening balance', account, amount, 'opening-balances')
  open('chk', 640000); open('sav', 1420000); open('k401', 8650000); open('brk', 2210000); open('car', -1685000); open('mtg', -28650000); open('visa', -212000)

  const shops: [string, string, number, number, number][] = [
    ['Green Valley Market', 'groceries', 6200, 14800, 6], ['Corner Cafe', 'dining', 900, 3400, 5], ['Harbor Grill', 'dining', 4200, 9800, 2],
    ['Fuel Stop 114', 'transport', 3800, 6200, 3], ['Maple Hardware', 'home', 1800, 16500, 1], ['Riverside Pharmacy', 'health', 1200, 5200, 2],
    ['Northside Outfitters', 'shopping', 2500, 11800, 2], ['Cinema Nine', 'entertainment', 2200, 4800, 1],
  ]
  for (let i = -8; i <= 0; i++) {
    const m = addMonths(month, i)
    const d = (day: number) => `${m}-${String(day).padStart(2, '0')}`
    for (const day of [5, 19]) {
      txn(d(day), 'Payroll Cedar Health', 'chk', 268500, 'pay')
      txn(d(day), 'Payroll Lakeview Schools', 'chk', 214000, 'pay')
      txn(d(day + 3), 'Payroll Bayside Clinic weekend', 'chk', 112000, 'pay', { incomeClass: 'supplemental' })
    }
    txn(d(1), 'Mortgage payment', 'chk', -218000, 'housing')
    txn(d(8), 'City Power and Water', 'chk', -(17500 + Math.round(rand() * 9000)), 'utilities')
    txn(d(9), 'Fiber Internet', 'visa', -7999, 'utilities')
    txn(d(11), 'StreamBox', 'visa', i > -2 ? -1899 : -1599, 'subscriptions')
    txn(d(12), 'Family Fitness', 'visa', -6400, 'subscriptions')
    txn(d(14), 'Shield Auto Insurance', 'chk', -14200, 'insurance')
    txn(d(16), 'Little Oaks Child Care', 'chk', -118000, 'children')
    txn(d(20), 'Car loan payment', 'chk', -42500, 'transport')
    for (const [name, cat, low, high, times] of shops)
      for (let k = 0; k < times; k++) txn(d(2 + Math.floor(rand() * 26)), name, 'visa', -Math.round(low + rand() * (high - low)), cat)
    txn(d(24), 'Transfer to savings', 'chk', -80000, 'sav')
    txn(d(26), 'Card payment thank you', 'chk', -(138000 + Math.round(rand() * 20000)), 'visa')
  }
  txn(addDays(today, -40), 'Maple Hardware cabinet order', 'visa', -186000, 'home', { projectId: 'kitchen' })
  const receipt = ops.find((o) => o.c === 'txns' && o.v?.description === 'Green Valley Market')!.v!
  receipt.postings[1].items = [{ name: 'Milk 1 gal', amount: 429 }, { name: 'Coffee beans 2 lb', amount: 1699 }, { name: 'Eggs 18 ct', amount: 549 }]
  receipt.docIds = ['demo-receipt']
  put('documents', { id: 'demo-receipt', name: 'sample-receipt.jpg', type: 'receipt', status: 'matched', addedAt: today, fields: { merchant: 'Green Valley Market' }, history: [] })
  put('projects', { id: 'kitchen', name: 'Kitchen remodel', budget: 1800000, planned: 1150000 })

  put('people', { id: 'alex', name: 'Alex', birthYear: 1986, hsaCoverage: 'none', hsaMonths: null, traditionalIra: 0, rothIra: 200000 })
  put('people', { id: 'sam', name: 'Sam', birthYear: 1988, hsaCoverage: 'none', hsaMonths: null, traditionalIra: 0, rothIra: 0 })
  const year = Number(today.slice(0, 4)) + (today.slice(5) > '10-01' ? 1 : 0)
  const job = (id: string, personId: string, employer: string, gross: number, extra: object) => put('jobs', {
    id, personId, employer, frequency: 'semimonthly', firstPayDate: `${start}-05`, secondDay: 19, grossPerPay: gross, plan: 'k401', traditionalBp: 600, rothBp: 0,
    matchTiers: [{ rateBp: 10000, upToBp: 300 }, { rateBp: 5000, upToBp: 500 }], trueUp: 'unknown', relation: 'unrelated', supplemental: false, fundsTaxReserve: true, changes: [], vesting: [], ...extra })
  job('cedar', 'alex', 'Cedar Health', 370000, {})
  job('lake', 'sam', 'Lakeview Schools', 295000, {})
  job('bay', 'alex', 'Bayside Clinic', 140000, { supplemental: true, traditionalBp: 0, matchTiers: [], firstPayDate: `${start}-08`, secondDay: 22 })
  const pay = (jobId: string, date: string, gross: number, fed: number, deferral: number, net: number) =>
    put('paychecks', { id: `p-${jobId}`, jobId, payDate: date, kind: 'regular', gross, federalTax: fed, socialSecurityTax: Math.round(gross * 0.062), medicareTax: Math.round(gross * 0.0145), traditional: deferral, employerMatch: Math.round(gross * 0.04 * (deferral ? 1 : 0)), net })
  const last = addMonths(month, today.slice(8) > '22' ? 0 : -1)
  pay('cedar', `${last}-19`, 370000, 48000, 22200, 268500)
  pay('lake', `${last}-19`, 295000, 35000, 17700, 214000)
  pay('bay', `${last}-22`, 140000, 17000, 0, 112000)

  set('preferences', { filing: 'joint', warnPercent: 90, taxReserve: 180000, plannedPerPaycheck: 15000 })
  set('taxProfile', { children: 2, state: 'WA', priorYearTax: 2450000, priorYearAgi: 20100000 })
  put('taxItems', { id: 'tax1', label: 'Balance due with the return', dueDate: `${year}-04-15`, amount: 320000, paid: 0 })

  const target = (c: string, amount: number) => put('targets', { id: `${c}|`, categoryId: c, fromMonth: '', amount, strict: false, carryover: false })
  ;[['groceries', 90000], ['dining', 35000], ['transport', 65000], ['shopping', 25000], ['entertainment', 10000], ['subscriptions', 9000], ['utilities', 34000], ['health', 15000], ['home', 30000]].forEach(([c, a]) => target(c as string, a as number))
  set('budgetSettings', { startMonth: start, floor: 150000, otherReserved: 0, ceiling: null })

  const next = addMonths(month, 1)
  const bill = (id: string, name: string, amount: number, day: number, categoryId: string, extra: object = {}) =>
    put('schedules', { id, name, kind: 'bill', every: 'month', amount, firstDate: `${next}-${String(day).padStart(2, '0')}`, categoryId, accountId: 'chk', confirmed: true, variable: false, bills: [], ...extra })
  bill('mort', 'Mortgage', 218000, 1, 'housing', { kind: 'payment', liabilityId: 'mtg' })
  bill('power', 'City Power and Water', 21000, 8, 'utilities', { variable: true, highAmount: 28000 })
  bill('care', 'Little Oaks Child Care', 118000, 16, 'children')
  bill('auto', 'Shield Auto Insurance', 14200, 14, 'insurance')
  bill('carpay', 'Car loan', 42500, 20, 'transport', { kind: 'payment', liabilityId: 'car' })
  put('planned', { id: 'proptax', label: 'Property tax', categoryId: 'taxes', amount: 290000, dueDate: `${year}-04-30`, yearly: true })
  put('planned', { id: 'trip', label: 'Family trip', categoryId: 'travel', amount: 320000, dueDate: `${addMonths(month, 7)}-01`, yearly: false })

  put('debtTerms', { id: 'visa', accountId: 'visa', aprBp: 2399, minimum: 9000, dueDay: 26, payInFull: false })
  put('debtTerms', { id: 'car', accountId: 'car', aprBp: 649, minimum: 42500, dueDay: 20 })
  put('debtTerms', { id: 'mtg', accountId: 'mtg', aprBp: 325, minimum: 218000, escrow: 51000, dueDay: 1, excluded: true })
  put('buckets', { id: 'emg', name: 'Emergency fund', kind: 'emergency', target: 2400000, targetDate: '', allocated: 1400000, accountId: 'sav', plannedCostId: '', priority: 1 })
  put('buckets', { id: 'tripfund', name: 'Family trip', kind: 'sinking', target: 320000, targetDate: `${addMonths(month, 7)}-01`, allocated: 90000, accountId: 'sav', plannedCostId: 'trip', priority: 2 })

  put('assets', { id: 'house', name: 'Home', class: 'property', liabilityId: 'mtg', accountId: '' })
  const value = (targetId: string, m: number, v: number) => put('valuations', { id: `${targetId}|${addMonths(month, m)}-01`, targetId, date: `${addMonths(month, m)}-01`, value: v, holdings: [] })
  value('house', -8, 47500000); value('house', -1, 48900000); value('k401', -6, 9240000); value('k401', -1, 10310000); value('brk', -1, 2395000)
  set('assumptions', { brokerageBp: 500, retirementBp: 600, propertyBp: 200, vehicleLossBp: 1200, otherBp: 0, monthlyInvest: 25000 })

  put('scenarios', { id: 's1', name: 'Stop the weekend job', changes: [{ kind: 'endJob', label: 'End Bayside Clinic', jobId: 'bay', date: `${next}-01`, end: '', amount: 0 }], baseVersion: 0 })
  put('scenarios', { id: 's2', name: 'Kitchen remodel on a loan', changes: [{ kind: 'financed', label: 'Remodel', date: `${addMonths(month, 3)}-01`, end: '', amount: 1800000, downPayment: 500000, rateBp: 850, loanMonths: 60, asset: '' }], baseVersion: 0 })

  set('retirement', {
    people: ['alex', 'sam'].map((id, i) => ({ personId: id, birthMonth: 4 + i * 3, retireAge: 66, longevityAge: 92, claimMonths: 804, survivorClaimAge: 67, partTimeIncome: 0, partTimeUntil: 0,
      statementFullAge: i ? 210000 : 290000, earnings: [], coverageWhileWorking: 'qualifying' })),
    accounts: [{ accountId: 'k401', name: 'Alex 401(k)', owner: 'alex', tax: 'traditional', employerPlan: true, balance: 0, basis: 0 }],
    otherIncome: [], spending: 7200000,
  })
  return ops
}
