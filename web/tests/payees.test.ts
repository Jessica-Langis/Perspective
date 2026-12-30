import { describe, expect, it } from 'vitest'
import { DEFAULT_ACCOUNTS, emptyDB, type DB } from '../src/data/model.ts'
import { suggest } from '../src/logic/rules.ts'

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
      ['PROG DIRECT INS', 'insurance'], ['LES SCHWAB TIRES', 'transport'], ['CITY OF ANYTOWN', 'utilities'], ['CHEWY.COM', 'pets'], ['PETSMART 12', 'pets'], ['OAK ANIMAL HOSPITAL', 'pets']])
      expect(at(wording), wording).toBe(category)
  })

  it('treats a payment arriving on a card as a transfer, and leaves look-alikes', () => {
    expect(at('PAYMENT THANK YOU', 5000, 'card')).toBe('transfer')
    expect(at('CHARLES SCHWAB')).toBe('uncategorized-expense')
    expect(at('Discovery Museum')).toBe('uncategorized-expense')
    expect(at('Capital One Cafe', -500, 'card')).not.toBe('transfer')
  })
})
