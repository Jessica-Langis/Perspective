// Client of the Apps Script backend. The session token is kept in this browser
// until it expires or the person signs out. No records are stored.
export type Session = { session: string; expires: number; email: string; role: 'owner' | 'editor' | 'viewer' }
export const CONFIG = {
  scriptUrl: import.meta.env?.VITE_SCRIPT_URL ?? '',
  clientId: import.meta.env?.VITE_GOOGLE_CLIENT_ID ?? '',
}

const MESSAGES: Record<string, string> = {
  auth_required: 'Your session ended. Sign in again.',
  not_allowed: 'That Google account is not on the household list. Ask your household owner to add this address, then try again.',
  denied: 'Google sign-in could not be verified.',
  forbidden: 'Your role does not allow that.',
  conflict: 'Someone else changed this first. The latest records were loaded; please redo your change.',
  busy: 'Another change is being saved. Try again in a moment.',
  slow_down: 'Too many attempts. Wait a minute.',
  not_initialised: 'The Google setup step has not been run yet.',
  not_configured: 'The backend is missing its client id.',
  server_error: 'Google could not complete that. Nothing was lost; try again.',
  offline: 'You’re offline. Your records need a connection; reload once you’re back online.',
  record_too_large: 'One record was too big to save, so nothing was saved.',
  too_large: 'That file is too large.',
  bad_request: 'Google would not accept that change, so nothing was saved.',
  unreachable: 'Google could not be reached. Check your connection and reload; if you were saving, check that the change is there.',
}

export class ApiError extends Error {
  constructor(public code: string) { super(MESSAGES[code] ?? code) }
}

/** Why a request never arrived. A browser that says it is online may still be cut off. */
export const lostConnection = () => new ApiError(globalThis.navigator?.onLine === false ? 'offline' : 'unreachable')

export function makeApi(url: string, fetcher: typeof fetch = fetch) {
  let session: Session | null = null
  async function post(body: object): Promise<any> {
    // text/plain keeps this a "simple" request, which Apps Script can answer across origins.
    const res = await fetcher(url, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow' }).catch(() => { throw lostConnection() })
    if (!res.ok) throw new ApiError('server_error')
    const data = await res.json()
    if (data.error) throw new ApiError(data.error)
    return data
  }
  return {
    get session() { return session },
    restore(s: Session | null) { session = s && s.expires > Date.now() ? s : null; return session },
    nonce: async () => (await post({ action: 'nonce' })).nonce as string,
    signIn: async (idToken: string) => (session = await post({ action: 'signIn', idToken })),
    call: (action: string, extra: object = {}) => post({ action, session: session?.session, ...extra }),
    async signOut() { if (session) await post({ action: 'signOut', session: session.session }).catch(() => {}); session = null },
  }
}
export type Api = ReturnType<typeof makeApi>
