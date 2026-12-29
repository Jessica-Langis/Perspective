import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { loadEngine, engine } from '../src/engine.ts'
import { demoOps } from '../src/data/demo.ts'
import { createStore, memoryBackend } from '../src/data/store.ts'
import { toWorld } from '../src/data/model.ts'
import { dateText } from '../src/data/format.ts'
import { templateScenario, type Answers } from '../src/logic/templates.ts'

beforeAll(() => loadEngine(readFileSync(new URL('../public/engine.wasm', import.meta.url))))

const answers: Answers = { name: '', date: '2026-12-28', amount: 500000, pay: 'cash', downPayment: 0, rateBp: 0, loanMonths: 60, jobId: '', jobName: '' }

describe('friendly dates', () => {
  it('names the day, and the year only when it is not this one', () => {
    expect(dateText('2027-01-05', '2027-01-01')).toBe('Tue, Jan 5')
    expect(dateText('2028-01-05', '2027-01-01')).toBe('Wed, Jan 5, 2028')
    expect(dateText('2028-05', '2027-01-01')).toBe('May 2028')
  })
  it('passes through what is not a date, and marks nothing as a dash', () => {
    expect(dateText('not yet', '2027-01-01')).toBe('not yet')
    expect(dateText(null, '2027-01-01')).toBe('—')
  })
})

describe('scenario templates', () => {
  it('turns the answers into one change each', () => {
    expect(templateScenario('buy', answers).changes[0]).toMatchObject({ kind: 'oneTime', amount: 500000, date: '2026-12-28' })
    expect(templateScenario('buy', { ...answers, pay: 'loan', downPayment: 100000, rateBp: 650 }).changes[0]).toMatchObject({ kind: 'financed', downPayment: 100000, rateBp: 650, loanMonths: 60 })
    expect(templateScenario('monthly', { ...answers, amount: 20000 }).changes[0]).toMatchObject({ kind: 'recurring', amount: 20000 })
    expect(templateScenario('job', { ...answers, jobId: 'j1', jobName: 'Weekend job' })).toMatchObject({ name: 'Without Weekend job', changes: [{ kind: 'endJob', jobId: 'j1', amount: 0 }] })
  })
  it('asks for what is missing', () => {
    expect(() => templateScenario('buy', { ...answers, amount: 0 })).toThrow('above zero')
    expect(() => templateScenario('buy', { ...answers, pay: 'loan', downPayment: 500000 })).toThrow('less than the price')
    expect(() => templateScenario('job', answers)).toThrow('Add a job')
  })
  it('is accepted by the calculation engine', async () => {
    const store = createStore(memoryBackend(demoOps('2026-12-28')))
    await store.load()
    const jobId = [...store.db.jobs.keys()][0]
    for (const s of [templateScenario('buy', answers), templateScenario('buy', { ...answers, pay: 'loan' }), templateScenario('job', { ...answers, jobId })]) {
      const [now, then] = engine('analyze', { ...toWorld(store.db, '2026-12-28', ''), scenarios: [{ id: 'x', ...s }] }).scenarios.results
      expect(then.horizons.find((h: any) => h.months === 12)).not.toEqual(now.horizons.find((h: any) => h.months === 12))
    }
  })
})
