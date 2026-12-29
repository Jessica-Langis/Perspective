import { describe, expect, it, beforeEach } from 'vitest'
import { fakeGoogle } from './gas'

let g: ReturnType<typeof fakeGoogle>
let owner: string, editor: string, viewer: string
const rid = () => 'req-' + Math.random().toString(36).slice(2, 12)
const put = (session: string, id: string, v: object | null, rev = 0, c = 'accounts') =>
  g.post({ action: 'commit', session, requestId: rid(), ops: [{ c, id, v, rev }] })
const load = (session: string) => g.post({ action: 'load', session })

beforeEach(() => {
  g = fakeGoogle()
  g.context.setup()
  owner = g.signIn('owner@example.test').session
  editor = g.signIn('editor@example.test').session
  viewer = g.signIn('viewer@example.test').session
})

describe('who gets in', () => {
  it('refuses every protected action without a session', () => {
    for (const action of ['load', 'commit', 'docs.list', 'docs.get', 'docs.upload', 'backup.restore', 'status']) {
      expect(g.post({ action }).error).toBe('auth_required')
      expect(g.post({ action, session: 'a'.repeat(64), email: 'owner@example.test', role: 'owner' }).error).toBe('auth_required')
    }
    expect(g.context.doGet().text).toBe('{"app":"Perspective"}')
  })
  it('refuses an address that is not listed', () => {
    expect(g.signIn('stranger@example.test').error).toBe('not_allowed')
  })
  it.each([
    ['wrong audience', { aud: 'someone-else' }],
    ['wrong issuer', { iss: 'https://evil.example' }],
    ['expired', { exp: '1' }],
    ['unverified email', { email_verified: 'false' }],
    ['unknown nonce', { nonce: 'made-up' }],
  ])('refuses a token with %s', (_, claims) => {
    expect(g.signIn('owner@example.test', claims).error).toBe('denied')
  })
  it('refuses a forged or replayed token', () => {
    expect(g.post({ action: 'signIn', idToken: 'a.b.c' }).error).toBe('denied')
    const first = g.signIn('owner@example.test')
    expect(g.post({ action: 'signIn', idToken: first.idToken }).error).toBe('denied')
  })
  it('stops serving a removed address and an expired session at once', () => {
    expect(load(editor).tables).toBeTruthy()
    g.props.set('USERS', 'owner@example.test:owner')
    expect(load(editor).error).toBe('auth_required')
    const key = [...g.props.keys()].find((k) => k.startsWith('s_') && g.props.get(k)!.includes('owner@'))!
    g.props.set(key, JSON.stringify({ email: 'owner@example.test', expires: Date.now() - 1 }))
    expect(load(owner).error).toBe('auth_required')
  })
  it('limits sign-in attempts', () => {
    let last: any
    for (let i = 0; i < 25; i++) last = g.post({ action: 'signIn', idToken: 'a.b.c' + i })
    expect(last.error).toBe('slow_down')
  })
  it('enforces roles', () => {
    expect(put(viewer, 'a1', { name: 'X' }).error).toBe('forbidden')
    expect(g.post({ action: 'backup.restore', session: editor, name: 'x' }).error).toBe('forbidden')
    expect(g.post({ action: 'status', session: editor }).error).toBe('forbidden')
    expect(g.post({ action: 'status', session: owner }).triggers).toEqual(['scheduledScan', 'dailyBackup'])
  })
})

