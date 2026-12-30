import { fixedOps, isTravel } from '../logic/rules.ts'
import { batches, mergeOps, travelOps } from '../logic/merge.ts'
import { COLLECTIONS, DEFAULT_ACCOUNTS, emptyDB, LATER, type Collection, type DB, type Op, type Rec, uid } from './model.ts'
import type { Api } from './google.ts'
import { engine } from '../engine.ts'

export interface Backend {
  /** Others can change the records, so reloading is worthwhile. */
  shared?: boolean
  load(): Promise<DB>
  commit(ops: (Op & { rev: number })[], requestId: string): Promise<Record<string, number>>
}

/** Sample data lives in this tab's memory and goes when it closes. */
export function memoryBackend(seed: Op[]): Backend {
  let revision = 1
  return {
    async load() { const db = emptyDB(); for (const o of seed) if (o.v) db[o.c].set(o.id, { ...o.v, id: o.id, _rev: 1 }); return db },
    async commit(ops) { revision++; return Object.fromEntries(ops.map((o) => [`${o.c}/${o.id}`, o.v ? revision : 0])) },
  }
}

export function googleBackend(api: Api): Backend {
  return {
    shared: true,
    async load() {
      const { tables } = await api.call('load')
      const db = emptyDB()
      for (const c of COLLECTIONS) for (const r of (tables[c] ?? []) as Rec[]) db[c].set(r.id, r)
      return db
    },
    async commit(ops, requestId) { return (await api.call('commit', { ops, requestId })).revs },
  }
}

/** Collections whose records the engine validates before they are saved. */
const VALIDATE: Partial<Record<Collection, string>> = {
  accounts: 'account', txns: 'txn', people: 'person', jobs: 'job', paychecks: 'paycheck', taxItems: 'taxItem', planned: 'planned',
  schedules: 'schedule', buckets: 'bucket', debtTerms: 'debtTerms', scenarios: 'scenario',
}
const SETTING_KINDS: Record<string, string> = {
  preferences: 'preferences', taxProfile: 'taxProfile', budgetSettings: 'budgetSettings', planSettings: 'planSettings',
  assumptions: 'assumptions', retirement: 'retirement',
}

export function validate(op: Op) {
  if (!op.v) return
  const { _rev, ...record } = op.v
  if (op.c === 'settings') {
    const kind = SETTING_KINDS[op.id]
    if (kind) engine('validate', { kind, record: kind === 'preferences' ? { warnPercent: 90, ...record.value } : record.value })
  } else if (VALIDATE[op.c]) engine('validate', { kind: VALIDATE[op.c], record })
}

export function createStore(backend: Backend) {
  let db = emptyDB()
  let version = 0
  const listeners = new Set<() => void>()
  const undo: { label: string; ops: Op[] }[] = []
  let chain: Promise<unknown> = Promise.resolve()
  const changed = () => { version++; listeners.forEach((f) => f()) }

  const rev = (d: DB, o: Op) => d[o.c].get(o.id)?._rev ?? 0
  const stamp = (d: DB) => JSON.stringify(COLLECTIONS.map((c) => [...d[c].values()].map((r) => `${r.id}:${r._rev}`).sort()))
  const queue = <T,>(run: () => Promise<T>): Promise<T> => {
    const next = chain.then(run)
    chain = next.catch(() => {})
    return next
  }

  /** Takes in newer records. Undo steps for records changed elsewhere are dropped. */
  function adopt(next: DB) {
    if (stamp(next) === stamp(db)) return false
    const keep = undo.filter((u) => u.ops.every((o) => rev(db, o) === rev(next, o)))
    undo.splice(0, undo.length, ...keep)
    db = next
    changed()
    return true
  }

  /** Picks up what others saved. `hold` is asked after the fetch: true leaves the screen as it is. */
  function refresh(hold: () => boolean = () => false) {
    return queue(async () => {
      if (!backend.shared) return false
      const next = await backend.load()
      return hold() ? false : adopt(next)
    })
  }

  async function load() {
    await queue(async () => { adopt(await backend.load()) })
    // A new household starts with the standard categories.
    if (!db.accounts.size) await apply(DEFAULT_ACCOUNTS.map((a) => ({ c: 'accounts' as const, id: a.id, v: a })), '')
    // Households set up earlier gain the newer categories, unless they made one of that name.
    // Someone who may only read goes without.
    else {
      const names = new Set([...db.accounts.values()].map((a) => String(a.name).toLowerCase()))
      const missing = DEFAULT_ACCOUNTS.filter((a) => LATER.includes(a.id) && !db.accounts.has(a.id) && !names.has(a.name.toLowerCase()))
      await apply(missing.map((a) => ({ c: 'accounts' as const, id: a.id, v: a })), '', false).catch(() => {})
    }
    try { for (const part of batches(mergeOps(db))) await apply(part, '', false) } catch { /* finished next time */ }
    try { for (const part of batches(travelOps(db, isTravel))) await apply(part, '', false) } catch { /* finished next time */ }
    const moved = fixedOps(db)
    for (let i = 0; i < moved.length; i += 100) await apply(moved.slice(i, i + 100), '', false).catch(() => {})
  }

  /** Validates, saves, then shows. A failed save leaves what was there. */
  function apply(ops: Op[], label: string, undoable = true): Promise<void> {
    const run = async () => {
      if (!ops.length) return
      ops.forEach(validate)
      const sent = ops.map((o) => ({ ...o, rev: db[o.c].get(o.id)?._rev ?? 0 }))
      const before = ops.map((o) => ({ c: o.c, id: o.id, v: db[o.c].get(o.id) ?? null }))
      let revs: Record<string, number>
      try {
        revs = await backend.commit(sent, uid())
      } catch (e: any) {
        if (e?.code === 'conflict') adopt(await backend.load())
        throw e
      }
      for (const o of ops) {
        const map = new Map(db[o.c])
        if (o.v) map.set(o.id, { ...o.v, id: o.id, _rev: revs[`${o.c}/${o.id}`] })
        else map.delete(o.id)
        db = { ...db, [o.c]: map }
      }
      if (label && undoable) { undo.push({ label, ops: before }); if (undo.length > 20) undo.shift() }
      changed()
    }
    return queue(run)
  }

  /** A large change saved in pieces, undone as one. */
  async function applyAll(ops: Op[], label: string) {
    const before = ops.map((o) => ({ c: o.c, id: o.id, v: db[o.c].get(o.id) ?? null }))
    let done = 0
    try { for (const part of batches(ops)) { await apply(part, '', false); done += part.length } }
    finally { if (done) { undo.push({ label, ops: before.slice(0, done) }); if (undo.length > 20) undo.shift(); changed() } }
  }

  return {
    get db() { return db },
    get version() { return version },
    get undoLabel() { return undo.at(-1)?.label ?? '' },
    load,
    refresh,
    apply,
    async undo() { const last = undo.pop(); if (last) for (const part of batches(last.ops)) await apply(part, last.label, false) },
    applyAll,
    subscribe(f: () => void) { listeners.add(f); return () => { listeners.delete(f) } },
  }
}
export type Store = ReturnType<typeof createStore>
