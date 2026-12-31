import { byName } from '../data/model.ts'
import { useEffect, useRef, useState } from 'react'
import { useApp } from '../ui/app.tsx'
import { Card, Table, Sheet, Stat, Empty, Form, Tabs, Fold, type Field } from '../ui/kit.tsx'
import { money, monthName, addDays, dateText } from '../data/format.ts'
import { isCategory, list, uid, type Rec, type Txn } from '../data/model.ts'
import { engine } from '../engine.ts'
import { extractFile, redactedCopy, type Extracted } from '../logic/extract.ts'
import { DOC_TYPES, FOLDER_FOR, classify, extract, candidates, commitDocument, reverseDocument, coverage, missingFields, type DocType } from '../logic/documents.ts'
import { assertUnchanged } from '../logic/entry.ts'
import { redactText, findSensitive } from '../logic/redact.ts'
import { ruleOps } from '../logic/debtpay.ts'
import { detectMapping, previewImport, importOps, openingOverlap, reverseOps, reversedDocs, clearReversedOps, imports, savedMapping, type Mapping, type PreviewRow } from '../logic/importer.ts'
import { merchantKey, conflicts, ranked, preview, type Rule } from '../logic/rules.ts'
import { safeId } from '../logic/insights.ts'
import { SortSheet } from '../ui/sort.tsx'
import { UNCAT_IN, UNCAT_OUT } from '../data/model.ts'
import { setting } from '../data/model.ts'

type Open = { doc: Rec; x: Extracted }
/** Extracted text stays in memory only; it is never saved. */
const held = new Map<string, { x: Extracted; file: File }>()

const sha = async (b: Blob) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer()))].map((v) => v.toString(16).padStart(2, '0')).join('')
const toBase64 = (b: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = () => rej(r.error); r.readAsDataURL(b) })
const fromBase64 = (s: string, name: string, type: string) => new File([Uint8Array.from(atob(s), (c) => c.charCodeAt(0))], name, { type })

const FIELD_LABELS: Record<string, string> = { payDate: 'Pay date', gross: 'Gross pay', net: 'Net pay', federalTax: 'Federal withholding', socialSecurityTax: 'Social Security', medicareTax: 'Medicare', stateTax: 'State tax', traditional: '401(k) traditional', roth: 'Roth', employerMatch: 'Employer match', hsa: 'HSA', healthFsa: 'FSA', otherPretax: 'Other pre-tax', waPaidLeave: 'WA Paid Leave', waCares: 'WA Cares', employer: 'Employer', merchant: 'Merchant', date: 'Date', total: 'Total', tax: 'Tax', institution: 'Institution', openingBalance: 'Opening balance', closingBalance: 'Closing balance or principal', minimum: 'Minimum payment', dueDate: 'Due date', apr: 'Rate %', payment: 'Monthly payment', principal: 'Principal', interest: 'Interest', escrow: 'Escrow', value: 'Account value', year: 'Year', provider: 'Provider', amountDue: 'Amount due' }
const TEXT = new Set(['employer', 'merchant', 'institution', 'provider', 'apr', 'year'])
const fieldSpec = (k: string): Field => ({ k, label: FIELD_LABELS[k] ?? k, type: /date/i.test(k) ? 'date' : TEXT.has(k) ? 'text' : 'money', optional: true })

/** So an import is never stopped for want of somewhere to put it. */
function FirstAccount() {
  const { store, say } = useApp()
  return (
    <>
      <p>Add the account this file came from.</p>
      <Form fields={[{ k: 'name', label: 'Nickname', hint: 'Do not enter account numbers' }, { k: 'subtype', label: 'Type', type: 'select', options: [['checking', 'Checking'], ['savings', 'Savings'], ['creditCard', 'Credit card']] }]} value={{}} submit="Add account"
        onSave={async (v) => { const id = uid(); await store.apply([{ c: 'accounts', id, v: { id, name: v.name, subtype: v.subtype, kind: v.subtype === 'creditCard' ? 'liability' : 'asset', necessity: '', closed: false } }], 'Add account'); say('Account added') }} />
    </>
  )
}

