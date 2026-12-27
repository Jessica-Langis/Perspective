// Client of the Apps Script backend. The session token is kept in memory and in
// sessionStorage only, so closing the tab signs out. No records are stored.
export type Session = { session: string; expires: number; email: string; role: 'owner' | 'editor' | 'viewer' }
export const CONFIG = {
  scriptUrl: import.meta.env?.VITE_SCRIPT_URL ?? '',
  clientId: import.meta.env?.VITE_GOOGLE_CLIENT_ID ?? '',
}

const MESSAGES: Record<string, string> = {
  auth_required: 'Your session ended. Sign in again.',
  not_allowed: 'That Google account is not on the household list.',
  denied: 'Google sign-in could not be verified.',
  forbidden: 'Your role does not allow that.',
  conflict: 'Someone else changed this first. The latest records were loaded; please redo your change.',
  busy: 'Another change is being saved. Try again in a moment.',
  slow_down: 'Too many attempts. Wait a minute.',
  not_initialised: 'The Google setup step has not been run yet.',
  not_configured: 'The backend is missing its client id.',
  server_error: 'Google could not complete that. Nothing was lost; try again.',
}

export class ApiError extends Error {
  constructor(public code: string) { super(MESSAGES[code] ?? code) }
}

export function makeApi(url: string, fetcher: typeof fetch = fetch) {
  let session: Session | null = null
  async function post(body: object): Promise<any> {
    // text/plain keeps this a "simple" request, which Apps Script can answer across origins.
    const res = await fetcher(url, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow' })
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
