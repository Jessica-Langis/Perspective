import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { money, dateText } from '../data/format.ts'

export const Card = ({ title, aside, children, className = '' }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`card ${className}`}>
    {title && <header className="card-head"><h2>{title}</h2>{aside && <div className="aside">{aside}</div>}</header>}
    {children}
  </section>
)

export const Stat = ({ label, value, note, tone }: { label: string; value: ReactNode; note?: ReactNode; tone?: 'good' | 'warn' | 'bad' }) => (
  <div className="stat"><span className="label">{label}</span><strong className={tone ?? ''}>{value}</strong>{note && <span className="note">{note}</span>}</div>
)

/** A section closed until wanted. Its contents are built on first opening and then kept. */
export function Fold({ title, open = false, children }: { title: string; open?: boolean; children: ReactNode }) {
  const [seen, setSeen] = useState(open)
  return <details className="fold" open={open} onToggle={(e) => { if (e.currentTarget.open) setSeen(true) }}><summary>{title}</summary>{(seen || open) && <div>{children}</div>}</details>
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>

export const Tabs = ({ tabs, value, onChange }: { tabs: string[]; value: string; onChange: (t: string) => void }) => (
  <div className="tabs" role="tablist">{tabs.map((t) => <button key={t} role="tab" aria-selected={t === value} onClick={() => onChange(t)}>{t}</button>)}</div>
)

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal() }, [])
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()} aria-label={title}>
      <header className="card-head"><h2>{title}</h2><button className="quiet" onClick={() => ref.current?.close()} aria-label="Close">✕</button></header>
      {children}
    </dialog>
  )
}

export type Column<T> = { head: string; cell: (r: T) => ReactNode; sort?: (r: T) => string | number; num?: boolean; hide?: boolean }

/** Sortable, paged table. On narrow screens each row becomes a small block. */
export function Table<T>({ rows, columns, keyOf, onRow, page = 50, empty = 'Nothing to show.' }: { rows: T[]; columns: Column<T>[]; keyOf: (r: T) => string; onRow?: (r: T) => void; page?: number; empty?: string }) {
  const [order, setOrder] = useState<{ i: number; dir: 1 | -1 } | null>(null)
  const [shown, setShown] = useState(page)
  const sorted = useMemo(() => {
    if (!order) return rows
    const by = columns[order.i].sort!
    return [...rows].sort((a, b) => { const x = by(a), y = by(b); return (x < y ? -1 : x > y ? 1 : 0) * order.dir })
  }, [rows, order, columns])
  if (!rows.length) return <Empty>{empty}</Empty>
  return (
    <>
      <div className="scroll">
        <table>
          <thead><tr>{columns.map((c, i) => <th key={c.head} className={`${c.num ? 'num' : ''} ${c.hide ? 'wide' : ''}`} aria-sort={order?.i === i ? (order.dir > 0 ? 'ascending' : 'descending') : undefined}>
            {c.sort ? <button className="sort" onClick={() => setOrder({ i, dir: order?.i === i ? (-order.dir as 1 | -1) : c.num ? -1 : 1 })}>{c.head}{order?.i === i ? (order.dir > 0 ? ' ↑' : ' ↓') : ''}</button> : c.head}</th>)}</tr></thead>
          <tbody>{sorted.slice(0, shown).map((r) => (
            <tr key={keyOf(r)} className={onRow ? 'clickable' : ''} tabIndex={onRow ? 0 : undefined} onClick={onRow ? () => onRow(r) : undefined} onKeyDown={onRow ? (e) => (e.key === 'Enter' ? onRow(r) : undefined) : undefined}>
              {columns.map((c) => <td key={c.head} data-label={c.head} className={`${c.num ? 'num' : ''} ${c.hide ? 'wide' : ''}`}>{c.cell(r)}</td>)}
            </tr>))}</tbody>
        </table>
      </div>
      {sorted.length > shown && <button className="quiet" onClick={() => setShown(shown + page * 4)}>Show more ({sorted.length - shown} left)</button>}
    </>
  )
}