function ImportPanel({ open, onDone, sortNext }: { open: Open; onDone: () => void; sortNext: () => void }) {
  const { db, store, today, run } = useApp()
  const sample = engine<string[][]>('csvSample', { text: open.x.text })
  const detected = detectMapping(sample)
  const saved = savedMapping(db, detected.header)
  const [mapping, setMapping] = useState<Mapping>(saved?.mapping ?? detected.mapping)
  const accounts = list(db, 'accounts').filter((a) => a.kind === 'asset' || a.kind === 'liability')
  const [accountId, setAccount] = useState<string>(saved?.accountId ?? '')
  const [closing, setClosing] = useState('')
  const [remember, setRemember] = useState(true)
  const [asNew, setAsNew] = useState<Set<number>>(new Set())
  const [notDebt, setNotDebt] = useState<Set<number>>(new Set())
  let rows: PreviewRow[] = [], error = ''
  try { if (accountId) rows = previewImport(db, accountId, open.x.text, mapping, asNew, notDebt) } catch (e: any) { error = e.message }
  const count = (s: string) => rows.filter((r) => r.status === s).length
  const width = Math.max(...sample.map((r) => r.length))
  const cols: [string, string][] = Array.from({ length: width }, (_, i) => [String(i), `${i + 1}: ${sample[mapping.skipLines - 1]?.[i] ?? sample[0]?.[i] ?? ''}`.slice(0, 30)])
  const pick = (k: keyof Mapping, label: string, none = false) => <label>{label}<select value={String(mapping[k] ?? '')} onChange={(e) => setMapping({ ...mapping, [k]: e.target.value === '' ? null : Number(e.target.value) })}>{none && <option value="">—</option>}{cols.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
  const [keep, setKeep] = useState(true)
  const overlap = accountId ? openingOverlap(db, accountId, rows) : null
  const balance = accountId ? list(db, 'txns').filter((t) => !t.voided).flatMap((t) => t.postings).filter((p: any) => p.accountId === accountId).reduce((n: number, p: any) => n + p.amount, 0) + rows.filter((r) => r.status === 'new').reduce((n, r) => n + r.txn!.postings[0].amount, 0) + rows.filter((r) => r.status === 'transfer').reduce((n, r) => n + r.txn!.postings[0].amount, 0) + (overlap && keep ? overlap.amount - overlap.held : 0) : 0
  const stated = closing === '' ? null : Math.round(Number(closing) * 100) * (db.accounts.get(accountId)?.kind === 'liability' && Number(closing) > 0 ? -1 : 1)
  const [failed, setFailed] = useState('')
  const [saving, setSaving] = useState(false)
  // Said here as well, beside the button that was pressed.
  const commit = () => { setFailed(''); setSaving(true); void run(async () => { try { await save() } catch (e: any) { setFailed(e.message); throw e } finally { setSaving(false) } }, `Imported ${count('new') + count('transfer')} new${count('entered') ? `, matched ${count('entered')} typed` : ''}`) }
  const save = async () => {
    // Someone else may have imported this since the preview was drawn.
    await store.refresh()
    const fresh = previewImport(store.db, accountId, open.x.text, mapping, asNew, notDebt)
    const outcome = (list: PreviewRow[]) => list.map((r) => `${r.status}:${r.matchId ?? ''}`).join()
    if (outcome(fresh) !== outcome(rows)) throw new Error('Records changed since this preview. Check it, then press Import again.')
    const ops = importOps(store.db, accountId, open.doc.name, fresh, remember ? detected.header : '', mapping, today, keep)
    if (!ops.length) throw new Error('There is nothing new to import')
    const batch = ops.find((o) => o.c === 'batches')!
    await store.apply([...ops, { c: 'documents', id: open.doc.id, v: { ...store.db.documents.get(open.doc.id), ...open.doc, status: 'processed', batchId: batch.id, accountId } }], 'Import statement')
    onDone()
    if (fresh.some((r) => r.status === 'new' && [UNCAT_IN, UNCAT_OUT].includes(r.txn!.postings[1].accountId))) sortNext()
  }
  if (!accounts.length) return <FirstAccount />
  const columns = !saved && !detected.confident
  return (
    <>
      <div className="filters">
        <label>Account<select value={accountId} onChange={(e) => setAccount(e.target.value)}><option value="">Choose…</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      </div>
      <details open={columns || !!error}><summary>Change how the columns are read</summary>
      <div className="filters">
        {pick('date', 'Date column')}{pick('description', 'Description column')}{pick('amount', 'Amount column', true)}{pick('moneyOut', 'Money out', true)}{pick('moneyIn', 'Money in', true)}
        <label>Date order<select value={mapping.dateFormat} onChange={(e) => setMapping({ ...mapping, dateFormat: e.target.value as Mapping['dateFormat'] })}><option value="monthDayYear">Month/Day/Year</option><option value="yearMonthDay">Year-Month-Day</option><option value="dayMonthYear">Day/Month/Year</option></select></label>
        <label>Heading lines<input type="number" min={0} max={20} value={mapping.skipLines} onChange={(e) => setMapping({ ...mapping, skipLines: Number(e.target.value) })} /></label>
        <label className="check"><input type="checkbox" checked={mapping.flipSign} onChange={(e) => setMapping({ ...mapping, flipSign: e.target.checked })} />Spending shows as positive</label>
        <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />Remember these columns</label>
      </div>
      </details>
      {!accountId && <p className="muted">Choose the account to preview.</p>}
      {saved && <p className="muted">Using the columns you saved for this format.</p>}
      {error && <p className="error">{error}</p>}
      {!!rows.length && <>
        <p><b>{count('new')}</b> new · <b>{count('transfer')}</b> matched transfers · <b>{count('entered')}</b> already typed in · <b>{count('duplicate')}</b> already recorded · <b className={count('error') ? 'bad' : ''}>{count('error')}</b> rejected</p>
        <Table rows={rows} keyOf={(r) => String(r.line)} page={15} columns={[{ head: 'Line', cell: (r) => r.line }, { head: 'Date', cell: (r) => dateText(r.txn?.date) }, { head: 'Description', cell: (r) => r.txn?.description ?? <span className="bad">{r.error}</span> }, { head: 'Category', cell: (r) => (r.debt ? <>{r.why} <button type="button" className="quiet" onClick={() => setNotDebt(new Set([...notDebt, r.line]))}>Not a debt payment</button></> : r.status === 'new' ? <span title={r.why}>{db.accounts.get(r.txn!.postings[1].accountId)?.name}</span> : r.status === 'transfer' ? r.why : r.status === 'entered' ? <>{r.why} <button type="button" className="quiet" onClick={() => setAsNew(new Set([...asNew, r.line]))}>It is a second one</button></> : r.status === 'duplicate' ? 'Skipped' : '') }, { head: 'Amount', num: true, cell: (r) => r.txn && money(r.txn.postings[0].amount, true) }]} />
        <div className="filters"><label>Statement closing balance (optional check)<input inputMode="decimal" value={closing} onChange={(e) => setClosing(e.target.value)} /></label>
          {stated !== null && <p className={stated === balance ? 'good' : 'warn'}>{stated === balance ? '✓ Reconciles exactly' : `● Records would show ${money(balance, true)}; ${money(stated - balance, true)} apart. Check the opening balance or missing statements.`}</p>}</div>
        {overlap && <label className="check"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />{`My balance of ${money(Math.abs(overlap.held), true)} on ${dateText(overlap.opening.date)} already includes the ${overlap.count} line${overlap.count === 1 ? '' : 's'} dated on or before then`}</label>}
        <button onClick={commit} disabled={saving || (!count('new') && !count('transfer') && !count('entered'))}>{saving ? 'Saving…' : <>Import {count('new') + count('transfer')} new{count('entered') ? `, match ${count('entered')} typed` : ''}</>}</button>
        {failed && <p className="error" role="alert">Not imported: {failed}</p>}
      </>}
    </>
  )
}

function Review({ open, onClose, sortNext }: { open: Open; onClose: () => void; sortNext: () => void }) {
  const { db, store, run, say } = useApp()
  const [type, setType] = useState<DocType>(open.doc.type)
  const [fields, setFields] = useState<any>(open.doc.fields)
  const [accountId, setAccount] = useState(open.doc.accountId ?? '')
  const [jobId, setJob] = useState(() => list(db, 'jobs').find((j) => open.x.text.toLowerCase().includes(String(j.employer).toLowerCase()))?.id ?? '')
  const [txnId, setTxn] = useState<string | null>(null)
  const [scheduleId, setSchedule] = useState('')
  const matches = candidates(db, type, fields)
  const chosen = txnId ?? (matches.length === 1 ? matches[0].id : '')
  const isSheet = type === 'transactions'
  const accounts = list(db, 'accounts').filter((a) => (type === 'retirement' ? ['retirement', 'investment'].includes(a.subtype) : type === 'cardStatement' ? a.subtype === 'creditCard' : type === 'loan' ? a.subtype === 'loan' : a.kind === 'asset' || a.kind === 'liability'))
  const select = (label: string, value: string, onChange: (v: string) => void, options: [string, string][]) => <label>{label}<select value={value} onChange={(e) => onChange(e.target.value)}><option value="">Choose…</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
  const changeType = (t: DocType) => { setType(t); setFields(t === 'transactions' ? {} : extract(t, open.x.text)) }
  const record = async (values: any) => {
    const items = values.itemText === undefined ? values.items : String(values.itemText).split('\n').map((l) => l.match(/^(.*?)\s*=?\s*(-?\d+\.\d{2})\s*$/)).filter(Boolean).map((m) => ({ name: m![1].trim(), amount: Math.round(Number(m![2]) * 100) }))
    const clean = Object.fromEntries(Object.entries({ ...values, items }).filter(([k]) => k !== 'itemText').map(([k, v]) => [k, typeof v === 'string' ? redactText(v) : v === 0 && /balance|total|gross|net|value|amountDue/i.test(k) && fields[k] == null ? null : v]))
    await store.refresh()
    const found = (list: Txn[]) => list.map((t) => t.id).join()
    if (found(candidates(store.db, type, fields)) !== found(matches)) throw new Error('Records changed. Check the matching bank entry, then confirm again.')
    const doc = { ...store.db.documents.get(open.doc.id), ...open.doc }
    const { ops, status } = commitDocument(store.db, doc, type, clean, { txnId: chosen || undefined, accountId: accountId || undefined, jobId: jobId || undefined, scheduleId: scheduleId || undefined, createCash: chosen === '' && type === 'receipt' && !!accountId })
    await store.apply(ops, `Record ${DOC_TYPES[type].toLowerCase()}`)
    onClose()
    if (status !== 'waiting') say(status === 'matched' ? 'Recorded and matched to the bank entry' : 'Recorded')
    if (status === 'waiting') say('Saved as waiting: no matching card entry yet. Choose an account to record it as a new expense, or import the statement first.')
  }
  const values = { ...fields, itemText: type === 'receipt' ? (fields.items ?? []).map((i: any) => `${i.name} ${(i.amount / 100).toFixed(2)}`).join('\n') : undefined }
  const keys = Object.keys(fields).filter((k) => k !== 'items')
  return (
    <Sheet title={open.doc.name} onClose={onClose}>
      <div className="filters">{select('What is this?', type, (t) => changeType(t as DocType), Object.entries(DOC_TYPES))}</div>
      {open.x.note && <p className="warn">{open.x.note}</p>}
      {isSheet ? (open.x.kind === 'sheet' || open.x.kind === 'text' ? <ImportPanel open={{ ...open, doc: { ...open.doc, type } }} onDone={onClose} sortNext={sortNext} /> : <p className="error">Only CSV and Excel exports can be imported as transactions.</p>) : (
        <>
          {!!missingFields(type, fields).length && <p className="warn">Could not read: {missingFields(type, fields).map((k) => FIELD_LABELS[k] ?? k).join(', ')}. Type them in from the document.</p>}
          <div className="review">
            <div className="preview">{open.x.pages.length ? open.x.pages.map((p, i) => <img key={i} src={p.toDataURL('image/jpeg', 0.6)} alt={`Page ${i + 1}`} />) : <pre>{open.x.text.slice(0, 5000)}</pre>}</div>
            <div>
              <div className="filters">
                {['bankStatement', 'cardStatement', 'loan', 'retirement'].includes(type) && select('Account', accountId, setAccount, accounts.map((a) => [a.id, a.name]))}
                {type === 'paystub' && select('Job', jobId, setJob, list(db, 'jobs').map((j) => [j.id, j.employer]))}
                {['receipt', 'paystub', 'bill', 'medical', 'insurance'].includes(type) && select(matches.length ? 'Matching bank entry' : 'No matching entry found', chosen, setTxn, matches.map((t: Txn) => [t.id, `${dateText(t.date)} ${t.description}`]))}
                {type === 'receipt' && !chosen && select('Or record as new expense from', accountId, setAccount, list(db, 'accounts').filter((a) => a.kind === 'asset' || a.kind === 'liability').map((a) => [a.id, a.name]))}
                {['bill', 'medical', 'insurance'].includes(type) && select('Scheduled bill', scheduleId, setSchedule, list(db, 'schedules').map((s) => [s.id, s.name]))}
              </div>
              <Form key={type} fields={[...keys.map(fieldSpec)]} value={values} submit="Confirm and record" onSave={(v) => record({ ...v, itemText: values.itemText === undefined ? undefined : (document.getElementById('items') as HTMLTextAreaElement)?.value })}>
                {type === 'receipt' && <label><span>Items, one per line: name then price</span><textarea id="items" rows={6} defaultValue={values.itemText} /></label>}
              </Form>
              {!keys.length && <p className="muted">This kind of document is filed for reference.</p>}
              <button className="quiet" onClick={() => run(async () => { await store.apply([{ c: 'documents', id: open.doc.id, v: { ...db.documents.get(open.doc.id), ...open.doc, type, status: 'processed', fields: {} } }], 'File document'); onClose() }, 'Filed without recording figures')}>File for reference only</button>
            </div>
          </div>
        </>)}
    </Sheet>
  )
}

export default function Documents() {
  const { db, store, today, canEdit, api, demo, run, say } = useApp()
  const [tab, setTab] = useState('Inbox')
  const [open, setOpen] = useState<Open | null>(null)
  const [sorting, setSorting] = useState(false)
  const [busy, setBusy] = useState('')
  const [redact, setRedact] = useState(true)
  const [pendingUpload, setPending] = useState<{ file: File; safe: File; url: string; docId: string } | null>(null)
  const [drive, setDrive] = useState<any[]>([])
  const [q, setQ] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const docs = list(db, 'documents').sort((a, b) => String(b.addedAt).localeCompare(a.addedAt))
  const terms = setting<string>(db, 'redactTerms', '').split(',').map((s) => s.trim()).filter(Boolean)
  const save = (doc: Rec) => store.apply([{ c: 'documents', id: doc.id, v: doc }], 'Document', false)

  useEffect(() => { if (api?.session) api.call('docs.list').then((r) => setDrive(r.files)).catch(() => {}) }, [api])

  async function read(file: File, existing?: Rec): Promise<Rec | null> {
    const hash = await sha(file)
    const same = docs.find((d) => d.hash === hash && d.id !== existing?.id && d.status !== 'reversed')
    if (same && !existing && ['review', 'failed', 'unsupported'].includes(same.status)) return read(file, same)
    if (same) { say(`${file.name} is a copy of ${same.name}; skipped.`); return null }
    const id = existing?.id ?? uid()
    const base: Rec = { ...existing, id, name: redactText(file.name, terms), hash, addedAt: existing?.addedAt ?? new Date().toISOString(), size: file.size }
    try {
      const x = await extractFile(file, file.name, (s) => setBusy(`${file.name}: ${s}`))
      // A spreadsheet is recognised by what it holds, whatever its name ends with.
      const found = classify(x.text, x.kind === 'sheet' && !/\.(csv|xlsx)$/i.test(file.name) ? `${file.name}.csv` : file.name)
      held.set(id, { x, file })
      const fields = found.type === 'transactions' || found.type === 'other' ? {} : extract(found.type, x.text)
      const doc = { ...base, type: found.type, evidence: `${found.hits} of ${found.of} markers`, fields: JSON.parse(redactText(JSON.stringify(fields))), status: 'review', error: '', sensitive: findSensitive(x.text).length }
      await save(doc)
      return doc
    } catch (e: any) {
      const doc = { ...base, type: 'other', status: /not supported|cannot be read/.test(e.message) ? 'unsupported' : 'failed', error: e.message, fields: {} }
      await save(doc)
      return doc
    }
  }

  const ingest = (files: File[]) => run(async () => {
    try {
      let last: Rec | null = null
      for (const file of files.slice(0, 50)) {
        setBusy(`Reading ${file.name}`)
        const doc = await read(file)
        last = doc ?? last
        if (doc && api?.session && doc.status === 'review') {
          if (!redact) await api.call('docs.upload', { name: doc.name, mime: file.type || 'application/octet-stream', base64: await toBase64(file) }).then((r) => save({ ...doc, _rev: store.db.documents.get(doc.id)?._rev, driveId: r.file.docId }))
          else {
            // Nothing leaves this device until the redacted copy is approved.
            const safe = await redactedCopy(held.get(doc.id)!.x, doc.name, terms, redactText)
            setPending({ file, safe, url: URL.createObjectURL(safe), docId: doc.id })
            if (files.length > 1) say('Approve each redacted copy before the next upload. Other files were read but not uploaded.')
            break
          }
        }
      }
      if (files.length === 1 && last && held.has(last.id) && !(api?.session && redact)) setOpen({ doc: last, x: held.get(last.id)!.x })
    } finally { setBusy('') }
  })

  const openDoc = (d: Rec) => run(async () => {
    if (!held.has(d.id)) {
      if (!d.driveId || !api?.session) throw new Error('The original is not on this device. Add the file again to review it.')
      setBusy('Fetching from Drive')
      try { const got = await api.call('docs.get', { docId: d.driveId }); await read(fromBase64(got.base64, got.name, got.mime), d) } finally { setBusy('') }
    }
    const fresh = store.db.documents.get(d.id)!
    if (held.has(d.id)) setOpen({ doc: fresh, x: held.get(d.id)!.x })
    else throw new Error(fresh.error || 'This file could not be read')
  })

  const scan = () => run(async () => {
    setBusy('Looking in the Drive Inbox')
    try {
      const r = await api!.call('docs.scan')
      setDrive(r.files)
      const known = new Set(list(store.db, 'documents').map((d) => d.driveId))
      for (const f of r.files.filter((f: any) => !known.has(f.docId) && f.folder === '01 - Inbox')) await save({ id: uid(), driveId: f.docId, name: f.name, type: 'other', status: 'pending', addedAt: f.added, size: f.size, fields: {} })
    } finally { setBusy('') }
  }, 'Inbox checked')

  const processAll = () => run(async () => {
    try {
      for (const d of list(store.db, 'documents').filter((x) => x.status === 'pending' && x.driveId)) {
        setBusy(`Reading ${d.name}`)
        const got = await api!.call('docs.get', { docId: d.driveId })
        const done = await read(fromBase64(got.base64, got.name, got.mime), d)
        if (!done) await save({ ...store.db.documents.get(d.id)!, status: 'duplicate' })
      }
    } finally { setBusy('') }
  }, 'Pending documents read')

  const file = async (d: Rec) => { if (d.driveId && api?.session) await api.call('docs.move', { docId: d.driveId, folder: FOLDER_FOR[d.type as DocType] }) }
  const filed = useRef(new Set<string>())
  useEffect(() => {
    for (const d of docs) if (['processed', 'matched'].includes(d.status) && d.driveId && api?.session && canEdit && !filed.current.has(d.id) && drive.find((f) => f.docId === d.driveId)?.folder === '01 - Inbox') { filed.current.add(d.id); void file(d).catch(() => filed.current.delete(d.id)) }
  }, [docs, drive])

  const reverse = (d: Rec) => confirm(`Undo everything recorded from "${d.name}"?`) && run(() => store.apply(d.batchId ? reverseOps(db, d.batchId) : reverseDocument(db, d.id), 'Reverse import'), 'Reversed')
  const clearable = Math.max(imports(db).filter((b) => b.reversed).length, reversedDocs(db).length)
  // Only for files with nothing recorded from them; anything recorded is reversed first.
  const remove = (d: Rec) => confirm(`Remove "${d.name}" from the list? Nothing recorded changes${d.driveId ? ', and the file stays in your Drive' : ''}.`) && run(async () => {
    // Out of the Inbox, or the next check would list it again. Nothing is deleted.
    if (d.driveId && api?.session) await api.call('docs.move', { docId: d.driveId, folder: 'Other' })
    await store.apply([{ c: 'documents', id: d.id, v: null }], 'Remove document')
  }, 'Removed')
  const count = (...s: string[]) => docs.filter((d) => s.includes(d.status)).length
  const cover = coverage(db, today)
  const shown = docs.filter((d) => (tab === 'Inbox' ? ['review', 'pending', 'waiting', 'failed', 'unsupported'].includes(d.status) : true) && (!q || `${d.name} ${DOC_TYPES[d.type as DocType]} ${d.fields?.merchant ?? ''}`.toLowerCase().includes(q.toLowerCase())))
  const missing = cover.reduce((n, c) => n + c.missing.filter((m) => m < today.slice(0, 7)).length, 0)
  return (
    <>
      <div className="stats">{([['To review', count('review', 'waiting')], ['Waiting to be read', count('pending')], ['Could not read', count('failed', 'unsupported')], ['Missing statement months', missing]] as const).filter(([, n]) => n > 0).map(([label, n]) => <Stat key={label} label={label} value={n} />)}</div>
      {canEdit && <Card title="Add documents">
        <div className="drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void ingest([...e.dataTransfer.files]) }}>
          <p>Drop statements, paystubs, receipts or bills here.</p>
          <div className="row">
            <button onClick={() => input.current?.click()}>Choose files</button>
            <button className="quiet" onClick={() => camera.current?.click()}>Photograph a receipt</button>
            {api?.session && <button className="quiet" onClick={scan}>Check Drive Inbox</button>}
            {!!count('pending') && api?.session && <button className="quiet" onClick={processAll}>Read {count('pending')} waiting</button>}
          </div>
          <input ref={input} type="file" multiple hidden onChange={(e) => { void ingest([...(e.target.files ?? [])]); e.target.value = '' }} />
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void ingest([...(e.target.files ?? [])]); e.target.value = '' }} />
          {api?.session && <label className="check"><input type="checkbox" checked={redact} onChange={(e) => setRedact(e.target.checked)} />Black out private numbers before the copy goes to Drive</label>}
          <p className="muted">{demo ? 'Sample mode: files are read on this device and not uploaded anywhere.' : 'Files are read on this device. A file you drop into Drive yourself is already stored by Google as it is; redact it first.'}</p>
          {busy && <p role="status" className="busy">{busy}…</p>}
        </div>
      </Card>}
      <Tabs tabs={['Inbox', 'History']} value={tab} onChange={setTab} />
      {<Card title={tab === 'Inbox' ? 'Needs you' : 'Documents'} aside={<input type="search" placeholder="Search" aria-label="Search documents" value={q} onChange={(e) => setQ(e.target.value)} />}>
        <Table rows={shown} keyOf={(d) => d.id} empty={tab === 'Inbox' ? 'Nothing waiting. Recorded documents are under History.' : 'No documents yet.'}
          columns={[{ head: 'Added', cell: (d) => dateText(String(d.addedAt).slice(0, 10)), sort: (d) => d.addedAt }, { head: 'Name', cell: (d) => d.name, sort: (d) => d.name }, { head: 'Type', cell: (d) => DOC_TYPES[d.type as DocType] }, { head: 'Status', cell: (d) => <span className={['failed', 'unsupported'].includes(d.status) ? 'bad' : ['review', 'waiting', 'pending'].includes(d.status) ? 'warn' : ''}>{d.status}{d.error ? `: ${d.error}` : ''}</span> },
            { head: '', cell: (d) => canEdit && <span className="row">{!['processed', 'matched', 'reversed', 'duplicate'].includes(d.status) && <button className="quiet" onClick={() => openDoc(d)}>Review</button>}{['processed', 'matched'].includes(d.status) && <button className="quiet" onClick={() => reverse(d)}>Reverse</button>}{d.status === 'reversed' && <button className="quiet" onClick={() => openDoc(d)}>Reprocess</button>}{d.driveId && api?.session && <button className="quiet" onClick={() => run(async () => { const g = await api.call('docs.get', { docId: d.driveId }); const url = URL.createObjectURL(fromBase64(g.base64, g.name, g.mime)); Object.assign(document.createElement('a'), { href: url, download: g.name }).click(); setTimeout(() => URL.revokeObjectURL(url), 1000) })}>Original</button>}{!['processed', 'matched'].includes(d.status) && <button className="quiet" onClick={() => remove(d)}>Remove</button>}</span> }]} />
      </Card>}
      {tab === 'History' && canEdit && !!clearable && <div className="row">
        <button className="quiet" onClick={() => confirm('Remove all reversed imports from these lists? Your entries and the files in Drive are not touched.') && run(() => store.applyAll(clearReversedOps(store.db), 'Clear reversed imports'), 'Removed')}>Remove reversed imports ({clearable})</button>
      </div>}
      {tab === 'History' && <Fold title="Import history"><Card>
        <Table rows={imports(db).sort((a, b) => String(b.date).localeCompare(a.date))} keyOf={(b) => b.id} empty="No statement imports yet."
          columns={[{ head: 'Imported', cell: (b) => dateText(b.date) }, { head: 'File', cell: (b) => b.fileName }, { head: 'Account', cell: (b) => db.accounts.get(b.accountId)?.name }, { head: 'Covers', cell: (b) => `${dateText(b.from)} to ${dateText(b.to)}` }, { head: 'Added', num: true, cell: (b) => `${b.added} (${b.duplicates} skipped, ${b.rejected} rejected)` },
            { head: '', cell: (b) => (b.reversed ? 'Reversed' : canEdit && <button className="quiet" onClick={() => confirm('Remove the transactions this import added?') && run(() => store.apply(reverseOps(db, b.id), 'Reverse import'), 'Import reversed')}>Reverse</button>) }]} />
      </Card></Fold>}
      {tab === 'History' && <Fold title="Which months are on record"><Card>
        {cover.length ? <div className="scroll"><table className="coverage"><thead><tr><th>Account</th>{cover[0].months.map((m) => <th key={m.month} title={monthName(m.month)}>{m.month.slice(5)}</th>)}</tr></thead>
          <tbody>{cover.map((c) => <tr key={c.account.id}><th>{c.account.name}</th>{c.months.map((m) => <td key={m.month} className={m.has ? 'good' : m.expected && m.month < today.slice(0, 7) ? 'bad' : 'muted'}>{m.has ? '✓' : m.expected && m.month < today.slice(0, 7) ? '✗' : '·'}</td>)}</tr>)}</tbody></table></div> : <Empty>Add a bank or card account first.</Empty>}
      </Card></Fold>}
      {open && <Review open={open} onClose={() => setOpen(null)} sortNext={() => setSorting(true)} />}
      {sorting && <SortSheet onClose={() => setSorting(false)} />}
      {pendingUpload && api && <Sheet title="Check the redacted copy" onClose={() => { URL.revokeObjectURL(pendingUpload.url); setPending(null) }}>
        <p>This is exactly what will be stored in Drive. The original stays on this device.</p>
        {pendingUpload.safe.type.startsWith('image') ? <img className="wideimg" src={pendingUpload.url} alt="Redacted copy" /> : null}
        {!pendingUpload.safe.type.startsWith('image') && <TextPreview file={pendingUpload.safe} />}
        <div className="row"><button onClick={() => run(async () => { const r = await api.call('docs.upload', { name: pendingUpload.safe.name, mime: pendingUpload.safe.type, base64: await toBase64(pendingUpload.safe) }); const d = store.db.documents.get(pendingUpload.docId)!; await save({ ...d, driveId: r.file.docId }); setPending(null); setOpen({ doc: store.db.documents.get(d.id)!, x: held.get(d.id)!.x }) }, 'Redacted copy stored')}>Looks right, store it</button>
          <button className="quiet" onClick={() => { const id = pendingUpload.docId; setPending(null); setOpen({ doc: store.db.documents.get(id)!, x: held.get(id)!.x }) }}>Do not upload</button></div>
      </Sheet>}
    </>
  )
}

