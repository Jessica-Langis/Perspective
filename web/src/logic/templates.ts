// Common "what if" questions, each answered with one scenario change.
export type Template = 'buy' | 'monthly' | 'job'
export type Answers = { name: string; date: string; amount: number; pay: 'cash' | 'loan'; downPayment: number; rateBp: number; loanMonths: number; jobId: string; jobName: string }

export function templateScenario(kind: Template, v: Answers) {
  const change = { label: '', date: v.date, end: '', amount: v.amount, savingsShareBp: null }
  const named = (name: string, c: object) => ({ name: (v.name || name).slice(0, 60), changes: [{ ...change, label: (v.name || name).slice(0, 60), ...c }], baseVersion: 0 })
  if (kind === 'job') {
    if (!v.jobId) throw new Error('Add a job first, under Money.')
    return named(`Without ${v.jobName}`, { kind: 'endJob', jobId: v.jobId, amount: 0 })
  }
  if (!(v.amount > 0)) throw new Error('Enter an amount above zero.')
  if (kind === 'monthly') return named('A new monthly cost', { kind: 'recurring' })
  if (v.pay === 'cash') return named('A purchase', { kind: 'oneTime' })
  if (!(v.downPayment < v.amount)) throw new Error('The down payment must be less than the price.')
  if (!(v.loanMonths > 0)) throw new Error('Enter the loan length in months.')
  return named('A purchase with a loan', { kind: 'financed', downPayment: v.downPayment, rateBp: v.rateBp, loanMonths: v.loanMonths })
}
