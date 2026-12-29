import { createContext, useContext, useState, type ReactNode } from 'react'
import type { Api } from '../data/google.ts'
import type { Store } from '../data/store.ts'
import { assertUnchanged, saveOps } from '../logic/entry.ts'
import { uid, type Collection, type DB, type Rec } from '../data/model.ts'
import { Card, Form, Sheet, Table, type Column, type Field } from './kit.tsx'

export type App = {
  db: DB; store: Store; a: any; today: string; month: string; setMonth: (m: string) => void
  canEdit: boolean; isOwner: boolean; demo: boolean; api: Api | null
  say: (message: string) => void
  run: (fn: () => Promise<unknown>, done?: string) => Promise<void>
  go: (route: string) => void
}
const Ctx = createContext<App | null>(null)
export const AppProvider = Ctx.Provider
export const useApp = () => useContext(Ctx)!

/** A list of one kind of record with add, edit and delete. */
export function Records({ title, collection, rows, columns, fields, fresh, prepare, aside, empty, preview, previewBefore, children }: {
  title: string; collection: Collection; rows: Rec[]; columns: Column<any>[]; fields: Field[] | ((r: Rec) => Field[]); fresh?: () => object
  prepare?: (v: any) => any; aside?: ReactNode; empty?: string; preview?: (text: any) => ReactNode; previewBefore?: string; children?: ReactNode
}) {
  const { store, canEdit } = useApp()
  const [editing, setEditing] = useState<Rec | null>(null)
  const isNew = editing && !store.db[collection].has(editing.id)
  return (
    <Card title={title} aside={<>{aside}{canEdit && fresh && <button onClick={() => setEditing({ id: uid(), ...fresh() })}>Add</button>}</>}>
      {children}
      <Table rows={rows} columns={columns} keyOf={(r) => r.id} onRow={canEdit ? setEditing : undefined} empty={empty} />
      {editing && (
        <Sheet title={`${isNew ? 'Add' : 'Edit'} · ${title}`} onClose={() => setEditing(null)}>
          <Form fields={typeof fields === 'function' ? fields(editing) : fields} value={editing} preview={preview} previewBefore={previewBefore}
            onSave={async (v) => { const record = prepare ? prepare(v) : v; assertUnchanged(store.db, collection, editing.id, editing._rev); await store.apply(saveOps(store.db, collection, editing, record), `Save ${title}`); setEditing(null) }}
            onDelete={isNew ? undefined : async () => { assertUnchanged(store.db, collection, editing.id, editing._rev); await store.apply([{ c: collection, id: editing.id, v: null }], `Delete ${title}`); setEditing(null) }} />
        </Sheet>)}
    </Card>
  )
}

/** A single household setting edited as a form. */
export function Setting({ title, id, fields, defaults = {}, children }: { title: string; id: string; fields: Field[]; defaults?: object; children?: ReactNode }) {
  const { db, store, canEdit, say } = useApp()
  const value = { ...defaults, ...(db.settings.get(id)?.value ?? {}) }
  return (
    <Card title={title}>
      {children}
      {canEdit ? <Form key={db.settings.get(id)?._rev ?? 0} fields={fields} value={value}
        onSave={async (v) => { await store.apply([{ c: 'settings', id, v: { id, value: v } }], `Change ${title}`); say(`${title} saved`) }} /> : <p className="empty">Your role can view but not change this.</p>}
    </Card>
  )
}
