// The first-run checklist: each step is done when its records exist.
import { list, setting, OPENING, type DB, type Txn } from '../data/model.ts'
import { ledgerOn } from './balances.ts'
import { uncategorised } from './review.ts'

export type Step = { id: string; label: string; why: string; go: string; done: boolean }

const openAccounts = (db: DB) => list(db, 'accounts').filter((a) => (a.kind === 'asset' || a.kind === 'liability') && !a.closed)

/** Every open account has a stated balance or a recorded value. */
const allBalances = (db: DB) => {
  // An import alone says what moved, not what is there, so only a stated balance counts.
  const have = new Set((list(db, 'txns') as Txn[]).filter((t) => !t.voided && t.postings.some((p) => p.accountId === OPENING)).flatMap((t) => t.postings.map((p) => p.accountId)))
  for (const v of list(db, 'valuations')) have.add(v.targetId)
  for (const s of Object.keys(db.settings.get('balanceChecks')?.value ?? {})) have.add(s)
  const open = openAccounts(db)
  return !!open.length && open.every((a) => have.has(a.id))
}

export const setupSteps = (db: DB): Step[] => {
  const bills = list(db, 'schedules').filter((s) => s.kind !== 'income').length
  return [
    { id: 'pay', label: 'Add your pay', why: 'What comes in, and when. Two earners? Add each one.', go: 'money?tab=Income and bills', done: db.jobs.size > 0 },
    { id: 'balances', label: 'Enter what is in your accounts', why: 'Add each bank and card account, then its balance.', go: 'money?tab=Accounts', done: allBalances(db) },
    { id: 'bills', label: 'Add your regular bills', why: 'So they are set aside before anything is called spare.', go: 'money?tab=Income and bills', done: bills > 0 },
    { id: 'spending', label: 'Set what you usually spend', why: 'Rough monthly figures for groceries, fuel and the like.', go: 'money?tab=Budget', done: db.targets.size > 0 },
    { id: 'goal', label: 'Add a savings goal', why: 'An emergency fund is a good first one.', go: 'plan?tab=Goals and debt', done: db.buckets.size > 0 },
  ]
}

/** Worth doing for sharper figures. A step that does not apply is left out. */
export const extraSteps = (db: DB): Step[] => {
  const debts = openAccounts(db).filter((a) => a.kind === 'liability' && ledgerOn(db, a.id, '9999-12-31') !== 0)
  return [
    { id: 'statement', label: 'Import a bank statement', why: 'Real spending in place of estimates.', go: 'documents', done: db.batches.size > 0 },
    ...(uncategorised(db).length ? [{ id: 'sort', label: 'Sort what has no category', why: 'So budgets and trends can use it.', go: 'money', done: false }] : []),
    { id: 'filing', label: 'Choose your tax filing status', why: 'Needed for the tax estimate.', go: 'plan?tab=Taxes', done: setting<any>(db, 'preferences', {}).filing !== undefined && setting<any>(db, 'preferences', {}).filing !== 'unset' },
    ...(debts.length ? [{ id: 'terms', label: 'Enter rates and payments for debts', why: 'Needed for a debt-free date.', go: 'plan?tab=Goals and debt', done: debts.every((a) => db.debtTerms.has(a.id)) }] : []),
  ]
}
