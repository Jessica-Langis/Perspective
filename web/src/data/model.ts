// Records are held per collection, keyed by id. Money is integer cents.
export type Rec = { id: string; _rev?: number; [k: string]: any }
export const COLLECTIONS = ['accounts', 'txns', 'people', 'jobs', 'paychecks', 'taxItems', 'targets', 'planned', 'baselines',
  'schedules', 'done', 'buckets', 'debtTerms', 'assets', 'valuations', 'flows', 'scenarios', 'alerts', 'projects', 'settings',
  'history', 'documents', 'batches', 'mappings', 'rules', 'savedViews', 'insightStates', 'expected'] as const
export type Collection = (typeof COLLECTIONS)[number]
export type DB = Record<Collection, Map<string, Rec>>
export type Op = { c: Collection; id: string; v: Rec | null }

export const emptyDB = (): DB => Object.fromEntries(COLLECTIONS.map((c) => [c, new Map()])) as DB
export const list = (db: DB, c: Collection): Rec[] => [...db[c].values()]
export const uid = () => crypto.randomUUID().replace(/-/g, '')
export const setting = <T = any>(db: DB, key: string, fallback: T): T => (db.settings.get(key)?.value as T) ?? fallback

export type Txn = Rec & {
  date: string; description: string; memo?: string; voided?: boolean; pending?: boolean; batchId?: string
  postings: { accountId: string; amount: number; tags?: string[]; items?: { name: string; amount: number }[] }[]
  projectId?: string; locked?: boolean; docIds?: string[]; print?: string; externalId?: string; incomeClass?: string; member?: string
}

export const UNCAT_OUT = 'uncategorized-expense'
export const UNCAT_IN = 'uncategorized-income'
export const OPENING = 'opening-balances'
/** Money moved, such as into savings kept elsewhere: neither spending, income nor saving. */
export const TRANSFER = 'transfer'
/** Categories added since the first release, which existing households are given. */
export const LATER = [TRANSFER, 'clothing', 'student-loans', 'pets']
export const isCategory = (a?: Rec) => !!a && (a.kind === 'expense' || a.kind === 'income' || a.id === TRANSFER)

const cat = (id: string, name: string, kind: 'expense' | 'income', necessity = ''): Rec => ({ id, name, kind, subtype: '', necessity, closed: false })
export const DEFAULT_ACCOUNTS: Rec[] = [
  ...[['housing', 'Housing', 'essential'], ['utilities', 'Utilities', 'essential'], ['groceries', 'Groceries', 'essential'],
    ['transport', 'Transportation', 'essential'], ['health', 'Health', 'essential'], ['insurance', 'Insurance', 'essential'],
    ['children', 'Children', 'essential'], ['taxes', 'Taxes and fees', 'essential'], ['interest', 'Interest charges', 'essential'],
    ['dining', 'Dining out', 'discretionary'], ['shopping', 'Shopping', 'discretionary'], ['entertainment', 'Entertainment', 'discretionary'],
    ['subscriptions', 'Subscriptions', 'discretionary'], ['travel', 'Travel', 'discretionary'], ['home', 'Home improvement', 'discretionary'],
    ['gifts', 'Gifts and giving', 'discretionary'], ['clothing', 'Clothing', 'discretionary'],
    ['student-loans', 'Student loans', 'essential'], ['pets', 'Pets', 'essential']].map(([id, name, n]) => cat(id, name, 'expense', n)),
  cat(UNCAT_OUT, 'Uncategorized', 'expense'),
  cat('pay', 'Pay', 'income'), cat('interest-income', 'Interest and dividends', 'income'), cat('reimbursement', 'Reimbursements', 'income'),
  cat('other-income', 'Other income', 'income'), cat(UNCAT_IN, 'Uncategorized income', 'income'),
  { id: TRANSFER, name: 'Transfer', kind: 'equity', subtype: '', closed: false, necessity: '' },
  { id: OPENING, name: 'Opening balances', kind: 'equity', subtype: '', closed: false, necessity: '' },
]

const plain = (r: Rec) => { const { _rev, ...rest } = r; return rest }

/** The records in the shape the engine reads. */
export function toWorld(db: DB, today: string, month: string) {
  const all = (c: Collection) => list(db, c).map(plain)
  const prefs = setting(db, 'preferences', {})
  return {
    today, month,
    accounts: all('accounts'),
    txns: all('txns'),
    household: {
      people: all('people'), jobs: all('jobs'), paychecks: all('paychecks'), taxItems: all('taxItems'),
      preferences: { filing: 'unset', warnPercent: 90, taxReserve: 0, plannedPerPaycheck: 0, ...prefs },
      tax: setting(db, 'taxProfile', {}),
    },
    targets: all('targets'),
    planned: all('planned'),
    budgetSettings: setting(db, 'budgetSettings', {}),
    baselines: all('baselines'),
    schedules: all('schedules'),
    done: list(db, 'done').map((d) => [d.scheduleId, d.dueDate]),
    cashSettings: setting(db, 'cashSettings', {}),
    buckets: all('buckets'),
    debtTerms: all('debtTerms'),
    planSettings: setting(db, 'planSettings', {}),
    assets: all('assets'),
    valuations: all('valuations'),
    flows: all('flows'),
    assumptions: setting(db, 'assumptions', {}),
    scenarios: all('scenarios'),
    retirement: setting(db, 'retirement', {}),
    guidance: setting(db, 'guidance', {}),
    alerts: all('alerts'),
  }
}
