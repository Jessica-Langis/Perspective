// Pay conversions. Money is integer cents; anything not yet entered is null, not zero.
export const PERIODS: Record<string, number> = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12, year: 1 }

export type Pay = { payBasis?: string; frequency?: string; annualSalary?: number | null; hourlyRate?: number | null; hoursPerWeek?: number | null; paidWeeks?: number | null; grossPerPay?: number | null }

/** Gross pay a year from whichever way the person knows it. */
export function annualGross(p: Pay): number | null {
  const ok = (...n: (number | null | undefined)[]) => n.every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)
  if (p.payBasis === 'salary') return ok(p.annualSalary) ? p.annualSalary! : null
  if (p.payBasis === 'hourly') return ok(p.hourlyRate, p.hoursPerWeek, p.paidWeeks) && p.hoursPerWeek! <= 168 && p.paidWeeks! <= 52 ? Math.round(p.hourlyRate! * p.hoursPerWeek! * p.paidWeeks!) : null
  const n = PERIODS[p.frequency ?? '']
  return n && ok(p.grossPerPay) ? p.grossPerPay! * n : null
}

export const perPeriod = (annual: number, frequency: string) => Math.round(annual / PERIODS[frequency])

/** A take-home figure given weekly, per paycheck or yearly, as a monthly average. */
export const monthlyFrom = (amount: number, per: string) => Math.round((amount * PERIODS[per]) / 12)

/** Phone number pads have no minus key: a debt is typed as the amount owed. */
export const openingBalance = (kind: string | undefined, amount: number, overdrawn?: boolean) =>
  kind === 'liability' || overdrawn ? 0 - Math.abs(amount) : amount

export type Change = { from: string; amount?: number | null; basis?: string; grossPerPay?: number; traditionalBp?: number; rothBp?: number; takeHomePerPay?: number | null }

/** A job record from what was typed: gross per pay, employer match and dated changes worked out. */
export function buildJob(v: any) {
  const annual = annualGross(v)
  if (annual === null) throw new Error(v.payBasis === 'hourly' ? 'Enter the hourly rate, hours a week and paid weeks (up to 52).' : 'Enter the pay amount.')
  const gross = (p: any, a: number) => (p.payBasis === 'paycheck' ? p.grossPerPay : perPeriod(a, p.frequency))
  const changes = ((v.changes ?? []) as Change[]).map((c) => {
    if (!c.from) throw new Error('Give each pay change a date.')
    // An amount typed in another way of stating pay keeps the figure worked out then.
    if (c.basis !== v.payBasis && c.grossPerPay) return { ...c, traditionalBp: v.traditionalBp ?? 0, rothBp: v.rothBp ?? 0 }
    const next = { ...v, annualSalary: c.amount, hourlyRate: c.amount, grossPerPay: c.amount }
    const yearly = annualGross(next)
    if (yearly === null) throw new Error(`Enter the new pay from ${c.from}.`)
    return { ...c, basis: v.payBasis, grossPerPay: gross(next, yearly), traditionalBp: v.traditionalBp ?? 0, rothBp: v.rothBp ?? 0, takeHomePerPay: c.takeHomePerPay ?? null }
  }).sort((a, b) => a.from.localeCompare(b.from))
  const matchTiers = [v.m1up ? { rateBp: v.m1rate, upToBp: v.m1up } : null, v.m2up ? { rateBp: v.m2rate, upToBp: v.m2up } : null].filter(Boolean)
  return { ...v, grossPerPay: gross(v, annual), endDate: v.endDate || null, hireDate: v.hireDate || null, changes, matchTiers }
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** The pay dates in one year, by the same rules as the engine. */
export function payDays(frequency: string, first: string, secondDay: number | null | undefined, year: number): string[] {
  const start = Date.parse(`${first}T00:00:00Z`)
  if (Number.isNaN(start)) return []
  const out: string[] = []
  if (frequency === 'weekly' || frequency === 'biweekly') {
    const step = (frequency === 'weekly' ? 7 : 14) * 86400000
    const from = Math.max(start, Date.UTC(year, 0, 1))
    for (let t = start + Math.ceil((from - start) / step) * step; t <= Date.UTC(year, 11, 31); t += step) out.push(iso(t))
    return out
  }
  const days = [Number(first.slice(8)), ...(frequency === 'semimonthly' ? [secondDay || 31] : [])]
  for (let month = 0; month < 12; month++) {
    const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
    out.push(...[...new Set(days.map((d) => Math.min(d, length)))].sort((a, b) => a - b).map((d) => iso(Date.UTC(year, month, d))).filter((d) => d >= first))
  }
  return out
}
