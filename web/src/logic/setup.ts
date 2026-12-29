// The first-run checklist: each step is done when its records exist.
import { list, type DB } from '../data/model.ts'

export const setupSteps = (db: DB) => [
  { id: 'pay', label: 'Add your pay', why: 'What comes in, and when.', go: 'money?tab=Income and bills', done: db.jobs.size > 0 },
  { id: 'balances', label: 'Enter what is in your accounts', why: 'The starting point for cash and net worth.', go: 'money?tab=Accounts', done: db.txns.size > 0 },
  { id: 'bills', label: 'Add your regular bills', why: 'So they are set aside before anything is called spare.', go: 'money?tab=Income and bills', done: list(db, 'schedules').some((s) => s.kind !== 'income') },
  { id: 'spending', label: 'Set what you usually spend', why: 'Targets for groceries, fuel and the like.', go: 'money?tab=Budget', done: db.targets.size > 0 },
  { id: 'goal', label: 'Add a savings goal', why: 'An emergency fund is a good first one.', go: 'plan?tab=Goals and debt', done: db.buckets.size > 0 },
]