describe('storage', () => {
  it('saves, checks revisions and never overwrites a newer record', () => {
    const first = put(editor, 'a1', { name: 'Checking' })
    expect(first.revs['accounts/a1']).toBe(1)
    expect(put(editor, 'a1', { name: 'Stale' }, 0).error).toBe('conflict')
    expect(load(viewer).tables.accounts).toEqual([{ id: 'a1', _rev: 1, name: 'Checking' }])
  })
  it('applies a repeated request once', () => {
    const body = { action: 'commit', session: editor, requestId: 'same-request-1', ops: [{ c: 'accounts', id: 'a1', v: { name: 'A' }, rev: 0 }] }
    expect(g.post(body)).toEqual(g.post(body))
    expect(load(editor).revision).toBe(1)
  })
  it('refuses unknown tables, server tables, bad ids and oversized records', () => {
    for (const c of ['_files', '_journal', 'USERS', '__proto__']) expect(put(owner, 'x', { a: 1 }, 0, c).error).toBe('bad_request')
    expect(put(owner, '../x', { a: 1 }).error).toBe('bad_request')
    expect(put(owner, 'big', { a: 'x'.repeat(50000) }).error).toBe('record_too_large')
  })
  it('stores formula-like text as text', () => {
    put(editor, 'a1', { name: '=IMPORTXML("http://evil")' })
    const grid = [...g.books.values()].map((b) => b.get('accounts')).find(Boolean)!
    expect(grid[1][3]).toBe('\'=IMPORTXML("http://evil")')
    expect(grid[1][4]).toMatch(/^\{/)
  })
  it('finishes an interrupted change set before serving anything', () => {
    g.faults.failWritesTo = 'txns'
    const res = g.post({ action: 'commit', session: editor, requestId: rid(), ops: [
      { c: 'accounts', id: 'a1', v: { name: 'A' }, rev: 0 }, { c: 'txns', id: 't1', v: { description: 'T' }, rev: 0 }] })
    expect(res.error).toBe('server_error')
    expect(load(editor).error).toBe('server_error') // never shows half a change
    g.faults.failWritesTo = ''
    const after = load(editor)
    expect(after.tables.accounts).toHaveLength(1)
    expect(after.tables.txns).toHaveLength(1)
  })
})

describe('documents', () => {
  const b64 = Buffer.from('Date,Description,Amount\n').toString('base64')
  it('uploads once, reads back, moves only to known folders', () => {
    const up = g.post({ action: 'docs.upload', session: editor, name: 's.csv', mime: 'text/csv', base64: b64 })
    expect(up.duplicate).toBe(false)
    expect(up.file).not.toHaveProperty('fileId')
    expect(g.post({ action: 'docs.upload', session: editor, name: 'copy.csv', mime: 'text/csv', base64: b64 }).duplicate).toBe(true)
    expect(g.post({ action: 'docs.get', session: viewer, docId: up.file.docId }).base64).toBe(b64)
    expect(g.post({ action: 'docs.move', session: editor, docId: up.file.docId, folder: 'F1' }).error).toBe('bad_request')
    expect(g.post({ action: 'docs.move', session: editor, docId: up.file.docId, folder: 'Receipts' }).file.folder).toBe('Receipts')
  })
  it('cannot be made to read a file outside the app folders', () => {
    const outside = g.makeFile('family-hub.txt', Buffer.from('private'), 'text/plain')
    expect(g.post({ action: 'docs.get', session: owner, docId: outside.id }).error).toBe('not_found')
    expect(g.post({ action: 'docs.get', session: owner, fileId: outside.id }).error).toBe('not_found')
    const up = g.post({ action: 'docs.upload', session: editor, name: 'a.txt', mime: 'text/plain', base64: b64 })
    const mine = [...g.files.values()].find((f) => f.name === 'a.txt')
    mine.parent = undefined // moved away by hand
    expect(g.post({ action: 'docs.get', session: owner, docId: up.file.docId }).error).toBe('not_found')
  })
  it('discovers files dropped into the Inbox', () => {
    const inbox = JSON.parse(g.props.get('FOLDERS')!)['01 - Inbox']
    g.makeFile('dropped.pdf', Buffer.from('%PDF'), 'application/pdf', inbox)
    g.context.scheduledScan()
    expect(g.post({ action: 'docs.list', session: viewer }).files).toHaveLength(1)
  })
})

describe('backup and restore', () => {
  it('restores the saved state after a preview and confirmation, keeping a safety copy', () => {
    put(editor, 'a1', { name: 'Original' })
    const made = g.post({ action: 'backup.create', session: editor }).backup
    expect(made.name).toMatch(/^backup-\d{4}-\d\d-\d\d_(1[0-2]|[1-9])-\d\d-\d\d(am|pm)_manual\.json$/)
    put(editor, 'a1', { name: 'Changed' }, 1)
    put(editor, 'a2', { name: 'Added' })
    expect(g.post({ action: 'backup.preview', session: owner, name: made.name }).manifest.counts.accounts).toBe(1)
    expect(g.post({ action: 'backup.restore', session: owner, name: made.name }).error).toBe('confirmation_required')
    expect(g.post({ action: 'backup.restore', session: owner, name: made.name, confirm: 'RESTORE' }).revision).toBeTruthy()
    expect(load(owner).tables.accounts.map((a: any) => a.name)).toEqual(['Original'])
    expect(g.post({ action: 'backup.list', session: owner }).backups).toHaveLength(2)
  })
  it('rejects a tampered backup', () => {
    put(editor, 'a1', { name: 'A' })
    const made = g.post({ action: 'backup.create', session: editor }).backup
    const f = [...g.files.values()].find((x) => x.name === made.name)
    const body = JSON.parse(f.bytes.toString())
    body.body = body.body.replace('"A"', '"B"')
    f.getBlob = () => ({ getDataAsString: () => JSON.stringify(body) })
    expect(g.post({ action: 'backup.preview', session: owner, name: made.name }).error).toBe('backup_invalid')
  })
  it('running setup again keeps the records and creates nothing twice', () => {
    put(editor, 'a1', { name: 'Keep' })
    const before = [g.folders.size, g.books.size, g.triggers.length]
    g.context.setup()
    expect([g.folders.size, g.books.size, g.triggers.length]).toEqual(before)
    expect(load(owner).tables.accounts).toHaveLength(1)
  })
})

describe('how long a sign-in lasts', () => {
  const daysFor = (setting?: string) => {
    const g = fakeGoogle()
    g.context.setup()
    if (setting) g.props.set('SESSION_DAYS', setting)
    const before = Date.now()
    const s = g.signIn('owner@example.test') as unknown as { expires: number }
    return Math.round((s.expires - before) / 86_400_000)
  }
  it('is 30 days unless the owner sets another number, up to 90', () => {
    expect([daysFor(), daysFor('15'), daysFor('365')]).toEqual([30, 15, 90])
  })
})
