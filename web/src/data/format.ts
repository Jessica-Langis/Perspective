export const money = (c: number | null | undefined, cents = false) =>
  c === null || c === undefined ? 'Unknown'
    : (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 })
export const pct = (bp: number | null | undefined) => (bp === null || bp === undefined ? 'Unknown' : `${(bp / 100).toFixed(bp % 100 ? 1 : 0)}%`)
export const todayText = () => new Date().toLocaleDateString('en-CA')
/** "Tue, Jan 5", with the year only when it is not this one. A month alone reads "May 2028". */
export function dateText(d: string | null | undefined, today = new Date().toLocaleDateString('en-CA')) {
  if (!d) return '—'
  const month = /^\d{4}-\d{2}$/.test(d)
  if (!month && !/^\d{4}-\d{2}-\d{2}/.test(d)) return d
  const t = new Date(`${d.slice(0, 10)}${month ? '-01' : ''}T12:00:00`)
  return t.toLocaleDateString('en-US', month ? { month: 'short', year: 'numeric' } : { weekday: 'short', month: 'short', day: 'numeric', ...(d.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) })
}
/** The same, for dates written inside a sentence. Stored text and signatures are not changed. */
export const friendlyDates = (text: string, today?: string) =>
  text.replace(/(?<![\w-])\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?(?![\w-])/g, (d) => dateText(d, today))
export const monthName = (m: string) => new Date(`${m}-01T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
export const addDays = (d: string, n: number) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10) }
export const addMonths = (m: string, n: number) => { const [y, mo] = m.split('-').map(Number); const i = y * 12 + mo - 1 + n; return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}` }
export const dayGap = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000)

/** CSV that a spreadsheet will not execute. */
export function toCsv(rows: (string | number)[][]) {
  return rows.map((r) => r.map((v) => {
    let s = String(v ?? '')
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }).join(',')).join('\n')
}

export function download(name: string, data: BlobPart, type = 'text/csv') {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([data], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

/** A moment as people here write it: this device's time, 12-hour clock. */
export const whenText = (d: Date) => d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })

const REASONS: Record<string, string> = { manual: 'made by you', daily: 'automatic', 'before-restore': 'before a restore' }

/** A Drive backup file name in plain words; both the old and the newer naming. */
export function backupText(name: string) {
  const old = name.match(/^backup-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-\d{3}Z-([\w-]+)\.json$/)
  const now = name.match(/^backup-(\d{4})-(\d\d)-(\d\d)_(\d\d?)-(\d\d)-\d\d(am|pm)_([\w-]+)\.json$/)
  if (old) return `${whenText(new Date(`${old[1]}T${old[2]}:${old[3]}:${old[4]}Z`))}, ${REASONS[old[5]] ?? old[5]}`
  if (now) return `${whenText(new Date(+now[1], +now[2] - 1, +now[3], (+now[4] % 12) + (now[6] === 'pm' ? 12 : 0), +now[5]))}, ${REASONS[now[7]] ?? now[7]}`
  return name
}
