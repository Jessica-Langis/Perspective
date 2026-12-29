/**
 * Perspective backend: the only way into the household's private Drive folder
 * and workbooks. Deployed as a web app that executes as the project account.
 *
 * Every request is a POST with a JSON body. Nothing but the sign-in handshake
 * works without a session issued here after Google verified the caller and the
 * address was found in the USERS script property. No Drive or spreadsheet id is
 * ever accepted from a caller.
 *
 * Script properties (set by hand, never in source):
 *   CLIENT_ID  the OAuth web client id of this application
 *   USERS      address:role pairs, comma separated; role is owner, editor or viewer
 *   SESSION_DAYS  optional: days before signing in with Google again (30 if unset, 90 at most)
 * Everything else is written by setup().
 */

var APP = 'Perspective';
var SCHEMA = 1;
var SESSION_DAYS = 30; // how long a sign-in lasts; a SESSION_DAYS script property overrides it
var MAX_BODY = 14 * 1024 * 1024;
var MAX_CELL = 45000;
var MAX_OPS = 25000;

var FINANCIAL = ['accounts', 'txns', 'people', 'jobs', 'paychecks', 'taxItems', 'targets', 'planned',
  'baselines', 'schedules', 'done', 'buckets', 'debtTerms', 'assets', 'valuations', 'flows',
  'scenarios', 'alerts', 'projects', 'settings', 'history'];
var INTELLIGENCE = ['documents', 'batches', 'mappings', 'rules', 'savedViews', 'insightStates', 'expected'];
var TABLES = FINANCIAL.concat(INTELLIGENCE);
var HEADER = ['id', 'rev', 'date', 'label', 'json'];

var FOLDERS = ['01 - Inbox', '02 - Processed Documents', '03 - Needs Review', '04 - Data', '05 - Backups', '06 - Exports'];
var PROCESSED = ['Bank Statements', 'Credit Cards', 'Payroll', 'Receipts', 'Loans and Mortgages',
  'Investments and Retirement', 'Taxes', 'Bills and Insurance', 'Other'];

var ROLE_ACTIONS = {
  viewer: ['load', 'docs.list', 'docs.get', 'signOut'],
  editor: ['commit', 'docs.scan', 'docs.upload', 'docs.move', 'backup.create', 'backup.list'],
  owner: ['backup.preview', 'backup.restore', 'status']
};

// ── Entry points ──────────────────────────────────────────────

function doGet() {
  return reply_({ app: APP });
}

function doPost(e) {
  try {
    var text = e && e.postData && e.postData.contents;
    if (!text || text.length > MAX_BODY) return reply_({ error: 'bad_request' });
    var req = JSON.parse(text);
    return reply_(handle_(req));
  } catch (err) {
    if (err && err.expose) return reply_({ error: err.expose, detail: err.detail });
    console.error('request failed: ' + (err && err.name));
    return reply_({ error: 'server_error' });
  }
}

function reply_(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}

function fail_(code, detail) {
  var e = new Error(code);
  e.expose = code;
  e.detail = detail;
  throw e;
}

function handle_(req) {
  var action = String(req.action || '');
  if (action === 'nonce') return nonce_();
  if (action === 'signIn') return signIn_(String(req.idToken || ''));

  var session = session_(String(req.session || ''));
  if (!allowed_(session.role, action)) fail_('forbidden');

  switch (action) {
    case 'signOut': props_().deleteProperty('s_' + hash_(req.session)); return { ok: true };
    case 'load': return withLock_(load_);
    case 'commit': return withLock_(function () { return commit_(req.requestId, req.ops, session); });
    case 'docs.list': return { files: publicFiles_() };
    case 'docs.scan': return withLock_(function () { return { added: scanInbox_(), files: publicFiles_() }; });
    case 'docs.get': return getDocument_(String(req.docId || ''));
    case 'docs.upload': return withLock_(function () { return upload_(req); });
    case 'docs.move': return withLock_(function () { return move_(String(req.docId || ''), String(req.folder || '')); });
    case 'backup.create': return withLock_(function () { return { backup: backup_('manual') }; });
    case 'backup.list': return { backups: backups_().map(publicBackup_) };
    case 'backup.preview': return preview_(String(req.name || ''));
    case 'backup.restore': return withLock_(function () { return restore_(String(req.name || ''), req.confirm); });
    case 'status': return status_();
  }
  fail_('unknown_action');
}