function TextPreview({ file }: { file: File }) {
  const [text, setText] = useState('')
  useEffect(() => { void file.text().then(setText) }, [file])
  return <pre className="preview">{text.slice(0, 8000)}</pre>
}

export function Rules() {
  const { db, store, canEdit, run } = useApp()
  const [editing, setEditing] = useState<Rule | null>(null)
  const unchanged = () => assertUnchanged(store.db, 'rules', editing!.id, editing!._rev)
  const categories = [...byName(list(db, 'accounts')).filter(isCategory).map((a): [string, string] => [a.id, a.name]),
    ...byName(list(db, 'accounts')).filter((a) => a.kind === 'liability' && !a.closed).map((a): [string, string] => [a.id, `Payment to ${a.name}`])]
  const rows = ranked(db)
  return (
    <>
      <Card title="Learned and written rules" aside={canEdit && <button onClick={() => setEditing({ id: uid(), contains: '', categoryId: categories[0][0], priority: 1, enabled: true, source: 'manual' })}>Add</button>}>
        <p className="muted">The highest priority wins, then the most specific. A category you set by hand is never replaced.</p>
        <Table rows={rows} keyOf={(r) => r.id} onRow={canEdit ? setEditing : undefined} empty="Correct a transaction's category and choose to remember it."
          columns={[{ head: 'Contains', cell: (r) => r.contains }, { head: 'Becomes', cell: (r) => db.accounts.get(r.categoryId ?? '')?.name }, { head: 'Source', cell: (r) => r.source }, { head: 'Matches', num: true, cell: (r) => list(db, 'txns').filter((t) => preview(db, { ...r, categoryId: undefined, merchant: '\u0000' }).some((x) => x.before.id === t.id)).length }, { head: 'State', cell: (r) => <>{r.enabled ? 'On' : 'Off'}{conflicts(db, r).length ? <span className="warn"> ● conflicts</span> : ''}</> }]} />
      </Card>
      {editing && <Sheet title="Rule" onClose={() => setEditing(null)}>
        <p className="muted">Would change {preview(db, editing).length} existing entries if applied to history.</p>
        <Form fields={[{ k: 'contains', label: 'Description contains' }, { k: 'categoryId', label: 'Category or loan paid', type: 'select', options: categories }, { k: 'merchant', label: 'Rename payee to', optional: true }, { k: 'accountId', label: 'Only in account', type: 'select', options: [['', 'Any'], ...list(db, 'accounts').filter((a) => a.kind === 'asset' || a.kind === 'liability').map((a): [string, string] => [a.id, a.name])] }, { k: 'min', label: 'Amount at least', type: 'money', optional: true }, { k: 'max', label: 'Amount at most', type: 'money', optional: true }, { k: 'projectId', label: 'Assign to project', type: 'select', options: [['', 'None'], ...list(db, 'projects').map((p): [string, string] => [p.id, p.name])] }, { k: 'priority', label: 'Priority', type: 'int', zero: true }, { k: 'enabled', label: 'On', type: 'check' }, { k: 'history', label: 'Also apply to earlier entries now', type: 'check' }]}
          value={editing} onSave={async ({ history, ...r }) => { unchanged(); const rule = { ...r, id: db.rules.has(r.id) ? r.id : safeId(r.id) }; await store.apply([{ c: 'rules', id: rule.id, v: rule }, ...(history ? ruleOps(db, rule) : [])], 'Save rule'); setEditing(null) }}
          onDelete={db.rules.has(editing.id) ? async () => { unchanged(); await store.apply([{ c: 'rules', id: editing.id, v: null }], 'Delete rule'); setEditing(null) } : undefined} />
      </Sheet>}
    </>
  )
}