/** Horizontal bars with the value written beside each, so colour is never the only signal. */
export function Bars({ items, format = (v: number) => money(v), onPick, picked }: { items: { key: string; value: number; mark?: number }[]; format?: (v: number) => string; onPick?: (k: string) => void; picked?: string[] }) {
  const max = Math.max(1, ...items.map((i) => Math.max(Math.abs(i.value), i.mark ?? 0)))
  if (!items.length) return <Empty>Nothing to chart.</Empty>
  return (
    <ul className="bars">{items.map((i) => (
      <li key={i.key}>
        <button disabled={!onPick} aria-pressed={picked?.includes(i.key)} onClick={() => onPick?.(i.key)}>
          <span className="name">{dateText(i.key)}</span><span className="value">{format(i.value)}</span>
          <span className="track"><span className={i.value < 0 ? 'fill neg' : 'fill'} style={{ width: `${(Math.abs(i.value) / max) * 100}%` }} />{i.mark ? <span className="mark" style={{ left: `${(i.mark / max) * 100}%` }} title={`Target ${format(i.mark)}`} /> : null}</span>
        </button>
      </li>))}</ul>
  )
}

export function LineChart({ series, labels, height = 180 }: { series: { name: string; points: number[] }[]; labels: string[]; height?: number }) {
  const all = series.flatMap((s) => s.points)
  if (all.length < 2) return <Empty>Not enough history to draw a line yet.</Empty>
  const lo = Math.min(0, ...all), hi = Math.max(1, ...all), W = 600
  const n = Math.max(...series.map((s) => s.points.length))
  const x = (i: number) => 4 + (i * (W - 8)) / Math.max(1, n - 1)
  const y = (v: number) => height - 6 - ((v - lo) * (height - 14)) / (hi - lo)
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" role="img" aria-label={series.map((s) => `${s.name}: from ${money(s.points[0])} to ${money(s.points.at(-1)!)}`).join('; ')}>
        <line x1="0" x2={W} y1={y(0)} y2={y(0)} className="zero" />
        {series.map((s, k) => <polyline key={s.name} className={`s${k}`} points={s.points.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />)}
      </svg>
      <figcaption><span>{dateText(labels[0])}</span><span className="legend">{series.map((s, k) => <span key={s.name} className={`s${k}`}>{s.name} {money(s.points.at(-1)!)}</span>)}</span><span>{dateText(labels.at(-1))}</span></figcaption>
    </figure>
  )
}

export type Field = {
  k: string; label: string; type?: 'text' | 'money' | 'percent' | 'number' | 'int' | 'date' | 'month' | 'select' | 'check'
  options?: [string, string][]; more?: { label: string; options: [string, string][] }; hint?: string; optional?: boolean; show?: (v: any) => boolean
  /** A blank number means none, not unknown. Without this or `optional`, a number must be typed. */
  zero?: boolean
}

const toText = (f: Field, v: any) => (v === null || v === undefined ? '' : f.type === 'money' || f.type === 'percent' ? String(v / 100) : String(v))

/** A number being typed, scaled; null until it reads as one. */
export function typed(s: string | undefined, scale = 1) {
  const clean = String(s ?? '').replace(/[$,%\s]/g, '')
  const n = Number(clean)
  return clean && Number.isFinite(n) ? Math.round(n * scale * 100) / 100 : null
}

const numeric = (f: Field) => f.type === 'money' || f.type === 'percent' || f.type === 'number' || f.type === 'int'

/** A refusal that belongs beside one box. */
export class FieldError extends Error {
  constructor(public k: string, message: string) { super(message) }
}

export function fromText(f: Field, s: string) {
  if (s.trim() === '') {
    if (!numeric(f)) return ''
    if (f.optional) return null
    if (f.zero) return 0
    throw new FieldError(f.k, `${f.label}: enter a number (0 if none)`)
  }
  if (f.type === 'money' || f.type === 'percent') {
    const n = Number(s.replace(/[$,%\s]/g, ''))
    if (!Number.isFinite(n)) throw new FieldError(f.k, `${f.label}: enter a number`)
    return Math.round(n * 100)
  }
  if (f.type === 'number') { const n = Number(s); if (!Number.isFinite(n)) throw new FieldError(f.k, `${f.label}: enter a number`); return n }
  if (f.type === 'int') { const n = Number(s); if (!Number.isInteger(n)) throw new FieldError(f.k, `${f.label}: enter a whole number`); return n }
  return s.trim()
}

