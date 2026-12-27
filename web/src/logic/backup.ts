// Portable export, optionally encrypted with a passphrase (AES-256-GCM, PBKDF2).
import { COLLECTIONS, emptyDB, list, type DB, type Op } from '../data/model.ts'

const ITERATIONS = 600_000
const b64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s) }
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

async function key(pass: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export async function exportData(db: DB, pass = ''): Promise<string> {
  const tables = Object.fromEntries(COLLECTIONS.map((c) => [c, list(db, c).map(({ _rev, ...r }) => r)]))
  const body = JSON.stringify({ app: 'Perspective', schema: 1, created: new Date().toISOString(), tables })
  if (!pass) return body
  if (pass.length < 10) throw new Error('Use a passphrase of at least 10 characters')
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12))
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(pass, salt), new TextEncoder().encode(body)))
  return JSON.stringify({ app: 'Perspective', encrypted: 1, salt: b64(salt), iv: b64(iv), data: b64(data) })
}

export async function readExport(text: string, pass = ''): Promise<DB> {
  let parsed = JSON.parse(text)
  if (parsed.app !== 'Perspective') throw new Error('This is not a Perspective export')
  if (parsed.encrypted) {
    try {
      const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(parsed.iv) }, await key(pass, unb64(parsed.salt)), unb64(parsed.data))
      parsed = JSON.parse(new TextDecoder().decode(clear))
    } catch { throw new Error('Wrong passphrase, or the file is damaged') }
  }
  if (parsed.schema !== 1) throw new Error('This export is from a different version')
  const db = emptyDB()
  for (const c of COLLECTIONS) for (const r of parsed.tables[c] ?? []) db[c].set(r.id, r)
  return db
}

/** The changes that turn `current` into `wanted`. */
export function restoreOps(current: DB, wanted: DB): Op[] {
  const ops: Op[] = []
  for (const c of COLLECTIONS) {
    for (const [id, r] of wanted[c]) { const { _rev, ...now } = current[c].get(id) ?? { _rev: 0 }; if (JSON.stringify(now) !== JSON.stringify(r)) ops.push({ c, id, v: r }) }
    for (const id of current[c].keys()) if (!wanted[c].has(id)) ops.push({ c, id, v: null })
  }
  return ops
}
