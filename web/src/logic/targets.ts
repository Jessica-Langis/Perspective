// Monthly targets. One applies from its month until a later one replaces it.
import { list, type DB, type Op, type Rec } from '../data/model.ts'

export const targetNow = (db: DB, categoryId: string, month: string): Rec | undefined =>
  list(db, 'targets').filter((t) => t.categoryId === categoryId && t.fromMonth <= month).sort((a, b) => b.fromMonth.localeCompare(a.fromMonth))[0]

/** Only what was typed and differs; a blank (null) is left alone. */
export function targetOps(db: DB, amounts: Record<string, number | null>, month: string): Op[] {
  return Object.entries(amounts).flatMap(([categoryId, amount]): Op[] => {
    const before = targetNow(db, categoryId, month)
    if (amount === null || before?.amount === amount || (!before && !amount)) return []
    const id = `${categoryId}|${month}`
    return [{ c: 'targets', id, v: { id, categoryId, fromMonth: month, amount, strict: !!before?.strict, carryover: !!before?.carryover } }]
  })
}
