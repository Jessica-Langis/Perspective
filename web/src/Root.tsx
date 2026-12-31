import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { loadEngine, engine } from './engine.ts'
import { CONFIG, lostConnection, makeApi, type Api } from './data/google.ts'
import { createStore, googleBackend, memoryBackend, type Store } from './data/store.ts'
import { demoOps } from './data/demo.ts'
import { toWorld } from './data/model.ts'
import { todayText } from './data/format.ts'
import { AppProvider } from './ui/app.tsx'
import { QuickAdd } from './ui/quick.tsx'
import { applyLook, loadLook, type Look } from './ui/themes.ts'
import Home from './pages/Home.tsx'
import Review from './pages/Review.tsx'
import Money from './pages/Money.tsx'
import Explore from './pages/Explore.tsx'
import Plan from './pages/Plan.tsx'
import Wealth from './pages/Wealth.tsx'
import Documents from './pages/Documents.tsx'
import Settings from './pages/Settings.tsx'

const PAGES = [['home', 'Home', '⌂'], ['money', 'Money', '$'], ['explore', 'Explore', '◔'], ['plan', 'Plan', '⚑'], ['wealth', 'Wealth', '▲'], ['documents', 'Documents', '▤']] as const
const SESSION_KEY = 'perspective-session'

// Where each page was scrolled to, and whether the last step was taken in the app.
const scrolled = new Map<string, number>()
let pushed = false
const pageOf = (route: string) => route.split('?')[0]

declare global { interface Window { google?: any } }

// Invented sample records are for previewing changes on a development machine.
// The published site has no way into them.
const SAMPLE = import.meta.env.DEV

function SignIn({ api, onSignedIn, onDemo }: { api: Api | null; onSignedIn: () => void; onDemo: () => void }) {
  const button = useRef<HTMLDivElement>(null)
  const [message, setMessage] = useState('')
  useEffect(() => {
    if (!api) return
    let gone = false
    const start = async () => {
      const nonce = await api.nonce()
      if (gone || !window.google) return
      window.google.accounts.id.initialize({ client_id: CONFIG.clientId, nonce, callback: async (r: { credential: string }) => {
        try { setMessage('Checking…'); const s = await api.signIn(r.credential); localStorage.setItem(SESSION_KEY, JSON.stringify(s)); onSignedIn() } catch (e: any) { setMessage(e.message); void start() }
      } })
      window.google.accounts.id.renderButton(button.current, { theme: 'outline', size: 'large', shape: 'pill' })
    }
    const script = Object.assign(document.createElement('script'), { src: 'https://accounts.google.com/gsi/client', async: true, onload: () => void start().catch((e) => setMessage(e.message)), onerror: () => setMessage(navigator.onLine ? 'Google sign-in could not load.' : lostConnection().message) })
    document.head.append(script)
    return () => { gone = true; script.remove() }
  }, [api])
  return (
    <main className="signin" style={{ backgroundImage: "url(art/woodland/backdrop.webp)" }}>
      <div className="card">
        <img src="art/woodland/logo.webp" alt="" />
        <h1>Perspective</h1>
        <p>Your household’s private wealth studio.</p>
        <p className="muted">Only accounts your household owner has added can sign in. Records are kept in your household’s own Google Drive.</p>
        {api ? <div ref={button} className="google" /> : <p className="muted">Google sign-in is not set up for this copy yet. See the setup guide.</p>}
        {message && <p className="error" role="alert">{message}</p>}
        {SAMPLE && <button className="quiet" onClick={onDemo}>Explore with invented sample data (development only)</button>}
      </div>
    </main>
  )
}

