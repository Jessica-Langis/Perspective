// Runs the real backend/Code.gs against in-memory stand-ins for Google services.
import { readFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import vm from 'node:vm'

export function fakeGoogle(opts: { users?: string; clientId?: string } = {}) {
  const props = new Map<string, string>([
    ['CLIENT_ID', opts.clientId ?? 'client-1'],
    ['USERS', opts.users ?? 'owner@example.test:owner, editor@example.test:editor, viewer@example.test:viewer'],
  ])
  const cache = new Map<string, string>()
  const tokens = new Map<string, Record<string, unknown>>()
  let ids = 0
  const books = new Map<string, Map<string, unknown[][]>>()
  const files = new Map<string, any>()
  const folders = new Map<string, any>()
  const faults = { failWritesTo: '' }

  const iter = <T>(a: T[]) => { let i = 0; return { hasNext: () => i < a.length, next: () => a[i++] } }
  const folder = (name: string, parent?: string) => {
    const id = 'F' + ++ids
    const f = {
      id, parent,
      getId: () => id,
      getFolders: () => iter([...folders.values()].filter((x) => x.parent === id)),
      getFoldersByName: (n: string) => iter([...folders.values()].filter((x) => x.parent === id && x.name === n)),
      getFiles: () => iter([...files.values()].filter((x) => x.parent === id)),
      createFolder: (n: string) => folder(n, id),
      createFile: (a: any, body?: string, mime?: string) =>
        typeof a === 'string' ? file(a, Buffer.from(body!), mime!, id) : file(a.name, a.bytes, a.mime, id),
      name,
    }
    folders.set(id, f)
    return f
  }
  const file = (name: string, bytes: Buffer, mime: string, parent?: string) => {
    const id = 'D' + ++ids
    const created = new Date(Date.now() + ids)
    const f = {
      id, parent, name, bytes, mime,
      getDateCreated: () => created,
      getId: () => id, getName: () => f.name, getMimeType: () => mime, getSize: () => bytes.length,
      getBlob: () => ({ getBytes: () => bytes, getDataAsString: () => bytes.toString() }),
      getParents: () => iter(f.parent ? [folders.get(f.parent)] : []),
      moveTo: (to: any) => { f.parent = to.getId() },
    }
    files.set(id, f)
    return f
  }
  const sheet = (tab: string, grid: unknown[][]) => ({
    getLastRow: () => { let n = grid.length; while (n && grid[n - 1].every((v) => v === '' || v === undefined)) n--; return n },
    getMaxRows: () => 100000,
    insertRowsAfter: () => {},
    setFrozenRows: () => {},
    getRange: (r: number, c: number, h: number, w: number) => ({
      getValues: () => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => grid[r - 1 + i]?.[c - 1 + j] ?? '')),
      getDisplayValues: () => [],
      setNumberFormat: () => {},
      setValues: (v: unknown[][]) => {
        if (faults.failWritesTo === tab) throw new Error('Service Spreadsheets failed')
        v.forEach((row, i) => { grid[r - 1 + i] ??= []; row.forEach((x, j) => { grid[r - 1 + i][c - 1 + j] = x }) })
      },
      clearContent: () => { for (let i = 0; i < h; i++) if (grid[r - 1 + i]) grid[r - 1 + i] = Array(w).fill('') },
    }),
  })
  const book = (id: string) => ({
    getId: () => id,
    getSheetByName: (n: string) => (books.get(id)!.has(n) ? sheet(n, books.get(id)!.get(n)!) : null),
    insertSheet: (n: string) => { books.get(id)!.set(n, []); return sheet(n, books.get(id)!.get(n)!) },
  })
  const triggers: string[] = []

  const context: any = {
    console: { log() {}, error() {} },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k: string) => props.get(k) ?? null,
      setProperty: (k: string, v: string) => props.set(k, v),
      deleteProperty: (k: string) => props.delete(k),
      getProperties: () => Object.fromEntries(props),
    }) },
    CacheService: { getScriptCache: () => ({
      get: (k: string) => cache.get(k) ?? null, put: (k: string, v: string) => cache.set(k, v), remove: (k: string) => cache.delete(k),
    }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (text: string) => ({ text, setMimeType() { return this } }) },
    UrlFetchApp: { fetch: (url: string) => {
      const claims = tokens.get(decodeURIComponent(url.split('id_token=')[1]))
      return { getResponseCode: () => (claims ? 200 : 400), getContentText: () => JSON.stringify(claims) }
    } },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256', MD5: 'md5' },
      computeDigest: (a: string, v: any) => [...createHash(a).update(typeof v === 'string' ? v : Buffer.from(v)).digest()],
      getUuid: () => randomUUID(),
      formatDate: (d: Date, zone: string, pattern: string) => {
        if (pattern !== 'yyyy-MM-dd_h-mm-ssa') throw new Error('unexpected pattern')
        const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true }).formatToParts(d).map((x) => [x.type, x.value]))
        return `${p.year}-${p.month}-${p.day}_${p.hour}-${p.minute}-${p.second}${p.dayPeriod}`
      },
      base64Encode: (b: any) => Buffer.from(b).toString('base64'),
      base64Decode: (s: string) => [...Buffer.from(s, 'base64')],
      newBlob: (data: any, mime?: string, name?: string) => {
        const bytes = Buffer.from(data)
        return { bytes, mime, name, getBytes: () => bytes }
      },
    },
    Session: { getScriptTimeZone: () => 'America/Los_Angeles' },
    DriveApp: {
      createFolder: (n: string) => folder(n),
      getFolderById: (id: string) => folders.get(id),
      getFileById: (id: string) => files.get(id) ?? (() => { throw new Error('no file') })(),
    },
    SpreadsheetApp: {
      create: (name: string) => {
        const f = file(name, Buffer.alloc(0), 'application/vnd.google-apps.spreadsheet')
        books.set(f.id, new Map())
        return book(f.id)
      },
      openById: (id: string) => book(id),
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.map((h) => ({ getHandlerFunction: () => h })),
      newTrigger: (h: string) => {
        const b: any = { timeBased: () => b, everyMinutes: () => b, everyDays: () => b, atHour: () => b, create: () => triggers.push(h) }
        return b
      },
    },
  }
  vm.createContext(context)
  vm.runInContext(readFileSync(new URL('../../backend/Code.gs', import.meta.url), 'utf8'), context)

  const post = (body: unknown) =>
    JSON.parse(context.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).text)

  /** Signs in as `email` the way the browser does; claims can be altered to attack it. */
  const signIn = (email: string, claims: Record<string, unknown> = {}) => {
    const nonce = post({ action: 'nonce' }).nonce
    const idToken = `h.${randomUUID().replace(/-/g, '')}.s`
    tokens.set(idToken, { iss: 'https://accounts.google.com', aud: 'client-1', email, email_verified: 'true',
      exp: String(Math.floor(Date.now() / 1000) + 3600), nonce, ...claims })
    return { ...post({ action: 'signIn', idToken }), idToken }
  }

  return { context, post, signIn, props, cache, books, files, folders, triggers, faults, tokens, makeFile: file }
}