// ── Identity ──────────────────────────────────────────────────

function props_() { return PropertiesService.getScriptProperties(); }

function users_() {
  var out = {};
  String(props_().getProperty('USERS') || '').split(',').forEach(function (pair) {
    var p = pair.split(':');
    var email = String(p[0] || '').trim().toLowerCase();
    var role = String(p[1] || 'viewer').trim().toLowerCase();
    if (email && ROLE_ACTIONS[role]) out[email] = role;
  });
  return out;
}

function allowed_(role, action) {
  var order = ['viewer', 'editor', 'owner'];
  var level = order.indexOf(role);
  return order.slice(0, level + 1).some(function (r) { return ROLE_ACTIONS[r].indexOf(action) >= 0; });
}

function hash_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text))
    .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

function random_() { return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); }

/** Unauthenticated callers can only spend a little quota. */
function throttle_(key, limit) {
  var cache = CacheService.getScriptCache();
  var n = Number(cache.get(key) || 0) + 1;
  cache.put(key, String(n), 60);
  if (n > limit) fail_('slow_down');
}

function nonce_() {
  throttle_('rate_nonce', 30);
  var nonce = random_();
  CacheService.getScriptCache().put('n_' + nonce, '1', 600);
  return { nonce: nonce };
}

function signIn_(idToken) {
  throttle_('rate_signin', 20);
  var clientId = props_().getProperty('CLIENT_ID');
  if (!clientId) fail_('not_configured');
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(idToken)) fail_('denied');
  var cache = CacheService.getScriptCache();
  var used = 't_' + hash_(idToken);
  if (cache.get(used)) fail_('denied');

  // Google checks the signature; the claims are checked here.
  var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken),
    { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) fail_('denied');
  var c = JSON.parse(res.getContentText());
  var issuerOk = c.iss === 'accounts.google.com' || c.iss === 'https://accounts.google.com';
  var nonceKey = 'n_' + String(c.nonce || '');
  if (!issuerOk || c.aud !== clientId || String(c.email_verified) !== 'true' ||
      !(Number(c.exp) * 1000 > Date.now()) || !c.nonce || !cache.get(nonceKey)) {
    fail_('denied');
  }
  cache.remove(nonceKey);
  cache.put(used, '1', 3700);
  var email = String(c.email).toLowerCase();
  var role = users_()[email];
  if (!role) fail_('not_allowed');

  sweepSessions_();
  var token = random_();
  var days = Math.min(Number(props_().getProperty('SESSION_DAYS')) || SESSION_DAYS, 90);
  var expires = Date.now() + days * 24 * 3600 * 1000;
  props_().setProperty('s_' + hash_(token), JSON.stringify({ email: email, expires: expires }));
  return { session: token, expires: expires, email: email, role: role };
}

/** The address list is read again on every request, so removal is immediate. */
function session_(token) {
  if (!/^[0-9a-f]{64}$/.test(token)) fail_('auth_required');
  var key = 's_' + hash_(token);
  var raw = props_().getProperty(key);
  if (!raw) fail_('auth_required');
  var s = JSON.parse(raw);
  var role = users_()[s.email];
  if (!role || !(s.expires > Date.now())) {
    props_().deleteProperty(key);
    fail_('auth_required');
  }
  return { email: s.email, role: role };
}

function sweepSessions_() {
  var all = props_().getProperties();
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('s_') === 0 && !(JSON.parse(all[k]).expires > Date.now())) props_().deleteProperty(k);
  });
}

