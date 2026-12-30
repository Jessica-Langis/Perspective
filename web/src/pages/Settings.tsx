import { byName } from '../data/model.ts'
import { useState } from 'react'
import { useApp, Records } from '../ui/app.tsx'
import { Card, Table, Stat, Fold } from '../ui/kit.tsx'
import { list } from '../data/model.ts'
import { download, todayText, backupText, whenText } from '../data/format.ts'
import { exportData, readExport, restoreOps } from '../logic/backup.ts'
import { THEMES, type Look } from '../ui/themes.ts'

const GUIDES = 'https://github.com/Jessica-Langis/Perspective/blob/main/docs'

export default function Settings({ look, setLook, onExit }: { look: Look; setLook: (l: Look) => void; onExit: () => void }) {
  const { db, store, api, demo, isOwner, canEdit, run, say } = useApp()
  const [pass, setPass] = useState('')
  const [restore, setRestore] = useState<{ ops: any[]; counts: Record<string, number> } | null>(null)
  const [cloud, setCloud] = useState<{ list: any[]; preview?: any; name?: string; status?: any }>({ list: [] })
  const load = async (file: File) => run(async () => {
    const wanted = await readExport(await file.text(), pass)
    const ops = restoreOps(store.db, wanted)
    setRestore({ ops, counts: ops.reduce((m: Record<string, number>, o) => { m[o.c] = (m[o.c] ?? 0) + 1; return m }, {}) })
  })
  return (
    <>
      <Card title="This session">
        <div className="row">
          {!demo && <button className="quiet" onClick={() => run(() => store.load(), 'Refreshed')}>Refresh</button>}
          <button className="quiet" onClick={onExit}>{demo ? 'Leave sample' : 'Sign out'}</button>
        </div>
      </Card>
      <Fold title="Categories">
      <Records title="Categories" collection="accounts" rows={byName(list(db, 'accounts')).filter((x) => x.kind === 'expense' || x.kind === 'income')} fresh={() => ({ kind: 'expense', subtype: '', necessity: 'discretionary', closed: false })}
        columns={[{ head: 'Name', cell: (r) => r.name, sort: (r) => r.name }, { head: 'Kind', cell: (r) => r.kind }, { head: 'Necessity', cell: (r) => r.necessity || '—' }]}
        fields={[{ k: 'name', label: 'Name' }, { k: 'kind', label: 'Kind', type: 'select', options: [['expense', 'Spending'], ['income', 'Income']] }, { k: 'necessity', label: 'Necessity', type: 'select', options: [['', 'Not set'], ['essential', 'Essential'], ['discretionary', 'Discretionary']] }, { k: 'closed', label: 'Archived', type: 'check' }]} />
      </Fold>
      {canEdit && db.settings.get('checklist')?.value?.hidden && <Card title="Setup list">
        <button className="quiet" onClick={() => run(() => store.apply([{ c: 'settings', id: 'checklist', v: { ...db.settings.get('checklist'), id: 'checklist', value: { hidden: false } } }], 'Show setup list'), 'The setup list is back on Home')}>Show the setup list on Home</button>
      </Card>}
      <Card title="Look">
        <div className="themes">{THEMES.map((t) => <button key={t.id} aria-pressed={look.theme === t.id} onClick={() => setLook({ ...look, theme: t.id })}><img src={`art/${t.id}/card.webp`} alt="" loading="lazy" /><span>{t.name}</span></button>)}</div>
        <div className="filters"><label>Light or dark<select value={look.mode} onChange={(e) => setLook({ ...look, mode: e.target.value as Look['mode'] })}><option value="auto">Follow this device</option><option value="light">Light</option><option value="dark">Dark</option></select></label></div>
      </Card>
      <Card title="Your data">
        <p className="muted">An export holds every record. A passphrase encrypts it; without the passphrase it cannot be opened again.</p>
        <div className="filters">
          <label>Passphrase (optional)<input type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} /></label>
          <button onClick={() => run(async () => download(`perspective-${todayText()}${pass ? '.encrypted' : ''}.json`, await exportData(db, pass), 'application/json'), 'Export downloaded')}>Download export</button>
          {canEdit && <label>Restore from a file<input type="file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = '' }} /></label>}
        </div>
        {restore && <div>
          <p><b>{restore.ops.length}</b> records would change: {Object.entries(restore.counts).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}.</p>
          <div className="row"><button className="danger" disabled={!restore.ops.length} onClick={() => confirm('Replace the current records with this file?') && run(async () => { await store.apply(restore.ops, 'Restore from file'); setRestore(null) }, 'Restored. Undo is at the top.')}>Restore</button><button className="quiet" onClick={() => setRestore(null)}>Cancel</button></div>
        </div>}
      </Card>
      {api?.session && <Card title="Drive backups" aside={<>
        {canEdit && <button onClick={() => run(async () => { await api.call('backup.create'); setCloud({ list: (await api.call('backup.list')).backups }) }, 'Backup saved to Drive')}>Back up now</button>}
        <button className="quiet" onClick={() => run(async () => setCloud({ list: (await api.call('backup.list')).backups, status: isOwner ? await api.call('status') : undefined }))}>Refresh</button></>}>
        {cloud.status && <div className="stats"><Stat label="Last backup" value={cloud.status.lastBackup ? whenText(new Date(cloud.status.lastBackup)) : 'Never'} /><Stat label="Last Inbox check" value={cloud.status.lastScan ? whenText(new Date(cloud.status.lastScan)) : 'Never'} /><Stat label="Schedules running" value={cloud.status.triggers.length} /><Stat label="People with access" value={cloud.status.users} /></div>}
        <Table rows={cloud.list} keyOf={(b) => b.name} empty="Press Refresh to list backups." columns={[{ head: 'Backup', cell: (b) => <span title={b.name}>{backupText(b.name)}</span> }, { head: '', cell: (b) => isOwner && <button className="quiet" onClick={() => run(async () => setCloud({ ...cloud, name: b.name, preview: await api.call('backup.preview', { name: b.name }) }))}>Preview restore</button> }]} />
        {cloud.preview && <div>
          <p>Made {whenText(new Date(cloud.preview.manifest.created))}. Records now → after: {Object.entries(cloud.preview.manifest.counts).filter(([k, v]) => v || cloud.preview.current[k]).map(([k, v]) => `${k} ${cloud.preview.current[k]} → ${v}`).join(', ')}.</p>
          <button className="danger" onClick={() => prompt('Type RESTORE to replace all records. A safety backup is taken first.') === 'RESTORE' && run(async () => { await api.call('backup.restore', { name: cloud.name, confirm: 'RESTORE' }); await store.load(); setCloud({ list: [] }) }, 'Restored from Drive')}>Restore this backup</button>
        </div>}
      </Card>}
      <Card title="Words to black out before upload">
        <p className="muted">Names or addresses that should never be uploaded, separated by commas.</p>
        <form className="form" onSubmit={(e) => { e.preventDefault(); const value = String(new FormData(e.currentTarget).get('terms') ?? ''); void run(() => store.apply([{ c: 'settings', id: 'redactTerms', v: { id: 'redactTerms', value } }], 'Redaction words'), 'Saved') }}>
          <input name="terms" aria-label="Words to black out" defaultValue={db.settings.get('redactTerms')?.value ?? ''} />
        </form>
      </Card>
      {!demo && <Card title="Household members">
        <p className="muted">The household owner adds or removes people in the Apps Script project, under Script properties, in USERS. The <a href={`${GUIDES}/GOOGLE_SETUP.md#adding-a-household-member`} target="_blank" rel="noreferrer">setup guide</a> shows how.</p>
      </Card>}
      <Card title="About">
        <p><a href={`${GUIDES}/USER_GUIDE.md`} target="_blank" rel="noreferrer">How to use Perspective</a></p>
        <p>Perspective keeps your records in {demo ? 'this browser tab only (sample mode)' : 'your private Google Sheets and Drive'}. It connects to no bank, makes no payments and sends nothing to any other service.</p>
        <p className="muted">Calculations use the engine from Household Financial Intelligence, under the AGPL-3.0 licence. Tax and retirement figures are estimates, not advice.</p>
        <button className="quiet" onClick={() => say('Use your browser menu and choose “Install app” or “Add to Home screen”.')}>Install on this device</button>
      </Card>
    </>
  )
}