function Shell({ store, api, demo, onExit, look, setLook }: { store: Store; api: Api | null; demo: boolean; onExit: () => void; look: Look; setLook: (l: Look) => void }) {
  useSyncExternalStore(store.subscribe, () => store.version)
  const [route, setRoute] = useState(location.hash.slice(2) || 'home')
  const [month, setMonth] = useState(todayText().slice(0, 7))
  const [toast, setToast] = useState('')
  const [adding, setAdding] = useState(false)
  const today = todayText()
  // The place on Home that an investigation started from, so it can be returned to.
  const [back, setBack] = useState('')
  const previous = useRef(route)
  useEffect(() => {
    history.scrollRestoration = 'manual'
    history.replaceState({ ...history.state, seen: true }, '')
    const f = () => {
      const next = location.hash.slice(2) || 'home', old = previous.current
      previous.current = next
      // An entry already marked is one being gone back or forward to.
      const returning = !!history.state?.seen
      history.replaceState({ ...history.state, seen: true, inApp: pushed || !!history.state?.inApp }, '')
      pushed = false
      const [from, to] = [pageOf(old), pageOf(next)]
      if (from !== to) scrolled.set(from, window.scrollY)
      if (to === 'home') setBack('')
      else if (from === 'home') setBack(old)
      setRoute(next)
      // Opening or closing a drawer keeps the page where it is.
      if (from !== to) requestAnimationFrame(() => window.scrollTo(0, returning || to === 'home' ? scrolled.get(to) ?? 0 : 0))
    }
    addEventListener('hashchange', f)
    return () => removeEventListener('hashchange', f)
  }, [])
  const db = store.db
  const analysis = useMemo(() => { try { return { a: engine('analyze', toWorld(db, today, month)) } } catch (e: any) { return { error: e.message as string } } }, [db, today, month])
  const say = useCallback((m: string) => { setToast(m); window.setTimeout(() => setToast((t) => (t === m ? '' : t)), 6000) }, [])
  const run = useCallback(async (fn: () => Promise<unknown>, done?: string) => {
    try { await fn(); if (done) say(done) } catch (e: any) { say(e.message); if (e.code === 'auth_required') onExit() }
  }, [say, onExit])
  useEffect(() => {
    if (demo) return
    // An open dialog or a half-typed form holds old values; reloading under it could overwrite someone's change.
    const editing = () => !!document.querySelector('dialog, form[data-dirty]')
    let last = Date.now()
    const check = () => {
      if (document.visibilityState !== 'visible' || editing() || Date.now() - last < 5000) return
      last = Date.now()
      void run(() => store.refresh(editing))
    }
    const typed = (e: Event) => (e.target as Element).closest('form')?.setAttribute('data-dirty', '')
    addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    document.addEventListener('input', typed)
    return () => { removeEventListener('focus', check); document.removeEventListener('visibilitychange', check); document.removeEventListener('input', typed) }
  }, [demo, store, run])
  const [page, query] = route.split('?')
  const params = new URLSearchParams(query)
  const role = demo ? 'owner' : api?.session?.role ?? 'viewer'
  const title = PAGES.find((p) => p[0] === page)?.[1] ?? (page === 'review' ? 'Review' : 'Settings')
  return (
    <div className="shell">
      <nav aria-label="Main">
        <a className="brand" href="#/home"><img src={`art/${look.theme}/logo.webp`} alt="" /><span>Perspective</span></a>
        {PAGES.map(([id, label, icon]) => <a key={id} href={`#/${id}`} aria-current={page === id ? 'page' : undefined}><i aria-hidden="true">{icon}</i>{label}</a>)}
      </nav>
      <div className="content">
        <header className="top" style={{ backgroundImage: `var(--veil), url(art/${look.theme}/backdrop.webp)` }}>
          <h1>{title}</h1>
          <div className="row">
            {back && <a className="pill" href={`#/${back}`}>← Back to Home</a>}
            {demo && <span className="pill">Sample data</span>}
            {analysis.a && role !== 'viewer' && page !== 'settings' && page !== 'documents' && page !== 'review' && <button className="pill add" onClick={() => setAdding(true)} aria-label="Quick add">+ Add</button>}
            {store.undoLabel && role !== 'viewer' && <button className="pill" onClick={() => run(() => store.undo(), 'Undone')}>↶ Undo</button>}
            <a className="pill" href="#/settings">Settings</a>
          </div>
        </header>
        <main>
          {analysis.a ? (
            <AppProvider value={{ db, store, a: analysis.a, today, month, setMonth, demo, api, say, run, canEdit: role !== 'viewer', isOwner: role === 'owner', go: (r) => { if (location.hash !== `#/${r}`) { pushed = true; location.hash = `#/${r}` } } }}>
              {adding && <QuickAdd onClose={() => setAdding(false)} />}
              {page === 'review' ? <Review key={query} params={params} /> : page === 'money' ? <Money key={query} params={params} /> : page === 'explore' ? <Explore key={query} params={params} /> : page === 'plan' ? <Plan key={query} params={params} /> : page === 'wealth' ? <Wealth /> : page === 'documents' ? <Documents /> : page === 'settings' ? <Settings look={look} setLook={setLook} onExit={onExit} /> : <Home params={params} />}
            </AppProvider>
          ) : <p className="error">The records could not be calculated: {analysis.error}</p>}
        </main>
      </div>
      {toast && <div key={toast} className="toast" role="status" popover="manual" ref={(el) => { if (el && !el.matches(':popover-open')) el.showPopover() }} onClick={() => setToast('')}>{toast}</div>}
    </div>
  )
}

export function Root() {
  const [look, setLookState] = useState(loadLook)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [live, setLive] = useState<{ store: Store; demo: boolean } | null>(null)
  const api = useMemo(() => (CONFIG.scriptUrl && CONFIG.clientId ? makeApi(CONFIG.scriptUrl) : null), [])
  useEffect(() => { applyLook(look) }, [look])

  const open = useCallback(async (demo: boolean) => {
    const store = createStore(SAMPLE && demo ? memoryBackend(demoOps(todayText())) : googleBackend(api!))
    try { setError(''); await store.load(); setLive({ store, demo }) } catch (e: any) { setError(e.message); if (e.code === 'auth_required') localStorage.removeItem(SESSION_KEY) }
  }, [api])

  useEffect(() => {
    loadEngine().then(() => {
      setReady(true)
      if (SAMPLE && location.hash.includes('demo')) { location.hash = '#/home'; void open(true); return }
      try { if (api?.restore(JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null'))) void open(false) } catch { /* sign in again */ }
    }, (e) => setError(e.message))
  }, [api, open])

  const exit = useCallback(() => { localStorage.removeItem(SESSION_KEY); if (live && !live.demo) void api?.signOut(); setLive(null); location.hash = '' }, [api, live])
  if (!ready) return <p className="loading">{error || 'Opening…'}</p>
  if (live) return <Shell store={live.store} demo={live.demo} api={live.demo ? null : api} onExit={exit} look={look} setLook={setLookState} />
  return <>{error && <p className="error banner">{error}</p>}<SignIn api={api} onSignedIn={() => void open(false)} onDemo={() => void open(true)} /></>
}
