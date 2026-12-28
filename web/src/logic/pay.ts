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