export const toTextAll = (fields: Field[], value: any): Record<string, any> =>
  Object.fromEntries(fields.map((f) => [f.k, f.type === 'check' ? !!value?.[f.k] : toText(f, value?.[f.k]) || (f.type === 'select' ? f.options?.[0]?.[0] ?? '' : '')]))

/** What was typed, as stored values. A hidden field is never asked for. */
export const readAll = (fields: Field[], text: Record<string, any>): Record<string, any> =>
  Object.fromEntries(fields.map((f) => [f.k, f.type === 'check' ? text[f.k] : fromText(f.show && !f.show(text) ? { ...f, zero: true } : f, text[f.k])]))

export function Inputs({ fields, text, setText, before, bad }: { fields: Field[]; text: Record<string, any>; setText: (t: Record<string, any>) => void; before?: (k: string) => ReactNode; bad?: { k?: string; message: string } | null }) {
  return (
    <>
      {fields.filter((f) => !f.show || f.show(text)).map((f) => (
        <Fragment key={f.k}>
        {before?.(f.k)}
        <label className={f.type === 'check' ? 'check' : ''}>
          <span>{f.label}</span>
          {f.type === 'select' ? <select value={text[f.k]} onChange={(e) => setText({ ...text, [f.k]: e.target.value })}>{f.options!.map(([v, l]) => <option key={v} value={v}>{l}</option>)}{f.more && <optgroup label={f.more.label}>{f.more.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</optgroup>}</select>
            : f.type === 'check' ? <input type="checkbox" checked={text[f.k]} onChange={(e) => setText({ ...text, [f.k]: e.target.checked })} />
              : <input type={f.type === 'date' ? 'date' : f.type === 'month' ? 'month' : 'text'} inputMode={numeric(f) ? 'decimal' : undefined}
                value={text[f.k]} required={!f.optional && !numeric(f)} onChange={(e) => setText({ ...text, [f.k]: e.target.value })} />}
          {f.hint && <small>{f.hint}</small>}
          {bad?.k === f.k && <small className="error" role="alert">{bad.message}</small>}
        </label>
        </Fragment>))}
    </>
  )
}

/** A form from field descriptions. Money is typed in dollars and kept in cents. */
export function Form({ fields, value, onSave, onDelete, submit = 'Save', preview, previewBefore, children }: { fields: Field[]; value: any; onSave: (v: any) => void | Promise<void>; onDelete?: () => void | Promise<void>; submit?: string; preview?: (text: any) => ReactNode; previewBefore?: string; children?: ReactNode }) {
  const [text, setText] = useState<Record<string, any>>(() => toTextAll(fields, value))
  const [error, setError] = useState<{ k?: string; message: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const act = async (fn: () => void | Promise<void>) => {
    setError(null); setBusy(true)
    try { await fn() } catch (e: any) { setError({ k: e.k, message: e.message }) } finally { setBusy(false) }
  }
  return (
    <form className="form" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; void act(async () => { await onSave({ ...value, ...readAll(fields, text) }); form.removeAttribute('data-dirty') }) }}>
      <Inputs fields={fields} text={text} setText={(t) => { setError(null); setText(t) }} bad={error} before={(k) => preview && k === previewBefore && <div className="wide-row">{preview(text)}</div>} />
      {children}
      {preview && !previewBefore && <div className="wide-row">{preview(text)}</div>}
      {error && !fields.some((f) => f.k === error.k) && <p className="error" role="alert">{error.message}</p>}
      <div className="row">
        <button type="submit" disabled={busy}>{submit}</button>
        {onDelete && <button type="button" className="danger" disabled={busy} onClick={() => confirm('Delete this record?') && void act(onDelete)}>Delete</button>}
      </div>
    </form>
  )
}
