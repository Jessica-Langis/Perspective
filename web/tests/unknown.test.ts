// An empty household is told nothing is fine (AUDIT_2026-12-29, N8).
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { engine, loadEngine } from '../src/engine.ts'
import { emptyDB, toWorld, DEFAULT_ACCOUNTS } from '../src/data/model.ts'
import { conditions } from '../src/logic/home.ts'

beforeAll(() => loadEngine(readFileSync(new URL('../public/engine.wasm', import.meta.url))))

describe('nothing entered', () => {
  it('meets no condition', () => {
    const db = emptyDB()
    for (const a of DEFAULT_ACCOUNTS) db.accounts.set(a.id, a)
    const a = engine('analyze', toWorld(db, '2026-12-29', '2026-12'))
    expect(conditions(db, a, String).map((c) => c[1])).toEqual([null, null, null, null, null])
  })
})
