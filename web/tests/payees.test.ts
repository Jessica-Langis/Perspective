import { describe, expect, it } from 'vitest'
import { DEFAULT_ACCOUNTS, emptyDB, type DB } from '../src/data/model.ts'
import { suggest } from '../src/logic/rules.ts'
import { autoCategory } from '../src/logic/sort.ts'

describe('the household payee list', () => {
  const db: DB = emptyDB()
  for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, a)
  db.accounts.set('chk', { id: 'chk', name: 'Checking', kind: 'asset', subtype: 'checking' } as any)
  db.accounts.set('card', { id: 'card', name: 'Card', kind: 'liability', subtype: 'creditCard' } as any)
  const at = (description: string, amount = -1000, accountId = 'chk') => suggest(db, { id: 'x', date: '2026-12-10', description, postings: [{ accountId, amount }] } as any).categoryId

  it('files each as asked', () => {
    for (const [wording, category] of [['Payment to Chase card ending 0000', 'transfer'], ['CAPITAL ONE MOBILE PMT', 'transfer'], ['DISCOVER E-PAYMENT', 'transfer'],
      ['STUDNTLOAN', 'student-loans'], ['ADVS ED SERV', 'student-loans'], ['SALLIE MAE', 'student-loans'], ['CHEFSTORE 55', 'groceries'], ["MARTIN'S FRESH MKT", 'groceries'],
      ['INSTACART', 'groceries'], ['WINCO FOODS', 'groceries'], ['IKEA', 'housing'], ['RUDIS', 'shopping'], ['THREDUP INC', 'shopping'], ['HONE HEALTH', 'health'],
      ['PROG DIRECT INS', 'transport'], ['LES SCHWAB TIRES', 'transport'], ['CITY OF ANYTOWN', 'housing'], ['CHEWY.COM', 'pets'], ['PETSMART 12', 'pets'], ['OAK ANIMAL HOSPITAL', 'pets']])
      expect(at(wording), wording).toBe(category)
  })

  it('treats a payment arriving on a card as a transfer, and leaves look-alikes', () => {
    expect(at('PAYMENT THANK YOU', 5000, 'card')).toBe('transfer')
    expect(at('CHARLES SCHWAB')).toBe('uncategorized-expense')
    expect(at('Discovery Museum')).not.toBe('transfer')
    expect(at('Capital One Cafe', -500, 'card')).not.toBe('transfer')
  })
})

describe('messy bank wording', () => {
  const db: DB = emptyDB()
  for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, a)
  db.accounts.set('chk', { id: 'chk', name: 'Checking', kind: 'asset', subtype: 'checking' } as any)
  const t = (id: string, description: string, category = 'uncategorized-expense') => ({ id, date: '2026-12-10', description, postings: [{ accountId: 'chk', amount: -500 }, { accountId: category, amount: 500 }] }) as any

  it('finds names with numbers and symbols stuck to them', () => {
    for (const [wording, category] of [['WINCO FOODS #12 ANYTOWN', 'groceries'], ['winco foods', 'groceries'], ['WinCo Foods', 'groceries'], ['POS DEBIT 1234WINCO FOODS', 'groceries'], ['WINCOFOODS123', 'groceries'], ['WIN CO FOODS', 'groceries'], ['SQ *SAFEWAY0042', 'groceries'],
      ['FRED-MEYER #5', 'groceries'], ['TST* BLUE DOOR', 'dining'], ['DUTCH BROS 22', 'dining'], ['MAVERIK #100', 'transport'], ['APPLE.COM/BILL', 'subscriptions'], ['MONTHLY SERVICE FEE', 'taxes']])
      expect(autoCategory(db, t('x', wording)), wording).toBe(category)
  })

  it('follows the same payee elsewhere, but not a way of paying', () => {
    for (const [i, d] of [['1', 'Zephyr Supply Northside'], ['2', 'Zephyr Supply Northside'], ['3', 'Venmo Sam'], ['4', 'Venmo Sam']]) db.txns.set(i, t(i, d, 'pets'))
    expect(autoCategory(db, t('x', 'Zephyr Supply Lakeside'))).toBe('pets')
    // One shared word is too little to go on.
    expect(autoCategory(db, t('x', 'Zephyr Depot Lakeside'))).toBe('')
    expect(autoCategory(db, t('x', 'Venmo Jordan'))).toBe('')
  })
})
