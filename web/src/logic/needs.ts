// What "Needs you" says in a few words, and the one place each thing is fixed.
// The full explanation stays with the insight.
import type { Insight } from './insights.ts'

export type Need = { title: string; button: string; to: string }

const BILLS = 'money?tab=Income and bills', PAY = BILLS, BUDGET = 'money?tab=Budget', GOALS = 'plan?tab=Goals and debt', TAXES = 'plan?tab=Taxes'
const after = (text: string, prefix: string) => text.slice(prefix.length)

/** Missing information, by the words the engine uses for it. */
function gap(text: string): Need {
  if (text.includes('take-home')) return { title: 'Your regular pay is missing', button: 'Add pay', to: PAY }
  if (text.includes('spending')) return { title: 'Usual spending is missing', button: 'Set spending', to: BUDGET }
  if (text.includes('bills')) return { title: 'No bills entered', button: 'Add bills', to: BILLS }
  if (text.includes('terms')) return { title: 'A debt has no rate or payment', button: 'Enter terms', to: GOALS }
  if (text.includes('values')) return { title: 'Some values are old', button: 'Update', to: 'wealth' }
  if (text.includes('filing status')) return { title: 'Choose your tax filing status', button: 'Choose', to: TAXES }
  if (text.startsWith('Tax')) return { title: 'Tax forecast is incomplete', button: 'Open taxes', to: TAXES }
  return { title: text, button: 'Open', to: 'plan' }
}

export function need(i: Insight): Need {
  const is = (prefix: string) => i.id === prefix || i.id.startsWith(`${prefix}-`)
  const txns = i.txnIds?.length ? `money?ids=${i.txnIds.slice(0, 40).join(',')}` : 'money'
  const say = (title: string, button: string, to: string) => ({ title, button, to })
  if (is('data')) return gap(after(i.id, 'data-'))
  if (is('change') || is('trend') || is('swap') || is('drift') || is('irregular') || is('concentration-merchant') || is('lifestyle-inflation') || is('intent')) return say(i.title, 'Look', txns)
  if (is('dependency') || is('independent') || is('extrapay')) return say(i.title, 'Look', PAY)
  if (is('tax-short')) return say('Tax reserve is short', 'Open taxes', TAXES)
  if (is('jobend')) return say(i.title, 'Test it', 'plan?tab=What if')
  if (is('upcoming') || is('near-goal')) return say(i.title, 'Open goals', GOALS)
  if (is('unclassified')) return say(i.title, 'Name them', 'review')
  if (is('partial')) return say(i.title, 'Documents', 'documents')
  if (is('cash-shortfall')) return say(i.title, 'See forecast', BILLS)
  if (is('safe-to-spend')) return say('Not enough cash before next pay', 'See bills', BILLS)
  if (is('monthly-shortfall')) return say('Pay does not cover the month', 'See budget', BUDGET)
  if (is('overdue')) return say(i.title.replace('scheduled payment(s) look', 'payment(s)'), 'See bills', BILLS)
  if (is('tax-unfunded')) return say('Tax bill not fully set aside', 'Open taxes', TAXES)
  if (is('safe-harbor')) return say('Tax withholding is too low', 'Open taxes', TAXES)
  if (is('limit') || is('near')) return say(i.title, 'Check limit', TAXES)
  if (is('match')) return say('Employer match going unclaimed', 'Open pay', PAY)
  if (is('deadline')) return say('A promotional rate will run out', 'Open debts', GOALS)
  if (is('deficit')) return say(i.title, 'Open goals', GOALS)
  if (is('subs')) return say(i.title, 'Open subscriptions', 'money?tab=Subscriptions')
  if (is('buffer')) return say('Emergency money is thin', 'Open goals', GOALS)
  if (is('goal')) return say(i.title, 'Open goals', GOALS)
  if (is('strategy')) return say('A cheaper payoff order exists', 'Compare', GOALS)
  if (is('allocation')) return say(i.title, 'Try it', 'plan?tab=What if')
  if (is('concentration')) return say(i.title, 'Open wealth', 'wealth')
  if (is('creep')) return say(i.title, 'See entries', txns)
  if (is('odd')) return say(`Unusual: ${i.title.replace(/ on \d{4}-\d{2}-\d{2}$/, '')}`, 'See entry', txns)
  if (is('price')) return say(i.title.replace(' costs more than last time', ' went up'), 'See charges', txns)
  if (is('dup')) return say(i.title.replace('Possible double charge', 'Charged twice?'), 'Compare', txns)
  if (is('spend')) return say(i.title, 'See payments', txns)
  if (is('uncategorised')) return say(i.title.replace('recent transactions have no category', 'entries need a category'), 'Name them', 'review')
  if (is('gap') || is('review')) return say(i.title, 'Documents', 'documents')
  if (is('zero')) return say(i.title, 'Check', 'plan')
  if (is('diff')) return say(i.title, 'Fix', 'documents')
  return say(i.title, 'Open', i.go === 'documents' ? 'documents' : 'money')
}