// ── Storage ───────────────────────────────────────────────────

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) fail_('busy');
  try {
    recover_();
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function book_(table) {
  var id = props_().getProperty(FINANCIAL.indexOf(table) >= 0 || table === '_journal' ? 'BOOK_DATA' : 'BOOK_INTEL');
  if (!id) fail_('not_initialised');
  return SpreadsheetApp.openById(id);
}

function sheet_(table, header) {
  var book = book_(table);
  var sheet = book.getSheetByName(table);
  if (!sheet) {
    sheet = book.insertSheet(table);
    var head = header || HEADER;
    sheet.getRange(1, 1, 1, head.length).setValues([head]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function rows_(sheet, width) {
  var last = sheet.getLastRow();
  return last < 2 ? [] : sheet.getRange(2, 1, last - 1, width).getValues();
}

function writeRows_(sheet, rows, width) {
  var old = sheet.getLastRow() - 1;
  if (rows.length) {
    var need = rows.length + 1 - sheet.getMaxRows();
    if (need > 0) sheet.insertRowsAfter(sheet.getMaxRows(), need);
    var range = sheet.getRange(2, 1, rows.length, width);
    range.setNumberFormat('@');
    range.setValues(rows);
  }
  if (old > rows.length) sheet.getRange(rows.length + 2, 1, old - rows.length, width).clearContent();
}

/** Text a spreadsheet would run as a formula is stored as text. */
function safeCell_(v) {
  var s = v === undefined || v === null ? '' : String(v);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

function readTable_(table) {
  return rows_(sheet_(table), HEADER.length).filter(function (r) { return r[0] !== ''; }).map(function (r) {
    var record = JSON.parse(r[4]);
    record.id = String(r[0]);
    record._rev = Number(r[1]);
    return record;
  });
}

function load_() {
  var tables = {};
  TABLES.forEach(function (t) { tables[t] = readTable_(t); });
  return { schema: SCHEMA, revision: revision_(), tables: tables };
}

function revision_() { return Number(props_().getProperty('REVISION') || 0); }

/**
 * A change set is applied whole or not at all: every record's revision is
 * checked first, the set is written to a journal, then applied. An interrupted
 * run is finished from the journal by the next request.
 */
function commit_(requestId, ops, session) {
  if (!/^[\w-]{8,64}$/.test(String(requestId || ''))) fail_('bad_request');
  if (!Array.isArray(ops) || ops.length > MAX_OPS) fail_('bad_request');
  var cache = CacheService.getScriptCache();
  var done = cache.get('r_' + requestId);
  if (done) return JSON.parse(done);

  var byTable = {};
  var seen = {};
  ops.forEach(function (op) {
    if (!op || TABLES.indexOf(op.c) < 0 || !/^[\w|.:-]{1,120}$/.test(String(op.id || ''))) fail_('bad_request');
    if (seen[op.c + '/' + op.id]) fail_('bad_request');
    seen[op.c + '/' + op.id] = true;
    if (op.v !== null && (typeof op.v !== 'object' || Array.isArray(op.v))) fail_('bad_request');
    if (op.v && JSON.stringify(op.v).length > MAX_CELL) fail_('record_too_large', op.id);
    (byTable[op.c] = byTable[op.c] || []).push(op);
  });

  var conflicts = [];
  Object.keys(byTable).forEach(function (t) {
    var revs = {};
    rows_(sheet_(t), 2).forEach(function (r) { revs[r[0]] = Number(r[1]); });
    byTable[t].forEach(function (op) {
      var now = revs[op.id] || 0;
      if (now !== Number(op.rev || 0)) conflicts.push({ c: t, id: op.id });
    });
  });
  if (conflicts.length) fail_('conflict', conflicts.slice(0, 20));

  var revision = revision_() + 1;
  var planned = ops.map(function (op) {
    var v = null;
    if (op.v) {
      v = JSON.parse(JSON.stringify(op.v));
      delete v._rev;
      delete v.id;
    }
    return { c: op.c, id: op.id, v: v, rev: revision };
  });
  journal_(planned, revision);
  apply_(planned);
  finishJournal_(revision);

  var revs = {};
  planned.forEach(function (p) { revs[p.c + '/' + p.id] = p.v ? p.rev : 0; });
  var out = { revision: revision, revs: revs };
  var text = JSON.stringify(out);
  if (text.length < 90000) cache.put('r_' + requestId, text, 21600);
  return out;
}

function journal_(planned, revision) {
  var text = JSON.stringify({ revision: revision, ops: planned });
  var rows = [];
  for (var i = 0; i < text.length; i += MAX_CELL) rows.push(['~' + text.slice(i, i + MAX_CELL)]);
  writeRows_(sheet_('_journal', ['chunk']), rows, 1);
  props_().setProperty('JOURNAL', String(revision));
}

function finishJournal_(revision) {
  props_().setProperty('REVISION', String(revision));
  props_().setProperty('CHANGED', '1');
  props_().deleteProperty('JOURNAL');
  writeRows_(sheet_('_journal', ['chunk']), [], 1);
}

function recover_() {
  if (!props_().getProperty('JOURNAL')) return;
  var text = rows_(sheet_('_journal', ['chunk']), 1).map(function (r) { return String(r[0]).slice(1); }).join('');
  var entry = JSON.parse(text);
  apply_(entry.ops);
  finishJournal_(entry.revision);
}

function apply_(planned) {
  var byTable = {};
  planned.forEach(function (p) { (byTable[p.c] = byTable[p.c] || []).push(p); });
  Object.keys(byTable).forEach(function (t) {
    var sheet = sheet_(t);
    var rows = rows_(sheet, HEADER.length).filter(function (r) { return r[0] !== ''; });
    var at = {};
    rows.forEach(function (r, i) { at[r[0]] = i; });
    byTable[t].forEach(function (p) {
      var i = at[p.id];
      if (!p.v) {
        if (i !== undefined) rows[i] = null;
        return;
      }
      var row = [p.id, String(p.rev), safeCell_(p.v.date), safeCell_(p.v.name || p.v.description || p.v.label), JSON.stringify(p.v)];
      if (i === undefined) { at[p.id] = rows.length; rows.push(row); } else rows[i] = row;
    });
    writeRows_(sheet, rows.filter(function (r) { return r; }), HEADER.length);
  });
}

// ── Documents ─────────────────────────────────────────────────
// The file registry is kept by the server alone; callers know only docId.

var FILE_HEADER = ['docId', 'fileId', 'name', 'mime', 'size', 'md5', 'added', 'folder'];

function fileRows_() {
  return rows_(sheet_('_files', FILE_HEADER), FILE_HEADER.length).filter(function (r) { return r[0] !== ''; });
}

function saveFileRows_(rows) { writeRows_(sheet_('_files', FILE_HEADER), rows, FILE_HEADER.length); }

function publicFile_(r) {
  return { docId: r[0], name: String(r[2]).replace(/^'/, ''), mime: r[3], size: Number(r[4]), hash: r[5], added: r[6], folder: r[7] };
}

function publicFiles_() { return fileRows_().map(publicFile_); }

function folderId_(name) {
  var id = JSON.parse(props_().getProperty('FOLDERS') || '{}')[name];
  if (!id) fail_('not_initialised');
  return id;
}

function md5_(bytes) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, bytes)
    .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

function scanInbox_() {
  var rows = fileRows_();
  var known = {};
  rows.forEach(function (r) { known[r[1]] = true; });
  var files = DriveApp.getFolderById(folderId_('01 - Inbox')).getFiles();
  var added = 0;
  while (files.hasNext() && added < 50) {
    var f = files.next();
    if (known[f.getId()]) continue;
    var google = String(f.getMimeType()).indexOf('application/vnd.google-apps') === 0;
    var hash = !google && f.getSize() < 10 * 1024 * 1024 ? md5_(f.getBlob().getBytes()) : '';
    rows.push([Utilities.getUuid(), f.getId(), safeCell_(f.getName()), f.getMimeType(), String(f.getSize()), hash, new Date().toISOString(), '01 - Inbox']);
    added++;
  }
  if (added) saveFileRows_(rows);
  props_().setProperty('LAST_SCAN', new Date().toISOString());
  return added;
}

function findFile_(docId) {
  var rows = fileRows_();
  for (var i = 0; i < rows.length; i++) if (rows[i][0] === docId) return { rows: rows, i: i, row: rows[i] };
  fail_('not_found');
}

/** The registered file, only while it is still inside one of this app's folders. */
function ownFile_(row) {
  var file = DriveApp.getFileById(row[1]);
  var folders = JSON.parse(props_().getProperty('FOLDERS') || '{}');
  var mine = {};
  Object.keys(folders).forEach(function (k) { mine[folders[k]] = true; });
  var parents = file.getParents();
  while (parents.hasNext()) if (mine[parents.next().getId()]) return file;
  fail_('not_found');
}

function getDocument_(docId) {
  var found = findFile_(docId);
  var file = ownFile_(found.row);
  var mime = file.getMimeType();
  var bytes;
  if (mime === 'application/vnd.google-apps.spreadsheet') {
    var values = SpreadsheetApp.openById(file.getId()).getSheets()[0].getDataRange().getDisplayValues();
    var csv = values.map(function (r) { return r.map(function (v) { return '"' + v.replace(/"/g, '""') + '"'; }).join(','); }).join('\n');
    bytes = Utilities.newBlob(csv).getBytes();
    mime = 'text/csv';
  } else if (mime === 'application/vnd.google-apps.document') {
    bytes = Utilities.newBlob(DocumentApp.openById(file.getId()).getBody().getText()).getBytes();
    mime = 'text/plain';
  } else {
    if (file.getSize() > 10 * 1024 * 1024) fail_('too_large');
    bytes = file.getBlob().getBytes();
  }
  return { name: file.getName(), mime: mime, base64: Utilities.base64Encode(bytes) };
}

function upload_(req) {
  var name = String(req.name || '').replace(/[\\\/\x00-\x1f]/g, '_').slice(0, 120);
  var mime = String(req.mime || 'application/octet-stream');
  if (!name || !/^[\w.+-]+\/[\w.+-]+$/.test(mime)) fail_('bad_request');
  var bytes = Utilities.base64Decode(String(req.base64 || ''));
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) fail_('too_large');
  var hash = md5_(bytes);
  var rows = fileRows_();
  for (var i = 0; i < rows.length; i++) if (rows[i][5] === hash) return { duplicate: true, file: publicFile_(rows[i]) };
  var file = DriveApp.getFolderById(folderId_('01 - Inbox')).createFile(Utilities.newBlob(bytes, mime, name));
  var row = [Utilities.getUuid(), file.getId(), safeCell_(name), mime, String(bytes.length), hash, new Date().toISOString(), '01 - Inbox'];
  rows.push(row);
  saveFileRows_(rows);
  return { duplicate: false, file: publicFile_(row) };
}

/** Moves are by folder name from a fixed list. Nothing is ever deleted. */
function move_(docId, folder) {
  var folders = JSON.parse(props_().getProperty('FOLDERS') || '{}');
  if (!folders[folder]) fail_('bad_request');
  var found = findFile_(docId);
  ownFile_(found.row).moveTo(DriveApp.getFolderById(folders[folder]));
  found.rows[found.i][7] = folder;
  saveFileRows_(found.rows);
  return { file: publicFile_(found.rows[found.i]) };
}

// ── Backups ───────────────────────────────────────────────────

function backups_() {
  var files = DriveApp.getFolderById(folderId_('05 - Backups')).getFiles();
  var out = [];
  while (files.hasNext()) {
    var f = files.next();
    if (/^backup-[\w-]+\.json$/.test(f.getName())) out.push(f);
  }
  // Newest first. Names are written for people, so they do not sort by time.
  return out.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
}

function publicBackup_(f) { return { name: f.getName(), size: f.getSize() }; }

function backup_(reason) {
  var data = load_();
  var counts = {};
  Object.keys(data.tables).forEach(function (t) { counts[t] = data.tables[t].length; });
  var body = JSON.stringify(data.tables);
  var manifest = { app: APP, schema: SCHEMA, revision: data.revision, reason: reason, created: new Date().toISOString(), counts: counts, sha256: hash_(body) };
  // Local time on a 12-hour clock, e.g. backup-2026-12-28_3-05-12pm_manual.json
  var when = Utilities.formatDate(new Date(manifest.created), Session.getScriptTimeZone(), 'yyyy-MM-dd_h-mm-ssa').replace(/[AP]M$/, function (m) { return m.toLowerCase(); });
  var name = 'backup-' + when + '_' + reason + '.json';
  DriveApp.getFolderById(folderId_('05 - Backups')).createFile(name, JSON.stringify({ manifest: manifest, body: body }), 'application/json');
  props_().deleteProperty('CHANGED');
  props_().setProperty('LAST_BACKUP', manifest.created);
  return { name: name, manifest: manifest };
}

function openBackup_(name) {
  var match = backups_().filter(function (f) { return f.getName() === name; })[0];
  if (!match) fail_('not_found');
  var file = JSON.parse(match.getBlob().getDataAsString());
  var m = file.manifest;
  if (!m || m.app !== APP || m.schema !== SCHEMA || hash_(file.body) !== m.sha256) fail_('backup_invalid');
  return { manifest: m, tables: JSON.parse(file.body) };
}

function preview_(name) {
  var b = openBackup_(name);
  var current = {};
  TABLES.forEach(function (t) { current[t] = rows_(sheet_(t), 1).length; });
  return { manifest: b.manifest, current: current };
}

/** Takes a safety backup first, then replaces every table through the journal. */
function restore_(name, confirm) {
  if (confirm !== 'RESTORE') fail_('confirmation_required');
  var b = openBackup_(name);
  backup_('before-restore');
  var revision = revision_() + 1;
  var ops = [];
  TABLES.forEach(function (t) {
    var keep = {};
    (b.tables[t] || []).forEach(function (r) {
      var v = JSON.parse(JSON.stringify(r));
      delete v._rev;
      delete v.id;
      keep[r.id] = true;
      ops.push({ c: t, id: r.id, v: v, rev: revision });
    });
    rows_(sheet_(t), 1).forEach(function (r) { if (!keep[r[0]]) ops.push({ c: t, id: String(r[0]), v: null, rev: revision }); });
  });
  journal_(ops, revision);
  apply_(ops);
  finishJournal_(revision);
  return { revision: revision };
}

function status_() {
  return {
    lastScan: props_().getProperty('LAST_SCAN'),
    lastBackup: props_().getProperty('LAST_BACKUP'),
    triggers: ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); }),
    users: Object.keys(users_()).length,
    revision: revision_()
  };
}

// ── Setup and schedules (run from the editor or by triggers) ──

/** Safe to run again: creates only what is missing and never clears anything. */
function setup() {
  var p = props_();
  var root = p.getProperty('ROOT') ? DriveApp.getFolderById(p.getProperty('ROOT')) : DriveApp.createFolder('Personal Wealth Studio');
  p.setProperty('ROOT', root.getId());
  var folders = JSON.parse(p.getProperty('FOLDERS') || '{}');
  function ensure(parent, name) {
    if (folders[name]) return DriveApp.getFolderById(folders[name]);
    var it = parent.getFoldersByName(name);
    var f = it.hasNext() ? it.next() : parent.createFolder(name);
    folders[name] = f.getId();
    p.setProperty('FOLDERS', JSON.stringify(folders));
    return f;
  }
  FOLDERS.forEach(function (n) { ensure(root, n); });
  var processed = ensure(root, '02 - Processed Documents');
  PROCESSED.forEach(function (n) { ensure(processed, n); });
  var data = ensure(root, '04 - Data');
  [['BOOK_DATA', 'Wealth Studio - Financial Data'], ['BOOK_INTEL', 'Wealth Studio - Document Intelligence']].forEach(function (b) {
    if (p.getProperty(b[0])) return;
    var book = SpreadsheetApp.create(b[1]);
    DriveApp.getFileById(book.getId()).moveTo(data);
    p.setProperty(b[0], book.getId());
  });
  TABLES.forEach(function (t) { sheet_(t); });
  sheet_('_journal', ['chunk']);
  sheet_('_files', FILE_HEADER);

  var have = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  if (have.indexOf('scheduledScan') < 0) ScriptApp.newTrigger('scheduledScan').timeBased().everyMinutes(15).create();
  if (have.indexOf('dailyBackup') < 0) ScriptApp.newTrigger('dailyBackup').timeBased().everyDays(1).atHour(2).create();
}

/** Registers new Inbox files. Reading them happens in a signed-in browser. */
function scheduledScan() { withLock_(scanInbox_); }

function dailyBackup() {
  withLock_(function () { if (props_().getProperty('CHANGED')) backup_('daily'); });
  sweepSessions_();
}
