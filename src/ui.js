// ===== ESTADO =====
// La app no lleva datos de ningún equipo: jornadas, calendario, capitanas, etc. salen del Excel conectado
// (pestañas de jornada y pestaña oculta «APP») y de la federación.
const LS_KEY = 'apolo-partidos-v1';

function defaultState() {
  return { settings: { sid: DEFAULT_SID, half: 45, clientId: '' }, sheets: [], current: null, matches: {}, extrasPool: [], stats: { v: 3, at: 0, sums: {} },
    ui: { tab: 'match', step: 'previa', stab: 'equipo', sort: 'min', dir: -1 } };
}
let S = defaultState();
const UI = { sheet: null, sync: null, syncMsg: '', loading: {}, statsProgress: null, err: {}, pickIn: null, toast: null };
let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { localStorage.setItem(LS_KEY, JSON.stringify(S)); } catch (e) {} }, 250);
}
const H = () => +S.settings.half || 45;
const cur = () => (S.current != null ? S.matches[S.current] : null);
const sheetById = id => S.sheets.find(s => String(s.id) === String(id));
function touch(m, rerender = true) { if (m) { m.dirty = true; autoCaptain(m); } persist(); if (rerender) render(); }
const uid = () => Math.random().toString(36).slice(2, 9);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = s => document.querySelector(s);
const rmap = m => Object.fromEntries(m.roster.map(p => [p.id, p]));
const short = n => { const p = String(n).split(/\s+/); return p.length > 1 ? p[0][0] + '. ' + p.slice(1).join(' ') : n; };
const title = s => { const t = String(s).toLowerCase(); return t.replace(/(^|[\s.'-])(\p{L})/gu, (a, b, c) => b + c.toUpperCase()); };

// ===== GOOGLE: inicio de sesión en el navegador + API de Google Sheets =====
const CLIENT_ID_DEFAULT = '634935377819-d73m1hp8oqbo1c6mc2mhr7qr17b7aptl.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/userinfo.email';
const AUTH_KEY = 'apolo-auth', FFCV_KEY = 'apolo-ffcv', FFCV_IMPORT_KEY = 'apolo-ffcv-import';
const AUTH = { token: null, exp: 0, hint: '', everIn: false };
const SILENT_KEY = 'apolo-silent', SILENT_FAIL_KEY = 'apolo-silent-fail';
let FFCV_SNAP = null;
let mcpState = 'waiting';
let resumeAfterLogin = '', pendingInteractive = null;
const ready = () => !!AUTH.token && AUTH.exp > Date.now() + 20000;
const clientId = () => str(S.settings.clientId) || CLIENT_ID_DEFAULT;
const redirectUri = () => location.origin + location.pathname;
function loadAuth() { try { const a = JSON.parse(localStorage.getItem(AUTH_KEY) || 'null'); if (a) { AUTH.hint = a.hint || ''; AUTH.everIn = !!(a.everIn || a.token); if (a.exp > Date.now()) { AUTH.token = a.token; AUTH.exp = a.exp; } } } catch (e) {} }
// Renovar sin pedir nada: Google devuelve un token nuevo al momento si sigues con la sesión abierta en este móvil
const silentFailedRecently = () => { try { return Date.now() - (+localStorage.getItem(SILENT_FAIL_KEY) || 0) < 10 * 60000; } catch (e) { return false; } };
const canSilent = () => AUTH.everIn && !silentFailedRecently() && navigator.onLine !== false;
async function fetchHint() {
  if (AUTH.hint || !AUTH.token) return;
  try { const r = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: 'Bearer ' + AUTH.token } }); if (r.ok) { const j = await r.json(); if (j.email) { AUTH.hint = j.email; saveAuth(); } } } catch (e) {}
}
function saveAuth() { try { localStorage.setItem(AUTH_KEY, JSON.stringify(AUTH)); } catch (e) {} }
function captureRedirect() {
  const h = location.hash.slice(1); if (!h) return;
  if (h.startsWith('ffcv=')) { try { localStorage.setItem(FFCV_IMPORT_KEY, decodeURIComponent(h.slice(5))); } catch (e) {} }
  else {
    const p = new URLSearchParams(h);
    let silent = false; try { silent = !!sessionStorage.getItem(SILENT_KEY); sessionStorage.removeItem(SILENT_KEY); } catch (e) {}
    if (p.get('access_token')) { AUTH.token = p.get('access_token'); AUTH.exp = Date.now() + (+p.get('expires_in') || 3600) * 1000; AUTH.everIn = true; saveAuth(); resumeAfterLogin = p.get('state') || ''; try { localStorage.removeItem(SILENT_FAIL_KEY); } catch (e) {} }
    else if (p.get('error')) {
      if (silent) { // no se pudo renovar sola: se pide entrar (y si ibas a guardar, se abre ya la pantalla de Google)
        try { localStorage.setItem(SILENT_FAIL_KEY, String(Date.now())); } catch (e) {}
        if (p.get('state') === 'save') pendingInteractive = 'save';
      } else UI.err.auth = 'Google no ha dado acceso (' + p.get('error') + ').';
    }
  }
  history.replaceState(null, '', location.pathname + location.search);
}
function signIn(state = '', { silent = canSilent() } = {}) {
  if (!clientId()) { S.ui.tab = 'settings'; UI.err.auth = 'Falta el ID de cliente de Google: pégalo en Ajustes.'; render(); return; }
  try { localStorage.setItem(LS_KEY, JSON.stringify(S)); } catch (e) {}
  const o = { client_id: clientId(), redirect_uri: redirectUri(), response_type: 'token', scope: SCOPE, include_granted_scopes: 'true', state };
  if (silent) o.prompt = 'none'; else if (!AUTH.hint) o.prompt = 'select_account';
  if (AUTH.hint) o.login_hint = AUTH.hint;
  try { if (silent) sessionStorage.setItem(SILENT_KEY, '1'); else sessionStorage.removeItem(SILENT_KEY); } catch (e) {}
  const q = new URLSearchParams(o);
  location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + q.toString();
}
function signOut() { AUTH.token = null; AUTH.exp = 0; AUTH.everIn = false; saveAuth(); mcpState = 'none'; render(); }
function errText(e) {
  const c = e && e.code;
  if (c === 'needs_reauth') return 'Tu sesión de Google ha caducado. Vuelve a entrar con Google para guardar.';
  if (c === 'forbidden') return 'Tu cuenta de Google no tiene permiso para editar esta hoja.';
  if (c === 'not_found') return 'No encuentro la hoja de cálculo. Revisa el enlace en Ajustes.';
  if (c === 'offline') return 'No hay conexión a internet. Lo apuntado queda guardado en el móvil; guarda cuando vuelvas a tener cobertura.';
  if (c === 'tool_error') return 'Google Sheets respondió con un error: ' + String(e.message || '').slice(0, 160);
  if (c === 'server_unavailable') return 'Google Sheets no responde ahora mismo. Prueba otra vez en unos segundos.';
  return (e && e.message) ? String(e.message).slice(0, 180) : 'Error desconocido';
}
async function gfetch(path, opts = {}) {
  if (!ready()) { mcpState = 'none'; throw { code: 'needs_reauth' }; }
  let r;
  try { r = await fetch('https://sheets.googleapis.com/v4/spreadsheets/' + path, { ...opts, headers: { Authorization: 'Bearer ' + AUTH.token, 'Content-Type': 'application/json' } }); }
  catch (e) { throw { code: navigator.onLine === false ? 'offline' : 'server_unavailable', retryable: navigator.onLine !== false }; }
  if (r.status === 401) { AUTH.token = null; saveAuth(); mcpState = 'none'; throw { code: 'needs_reauth' }; }
  if (!r.ok) {
    let msg = ''; try { msg = (await r.json()).error.message; } catch (e) {}
    throw { code: r.status === 403 ? 'forbidden' : r.status === 404 ? 'not_found' : (r.status >= 500 || r.status === 429) ? 'server_unavailable' : 'tool_error', message: msg || ('HTTP ' + r.status), retryable: r.status >= 500 || r.status === 429 };
  }
  return r.json();
}
const enc = encodeURIComponent;
const S_ = i => (i && i.sid) || sid(); // permite leer/escribir en otro Excel (p. ej. el principal)
const TOOLS = {
  get_spreadsheet: i => gfetch(`${S_(i)}?fields=${enc('properties.title,sheets.properties(sheetId,title,hidden,gridProperties)')}`),
  get_values: i => gfetch(`${S_(i)}/values/${enc(i.range)}`),
  batch_get: i => gfetch(`${S_(i)}/values:batchGet?${i.ranges.map(r => 'ranges=' + enc(r)).join('&')}`),
  update_values: i => gfetch(`${S_(i)}/values/${enc(i.range)}?valueInputOption=RAW`, { method: 'PUT', body: JSON.stringify({ values: i.values }) }),
  update_formulas: i => gfetch(`${S_(i)}/values/${enc(i.range)}?valueInputOption=USER_ENTERED`, { method: 'PUT', body: JSON.stringify({ values: i.formulas }) }),
  clear_values: i => gfetch(`${S_(i)}/values/${enc(i.range)}:clear`, { method: 'POST', body: '{}' }),
  update_spreadsheet: i => gfetch(`${S_(i)}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests: i.requests }) }),
};
async function call(tool, input = {}, { read = false } = {}) {
  if (fedOnly() && !(input && input.sid)) throw { message: 'Este equipo va sin Excel.' };
  try { return await TOOLS[tool](input); }
  catch (e) {
    if (read && e && e.retryable) { await new Promise(r => setTimeout(r, 900 + Math.random() * 900)); return TOOLS[tool](input); }
    throw e;
  }
}
// Equipo sin Excel: su identificador es «ffcv:<código del equipo>»
const fedOnly = () => /^ffcv:/.test(str(S.settings.sid));
const sid = () => { const v = str(S.settings.sid); const m = v.match(/\/d\/([a-zA-Z0-9_-]+)/); return m ? m[1] : v; };
async function readRows(t) { const p = await call('get_values', { range: `${qs(t)}!A1:M140` }, { read: true }); return (p && p.values) || []; }
const CIT_FORMULA = '=IF(D10="";"";D10-TIME(1;15;0))';
// Rellena lugar, fecha y hora vacíos con lo que haya en el Excel
function infoFromLayout(m, L) {
  let ch = false;
  const set = (k, v) => { if (v && !str(m.info[k])) { m.info[k] = v; ch = true; } };
  set('lugar', str(L.lugar)); set('fecha', parseFecha(L.fecha)); set('hora', stripH(L.hora));
  if (ch) m.info.cit = citOf(m.info.hora);
  return ch;
}
// Celdas «POSITIVO: …» y «A MEJORAR: …» con la etiqueta en negrita
function labelCells(shId, L, texts) {
  const out = [];
  for (const [row, label, txt] of [[L.pos, 'POSITIVO:', texts.pos], [L.mej, 'A MEJORAR:', texts.mej]]) {
    if (row == null || row < 0) continue;
    const t = str(txt); const v = t ? `${label} ${t}` : label;
    const runs = [{ startIndex: 0, format: { bold: true } }]; if (t) runs.push({ startIndex: label.length, format: { bold: false } });
    out.push({ updateCells: { start: { sheetId: shId, rowIndex: row, columnIndex: 0 }, rows: [{ values: [{ userEnteredValue: { stringValue: v }, textFormatRuns: runs }] }], fields: 'userEnteredValue,textFormatRuns' } });
  }
  return out;
}
// Fila de notas de VALORACIONES: rango y valores (null = casilla que no se toca)
function valRow(L, get) {
  const cols = Object.entries(L.valCols || {}); if (L.val == null || L.val < 0 || !cols.length) return null;
  const lo = Math.min(...cols.map(x => x[1])), hi = Math.max(...cols.map(x => x[1]));
  const row = Array(hi - lo + 1).fill(null); for (const [k, ci] of cols) row[ci - lo] = get(k);
  return [`${colL(lo)}${L.val + 3}:${colL(hi)}${L.val + 3}`, [row]];
}
async function writeVals(range, values) { return call('update_values', { range, values }); }

// ---- Datos de la federación, guardados en la pestaña oculta "FFCV" del Excel ----
const campoKey = n => noacc(up(str(n))).replace(/[^A-Z0-9]+/g, ' ').trim();
function parseFfcvRows(rows) {
  const s = { at: '', clas: [], matches: [], sanc: [], teams: [], cal: [], fix: [], kits: {}, campos: {} };
  // la jornada a veces llega con formato de fecha (celda con formato antiguo): 1900-01-04 = 5
  const toJ = v => { const m = str(v).match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 864e5) : +v; };
  for (const r of rows || []) {
    const k = r[0], v = r.slice(1);
    if (k === 'at') s.at = v[0];
    else if (k === 'C') s.clas.push([+v[0], str(v[1]), str(v[2]), +v[3], +v[4], +v[5], +v[6], +v[7], +v[8], +v[9], str(v[10]), str(v[11])]);
    else if (k === 'M') s.matches.push([toJ(v[0]), str(v[1]), str(v[2]), str(v[3]), str(v[4]), str(v[5]), str(v[6]), str(v[7])]);
    else if (k === 'Q') s.kits[str(v[0])] = [[str(v[1]), str(v[2])], [str(v[3]), str(v[4])]];
    else if (k === 'F') s.fix.push([toJ(v[0]), str(v[1]), str(v[2]), str(v[3]), str(v[4]), str(v[5]), str(v[6]), str(v[7]), str(v[8]), str(v[9]), str(v[10])]);
    else if (k === 'G') s.campos[campoKey(v[0])] = { dir: str(v[1]), loc: str(v[2]), cp: str(v[3]), lat: str(v[4]), lng: str(v[5]) };
    else if (k === 'K') s.cal.push([toJ(v[0]), str(v[1]), str(v[2]), str(v[3]), str(v[4]), str(v[5]), str(v[6]), str(v[7])]);
    else if (k === 'S') s.sanc.push([str(v[0]), str(v[1]), str(v[2]), str(v[3]), str(v[4]), str(v[5]), +v[6] || 0, str(v[7])]);
    else if (k === 'T') s.teams.push({ cod: str(v[0]), name: str(v[1]), es: str(v[2]).split(',').filter(Boolean), pl: [], staff: [] });
    else if (k === 'E') { const t = s.teams.find(x => x.cod === str(v[0])); if (t) t.staff.push(str(v[1])); }
    else if (k === 'P') { const t = s.teams.find(x => x.cod === str(v[0])); if (t) t.pl.push([str(v[1]), str(v[2]), str(v[3]), ...v.slice(4, 13).map(x => +x || 0)]); }
  }
  return s.clas.length ? s : null;
}
// Equipo en la federación de cada Excel (el juvenil, fijo; los demás, el que se eligió al añadirlo)
const ffcvCfg = () => S.settings.ffcv || null;
const ourCod = () => (ffcvCfg() || {}).team || '';
// ===== HOJA DE LA APP («Stats Apolo app»): equipos, avisos y plantilla, fuera de los Excel de los equipos =====
const APP_SHEET = '115JBmwTorpoUj9YwHPhcnxXSuiptudySyMDFVE_tE2w'; // «Stats Apolo app»
const appSid = () => str(S.appSid === undefined ? APP_SHEET : S.appSid);
const sheetIdOf = v => { const m = str(v).match(/\/d\/([a-zA-Z0-9_-]{20,})/); return m ? m[1] : (/^[a-zA-Z0-9_-]{20,}$/.test(str(v)) ? str(v) : ''); };
const TEAM_COLS = ['id', 'excel', 'ffcv', 'titulo', 'capMode', 'captains', 'half', 'orden'];
let TEAMROWS = null; // filas de EQUIPOS tal como están en la hoja
async function loadTeamsFromApp() {
  if (!appSid() || !ready()) return;
  let rows;
  try { rows = (await call('get_values', { range: `'EQUIPOS'!A1:H200`, sid: appSid() }, { read: true })).values || []; } catch (e) { UI.err.app = 'No se pudo leer la hoja de la app: ' + errText(e); return; }
  UI.err.app = null;
  const head = rows[0] && rows[0][0] === 'id' ? rows[0] : TEAM_COLS; const ix = k => head.indexOf(k);
  TEAMROWS = rows.slice(rows[0] && rows[0][0] === 'id' ? 1 : 0).filter(r => r[ix('id')]).map(r => Object.fromEntries(TEAM_COLS.map(k => [k, r[ix(k)] ?? ''])));
  const J = v => { try { return JSON.parse(v); } catch (e) { return null; } };
  const apply = (st, r) => { st.sid = r.id; const f = J(r.ffcv); if (f) st.ffcv = f; if (r.titulo) st.sheetTitle = r.titulo; if (r.capMode) st.capMode = r.capMode; const c = J(r.captains); if (Array.isArray(c)) st.captains = c; if (+r.half) st.half = +r.half; };
  for (const r of TEAMROWS) {
    if (r.id === sid()) apply(S.settings, r);
    else { S.profiles = S.profiles || {}; const p = (S.profiles[r.id] = S.profiles[r.id] || { settings: {} }); p.settings = p.settings || {}; apply(p.settings, r); }
  }
  // equipos que solo estaban en el móvil: se apuntan en la hoja
  const known = new Set(TEAMROWS.map(r => r.id));
  const local = [...(sid() ? [[sid(), S.settings]] : []), ...Object.entries(S.profiles || {}).map(([id, p]) => [id, p.settings || {}])];
  for (const [id, st] of local) if (!known.has(id)) await saveTeamRow(id, st).catch(() => {});
  persist();
}
const teamRowOf = (id, st) => [id, /^ffcv:/.test(id) ? '' : id, st.ffcv ? JSON.stringify(st.ffcv) : '', st.sheetTitle || '', st.capMode || '', JSON.stringify(st.captains || []), String(st.half || 45), String(((TEAMROWS || []).find(r => r.id === id) || {}).orden || (TEAMROWS || []).length + 1)];
async function saveTeamRow(id, st) {
  if (!appSid() || !ready()) return;
  const rows = (await call('get_values', { range: `'EQUIPOS'!A1:A200`, sid: appSid() }, { read: true })).values || [];
  if (!rows.length) await call('update_values', { range: `'EQUIPOS'!A1:H1`, values: [TEAM_COLS], sid: appSid() });
  const i = rows.findIndex(r => r[0] === id); const r = i >= 0 ? i + 1 : Math.max(rows.length, 1) + 1;
  await call('update_values', { range: `'EQUIPOS'!A${r}:H${r}`, values: [teamRowOf(id, st)], sid: appSid() });
  TEAMROWS = null;
}
async function removeTeamRow(id) {
  if (!appSid() || !ready()) return;
  const meta = await call('get_spreadsheet', { sid: appSid() }, { read: true }); const sh = meta.sheets.map(x => x.properties).find(x => x.title === 'EQUIPOS'); if (!sh) return;
  const rows = (await call('get_values', { range: `'EQUIPOS'!A1:A200`, sid: appSid() }, { read: true })).values || [];
  const i = rows.findIndex(r => r[0] === id); if (i < 1) return;
  await call('update_spreadsheet', { requests: [{ deleteDimension: { range: { sheetId: sh.sheetId, dimension: 'ROWS', startIndex: i, endIndex: i + 1 } } }], sid: appSid() });
}
// Ajustes del equipo (federación, capitanas, duración) → su fila de EQUIPOS
let appCfgTimer = null;
function saveAppConfig() { clearTimeout(appCfgTimer); appCfgTimer = setTimeout(() => { if (sid()) saveTeamRow(sid(), S.settings).catch(() => {}); }, 600); }
async function loadAppConfig() {}
function appSheetCard() {
  return `<div class="card"><h3 class="h3">Hoja de la app</h3>
    ${appSid() && !UI.editApp ? `<div class="locked">${IC.check2}<b>${esc(S.appTitle || 'Stats Apolo app')}</b></div>
      <p class="muted small">Aquí se guardan tus equipos y sus ajustes, los avisos y la plantilla para Excels nuevos.</p>
      <div class="acts"><a class="btn ghost" href="https://docs.google.com/spreadsheets/d/${esc(appSid())}/edit" target="_blank" rel="noopener">Abrir</a><button class="btn ghost" data-act="appEdit">Cambiar</button></div>`
    : `<p class="muted small">Pega el enlace de tu hoja «Stats Apolo app». Ahí se guardan tus equipos, los avisos y la plantilla.</p>
      ${field('Enlace', `<input id="appInput" value="" placeholder="https://docs.google.com/spreadsheets/d/…" autocapitalize="off" autocorrect="off">`)}
      <div class="acts"><button class="btn primary" data-act="appConnect">${ready() ? 'Conectar' : 'Entrar con Google y conectar'}</button>${appSid() ? '<button class="btn ghost" data-act="appCancel">Cancelar</button>' : ''}</div>`}
    ${UI.err.app ? `<p class="muted small">${esc(UI.err.app)}</p>` : ''}</div>`;
}
const isOurs = n => { const c = ffcvCfg(); return c && c.name ? rivalKey(n) === rivalKey(c.name) : /apolo/i.test(str(n)); };
// Id del Excel principal (juvenil): ahí está la pestaña AVISOS que lee el proceso de GitHub
const mainSid = () => appSid();
const ffcvKey = () => FFCV_KEY + ':' + sid();
function loadFfcvCache() { try { FFCV_SNAP = JSON.parse(localStorage.getItem(ffcvKey()) || 'null'); } catch (e) {} }
async function loadFfcv() {
  {
    const c = ffcvCfg(); if (!c) { FFCV_SNAP = null; return; }
    try {
      const r = await fetch(`data/ffcv/${c.team}.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!r.ok) return;
      const j = await r.json(); if (!FFCV_SNAP || !j.at || !FFCV_SNAP.at || Date.parse(j.at) >= Date.parse(FFCV_SNAP.at) || ffcvCfg().team !== (j.cfg || {}).team) applyFfcvJson(j);
    } catch (e) {}
  }
}
async function importFfcvIfPending() {
  let raw = null; try { raw = localStorage.getItem(FFCV_IMPORT_KEY); } catch (e) {}
  if (!raw) return;
  try {
    const rows = JSON.parse(raw);
    const meta = await call('get_spreadsheet');
    let sh = (meta.sheets || []).find(s => s.properties.title === 'FFCV');
    if (!sh) { const r = await call('update_spreadsheet', { requests: [{ addSheet: { properties: { title: 'FFCV', hidden: true, gridProperties: { rowCount: rows.length + 100, columnCount: 14 } } } }] }); sh = { properties: r.replies[0].addSheet.properties }; }
    else if ((sh.properties.gridProperties || {}).rowCount < rows.length + 1) await call('update_spreadsheet', { requests: [{ updateSheetProperties: { properties: { sheetId: sh.properties.sheetId, gridProperties: { rowCount: rows.length + 100, columnCount: 14 } }, fields: 'gridProperties.rowCount,gridProperties.columnCount' } }] });
    await call('clear_values', { range: `'FFCV'!A1:N5000` });
    await writeVals(`'FFCV'!A1:M${rows.length}`, rows);
    localStorage.removeItem(FFCV_IMPORT_KEY);
    UI.toast = { text: 'Datos de la federación actualizados', t: Date.now() };
  } catch (e) { UI.err.ffcv = 'No se pudieron guardar los datos de la federación: ' + errText(e); }
  await loadFfcv();
}

async function initAuth() {
  { const u = new URLSearchParams(location.search); const j0 = u.get('j'); if (j0) try { sessionStorage.setItem('apolo-j', j0); } catch (e) {}
    if (u.get('t')) try { sessionStorage.setItem('apolo-tn', JSON.stringify([u.get('t'), +u.get('n') || 0])); } catch (e) {} }
  loadAuth(); captureRedirect(); loadFfcvCache();
  if (pendingInteractive) { const st = pendingInteractive; pendingInteractive = null; return signIn(st, { silent: false }); }
  // token caducado (dura 1 h): se renueva solo, sin pantalla de Google
  if (!ready() && canSilent() && clientId()) return signIn('', { silent: true });
  mcpState = ready() ? 'ready' : 'none';
  if (ready() && appSid()) { splashMsg('Leyendo tus equipos…'); await loadTeamsFromApp(); if (!sid()) { const f = (TEAMROWS || []).sort((a, b) => (+a.orden || 99) - (+b.orden || 99))[0]; if (f && S.profiles[f.id]) { const st = S.profiles[f.id].settings; delete S.profiles[f.id]; Object.assign(S.settings, st); S.settings.sid = f.id; persist(); } } }
  if (fedOnly()) { S.sheets = []; S.current = null; S.ui.home = true; render(); splashMsg('Datos de la federación…'); await loadFfcv(); render(); deepLink(); return; }
  render();
  if (!ready()) return;
  fetchHint();
  UI.hold = true; // una sola pintada al terminar de cargar, para que no parpadee
  try {
  if (!sid()) { S.ui.tab = 'settings'; S.ui.setTab = appSid() ? 'team' : 'app'; render(); return; }
  splashMsg('Leyendo el Excel…');
  await refreshSheets();
  await loadAppConfig();
  splashMsg('Datos de la federación…');
  await loadFfcv();
  splashMsg('Calculando estadísticas…');
  await loadStats(true);
  let jq = null; try { jq = sessionStorage.getItem('apolo-j'); sessionStorage.removeItem('apolo-j'); } catch (e) {}
  if (location.search) history.replaceState(null, '', location.pathname);
  if (jq && sheetById(jq)) { S.current = +jq; S.ui.tab = 'match'; S.ui.home = false; } else pickStartJornada();
  if (deepLink()) return;
  const m = cur();
  // sin cambios pendientes en el móvil, se vuelve a leer del Excel para tener lo último
  if (S.settings.build) { await loadFfcv(); UI.hold = false; buildTeamExcel(); if (!UI.buildTimer) UI.buildTimer = setInterval(() => { if (S.settings.build && !UI.building) buildTeamExcel(); else if (!S.settings.build) { clearInterval(UI.buildTimer); UI.buildTimer = null; } }, 60000); return; }
  if (!S.sheets.length) { UI.err.sheets = 'Este Excel no tiene hojas de jornada (con nombres tipo «1 - RIVAL»).'; S.ui.tab = 'settings'; S.ui.setTab = 'team'; return; }
  await openMatch(S.current ?? S.sheets[0].id, { reload: !(m && (m.dirty || ['h1', 'ht', 'h2'].includes(m.clock.phase))) });
  } finally { UI.hold = false; render(); }
  if (resumeAfterLogin === 'save' && cur()) saveToSheet(cur());
}
async function refreshSheets() {
  try {
    const p = await call('get_spreadsheet', {}, { read: true });
    const all = (p && p.sheets || []).map(s => ({ id: s.properties.sheetId, title: s.properties.title }));
    const tabs = all.map(x => x.title);
    S.settings.hasAvisos = tabs.includes('AVISOS'); S.settings.hasFfcvTab = tabs.includes('FFCV'); S.settings.hasApp = tabs.includes('APP');
    const list = all.filter(s => /^\s*\d+\s*-/.test(s.title) && !isRestTitle(s.title));
    if (list.length) { S.sheets = list; }
    // si una hoja cambia de nombre (p. ej. al renumerar jornadas), lo guardado en el móvil la sigue
    for (const x of list) {
      const lm = S.matches[x.id]; if (lm && lm.title !== x.title) lm.title = x.title;
      const g = S.stats.sums[x.id]; if (g && g.title !== x.title) { g.title = x.title; g.n = sheetShort(x.title).n; }
    }
    if (p && p.properties) S.settings.sheetTitle = p.properties.title;
    persist();
    UI.err.sheets = null;
  } catch (e) { UI.err.sheets = errText(e); }
  render();
}

// Hojas «N - DESCANSO»: solo marcan en el Excel la jornada en la que no jugamos
const isRestTitle = t => /^\s*\d+\s*-\s*DESCANSO\s*$/i.test(t);
// Citación: siempre 1 h 15 min antes de la hora del partido
const citOf = hora => { const m = str(hora).match(/^(\d{1,2}):(\d{2})/); if (!m) return ''; let t = (+m[1]) * 60 + (+m[2]) - 75; if (t < 0) t += 1440; return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// El lugar se rellena siempre que esté vacío. Fecha y hora solo el mismo día del partido (o al pulsar el botón),
// porque los horarios suelen cambiar durante la semana.
function applyFfcv(m, force = false) {
  const f = ffcvFor(m); if (!f || (m.finalized && !force)) return false;
  const fecha = parseFecha(f.fecha);
  const sameDay = fecha === todayISO();
  const vals = { lugar: lugarFmt(f.campo) };
  if (force || sameDay) { vals.fecha = fecha; vals.hora = f.hora; }
  let ch = false;
  for (const k of Object.keys(vals)) if (vals[k] && (force || !str(m.info[k])) && m.info[k] !== vals[k]) { m.info[k] = vals[k]; ch = true; }
  if (ch) m.autoFill = true; // relleno automático: no cuenta como cambio sin guardar
  return ch;
}
// Copias guardadas en el móvil por versiones anteriores de la app
function migrateMatch(m) {
  if (!FORMATIONS[m.formation] && !ensureFormation(m.formation)) m.formation = DEFAULT_FORMATION;
  if (!m.vals) m.vals = {};
  if (!citOf(m.info.hora)) m.info.cit = '';
  if (m.texts.pos == null) m.texts.pos = ''; if (m.texts.mej == null) m.texts.mej = '';
  markFed(m);
  if (m.finalized === undefined && m.imp && m.imp.score && m.imp.score.final && !m.events.length) m.finalized = true;
  // jornadas guardadas solo con convocatoria/once que una versión anterior tomó por jugadas
  if (!m.finalized && m.clock.phase === 'end' && !m.events.length && m.imp && !(m.imp.score && m.imp.score.final)
      && Object.values(m.ov).every(o => ['min', 'g', 'a', 'gp', 'ta', 'tr'].every(k => !str(o[k])))) { m.clock = { phase: 'pre' }; m.imp = null; m.ov = {}; }
}
function seedMatch(sheet) {
  const L = { players: [], rivalPlayers: [], goals: { ours: [], theirs: [] }, rival: sheetShort(sheet.title).name, team: 'C.D. APOLO' };
  const m = matchFromLayout(sheet, L); m.seed = true; applyFfcv(m); m.dirty = false; return m;
}
async function openMatch(id, { reload = false } = {}) {
  S.current = id; persist();
  const sh = sheetById(id); if (!sh) return render();
  const ex = S.matches[id];
  if (ex) migrateMatch(ex);
  // Sin cambios pendientes en el móvil, se lee siempre del Excel: así una jornada ya jugada aparece como finalizada
  if (ex && !reload && ready() && !(ex.dirty || ['h1', 'ht', 'h2'].includes(ex.clock.phase))) reload = true;
  if (S.matches[id] && !reload) applyFfcv(S.matches[id]);
  if (!S.matches[id] || reload) {
    if (!S.matches[id]) S.matches[id] = seedMatch(sh);
    if (ready()) {
      const hadLocal = !!S.matches[id] && !S.matches[id].seed;
      if (!hadLocal) { UI.loading[id] = true; render(); }
      try {
        const rows = await readRows(sh.title); const L = parseLayout(rows);
        const prev = S.matches[id];
        const m = matchFromLayout(sh, L);
        // conserva extras añadidos en la app que aún no están en el Excel
        if (prev && !reload) for (const p of prev.roster) if (p.extra && !m.roster.some(q => q.id === p.id)) m.roster.push(p);
        applyFfcv(m); markFed(m);
        S.matches[id] = m; S.stats.sums[id] = summarize(sh, L, awayOf(sh.title)); UI.err.match = null;
      } catch (e) { UI.err.match = errText(e); }
      UI.loading[id] = false; persist();
    }
  }
  const mm0 = S.matches[id];
  if (mm0 && !reload && ready() && !mm0.finalized) readRows(sh.title).then(rows => { if (infoFromLayout(mm0, parseLayout(rows))) { persist(); render(); } }).catch(() => {});
  const mm = S.matches[id];
  if (mm) { prefillRival(mm); autoCaptain(mm); if (!mm.finalized) S.ui.step = autoStep(mm); }
  render();
}
// Paso en el que se abre una jornada: el siguiente pendiente
function autoStep(m) {
  const ph = m.clock.phase;
  if (ph === 'h1' || ph === 'ht' || ph === 'h2') return 'directo';
  if (ph === 'end') return 'cierre';
  const nCalled = m.roster.filter(p => m.called[p.id]).length;
  const nLine = Object.values(m.lineup).filter(id => m.called[id]).length;
  if (nLine >= fSize(m.formation)) return 'directo';
  if (nCalled > 0) return 'once';
  return 'previa';
}
// Rival de la jornada según la federación
function ffcvRivalTeam(m) {
  if (!FFCV_SNAP) return null; const f = ffcvFor(m); if (!f) return null;
  const c = teamByName(isOurs(f.local) ? f.visit : f.local); if (!c) return null;
  return { clas: c, team: FFCV_SNAP.teams.find(x => x.cod === c[1]) || { pl: [], es: [] } };
}
// Destacadas de la federación: goleadoras y jugadoras con tarjetas. Se muestran como sugerencia (fed: true)
// y NO se guardan en el Excel hasta que las modificas (nota, posición, goles, tarjetas…).
// Goles y tarjetas de la ficha quedan a 0: son los de este partido; lo de la temporada va en la nota.
const rpKey = p => str(p.dorsal) ? 'd' + str(p.dorsal) : 'n' + up(p.name);
function ffcvPicks(r) {
  const P = r.team.pl.map(p => ({ n: p[0], d: p[1], pos: p[2], g: p[5], pen: p[6], y: p[8], rr: p[9] }));
  const picked = [];
  for (const p of P.filter(p => p.g > 0).sort((a, b) => b.g - a.g).slice(0, 4)) picked.push({ p, tag: 'Goleadora', info: `${p.g} gol${p.g > 1 ? 'es' : ''}${p.pen ? ` (${p.pen} pen.)` : ''}` });
  for (const p of P.filter(p => p.y >= 2 || p.rr > 0).sort((a, b) => (b.rr * 3 + b.y) - (a.rr * 3 + a.y)).slice(0, 4)) {
    const txt = [p.y ? `${p.y} amarilla${p.y > 1 ? 's' : ''}` : '', p.rr ? `${p.rr} roja${p.rr > 1 ? 's' : ''}` : ''].filter(Boolean).join(', ');
    const ex = picked.find(x => x.p === p); if (ex) ex.info += ' · ' + txt; else picked.push({ p, tag: '', info: txt });
  }
  const posMap = { P: 'POR', MD: 'MC', MI: 'MC' };
  return picked.slice(0, 8).map(({ p, tag, info }) => ({ name: up(nameFmt(p.n)), dorsal: p.d, pos: posMap[p.pos] || p.pos || '', goals: 0, y: 0, r: 0, tag, info, note: '', fed: true }));
}
// Marca como «de la federación» las destacadas sin nada tuyo (copias antiguas o filas que ya estaban en el Excel)
function markFed(m) {
  for (const p of m.rival.players) if (p.tag === undefined) Object.assign(p, splitNote(p.note)); // copias antiguas con «Goleadora · 6 goles» en la nota
  const r = ffcvRivalTeam(m); const fp = r ? r.team.pl.map(p => ({ d: str(p[1]), n: up(nameFmt(p[0])) })) : [];
  for (const p of m.rival.players) {
    if (p.fed !== undefined) continue;
    const blankStats = !(+p.goals) && !(+p.y) && !(+p.r);
    const words = up(p.name).split(/\s+/).filter(w => w.length >= 4);
    const inFfcv = fp.some(x => x.d === str(p.dorsal) && (x.n === up(p.name) || words.some(w => x.n.includes(w))));
    p.fed = blankStats && inFfcv && !str(p.note);
  }
}
function prefillRival(m) {
  if (m.finalized) return false;
  const r = ffcvRivalTeam(m); if (!r) return false;
  let changed = false;
  if (!str(m.rival.formation)) {
    const cnt = r.team.es.reduce((o, e) => (o[e] = (o[e] || 0) + 1, o), {});
    const es = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0];
    if (es) { m.rival.formation = es[0].replace(/-/g, '.'); m.autoFill = true; changed = true; }
  }
  const hide = (S.rivalHide || {})[m.sheetId] || [];
  const have = new Set(m.rival.players.map(rpKey));
  for (const p of ffcvPicks(r)) {
    if (m.rival.players.length >= 11) break;
    const k = rpKey(p); if (have.has(k) || hide.includes(k)) continue;
    m.rival.players.push(p); have.add(k); changed = true;
  }
  return changed;
}

// ===== GUARDAR EN EL EXCEL =====
async function saveToSheet(m) {
  if (UI.sync === 'saving') return;
  if (!ready()) { signIn('save'); return; }
  UI.sync = 'saving'; UI.syncMsg = 'Leyendo la hoja…'; render();
  const step = t => { UI.syncMsg = t; render(); };
  try {
    const t = m.title, shId = m.sheetId, Hh = H();
    let rows = await readRows(t); let L = parseLayout(rows);
    infoFromLayout(m, L); // lo que ya esté en el Excel (p. ej. la revisión del martes) no se pisa con vacíos
    const rowKey = p => pkey(p.name, p.dorsal);
    const findRow = (L, p) => L.players.find(r => !r.blank && rowKey(r) === p.id) || L.players.find(r => !r.blank && up(r.name) === up(p.name));
    const extrasNeeded = m.roster.filter(p => m.called[p.id] && !findRow(L, p));
    const blanks = L.players.filter(r => r.blank);
    const need = extrasNeeded.length - blanks.length;
    if (need > 0) {
      step(`Creando ${need} fila${need > 1 ? 's' : ''} nueva${need > 1 ? 's' : ''}…`);
      const at = L.total; // índice 0 de la fila de totales: las nuevas quedan justo debajo de la última jugadora
      await call('update_spreadsheet', { spreadsheetId: sid(), requests: [
        { insertDimension: { range: { sheetId: shId, dimension: 'ROWS', startIndex: at, endIndex: at + need }, inheritFromBefore: true } },
        { copyPaste: { source: { sheetId: shId, startRowIndex: at - 1, endRowIndex: at, startColumnIndex: 0, endColumnIndex: 13 },
          destination: { sheetId: shId, startRowIndex: at, endRowIndex: at + need, startColumnIndex: 0, endColumnIndex: 13 }, pasteType: 'PASTE_FORMAT' } },
      ] });
      const fill = extrasNeeded.slice(blanks.length);
      await writeVals(`${qs(t)}!A${at + 1}:B${at + need}`, fill.map(p => [p.name, toCell(p.dorsal)]));
      rows = await readRows(t); L = parseLayout(rows);
    }
    // casillas para jugadoras extra en filas vacías existentes
    const freeRows = L.players.filter(r => r.blank);
    const assign = {};
    for (const p of m.roster.filter(p => m.called[p.id] && !findRow(L, p))) { const r = freeRows.shift(); if (r) assign[r.idx] = p; }
    step('Preparando columnas…');
    const fmtReq = [];
    if (!L.hasCap) {
      fmtReq.push({ copyPaste: { source: { sheetId: shId, startRowIndex: L.hdr, endRowIndex: L.total + 1, startColumnIndex: 8, endColumnIndex: 9 },
        destination: { sheetId: shId, startRowIndex: L.hdr, endRowIndex: L.total + 1, startColumnIndex: 12, endColumnIndex: 13 }, pasteType: 'PASTE_FORMAT' } });
      fmtReq.push({ updateDimensionProperties: { range: { sheetId: shId, dimension: 'COLUMNS', startIndex: 12, endIndex: 13 }, properties: { pixelSize: 50 }, fields: 'pixelSize' } });
      fmtReq.push({ updateBorders: { range: { sheetId: shId, startRowIndex: L.hdr, endRowIndex: L.hdr + 1, startColumnIndex: 12, endColumnIndex: 13 }, top: { style: 'SOLID', width: 1, colorStyle: { rgbColor: {} } } } });
    }
    // CAP con casilla de verificación, igual que MVP
    fmtReq.push({ setDataValidation: { range: { sheetId: shId, startRowIndex: L.hdr + 1, endRowIndex: L.total, startColumnIndex: 12, endColumnIndex: 13 }, rule: { condition: { type: 'BOOLEAN' }, showCustomUi: true } } });
    // POSITIVO / A MEJORAR: etiqueta en negrita + texto
    fmtReq.push(...labelCells(shId, L, m.texts));
    if (citOf(m.info.hora)) fmtReq.push({ repeatCell: { range: { sheetId: shId, startRowIndex: 9, endRowIndex: 11, startColumnIndex: 3, endColumnIndex: 4 }, cell: { userEnteredFormat: { numberFormat: { type: 'TIME', pattern: 'hh:mm' } } }, fields: 'userEnteredFormat.numberFormat' } });
    if (fmtReq.length) await call('update_spreadsheet', { spreadsheetId: sid(), requests: fmtReq });
    // hora como hora de verdad (como en tu Excel) y la citación con la fórmula: 1 h 15 antes, vacía si no hay hora
    if (citOf(m.info.hora)) await call('update_formulas', { spreadsheetId: sid(), range: `${qs(t)}!D10:D11`, formulas: [[m.info.hora], [CIT_FORMULA]] });
    await call('update_formulas', { spreadsheetId: sid(), range: `${qs(t)}!E${L.total + 1}`, formulas: [[`=SUM(E${L.hdr + 2}:E${L.total})`]] });

    step('Escribiendo jugadoras…');
    const comp = compute(m, Hh);
    const block = [[null, null, null, null, null, null, null, null, null, null, null, null, 'CAP']];
    for (const r of L.players) {
      const p = r.blank ? assign[r.idx] : (m.roster.find(q => q.id === rowKey(r)) || m.roster.find(q => up(q.name) === up(r.name)));
      if (!p) { block.push(Array(13).fill(null)); continue; } // fila que la app no conoce: no se toca
      const st = finalStats(m, comp, p.id);
      const v = playerRowValues(p, st);
      if (!r.blank) { v[0] = null; v[1] = null; } // no tocamos nombre ni dorsal de la plantilla
      block.push(v);
    }
    const sc = scoreStrings(m, comp, awayOf(m.title));
    const gr = goalRows(m, Hh);
    const pad = (arr, n, w) => { const o = arr.slice(0, n).map(r => r.slice()); while (o.length < n) o.push(Array(w).fill('')); return o; };
    const writes = [
      [`${qs(t)}!A${L.hdr + 1}:M${L.total}`, block],
      [`${qs(t)}!D8:D9`, [[m.info.lugar || null], [fmtFecha(m.info.fecha) || null]]],
      [`${qs(t)}!K8:K11`, [[sc.h1], [sc.h2], [null], [sc.final]]],
    ];
    if (L.rh >= 0) {
      const rp = pad(m.rival.players.filter(p => !p.fed).map(p => [p.name || '', toCell(p.dorsal), p.pos || '', p.goals ? p.goals : '', fmtCards(p.y, p.r), joinNote(p)]), 11, 6);
      writes.push([`${qs(t)}!A${L.rh + 2}:F${L.rh + 12}`, rp]);
      writes.push([`${qs(t)}!H${L.rh + 13}:H${L.rh + 14}`, [[m.rival.name || m.info.rival || ''], [m.rival.formation || '']]]);
    }
    if (L.sist >= 0) writes.push([`${qs(t)}!H${L.sist + 3}`, [[m.formationText || m.formation]]]);
    if (L.plan >= 0) writes.push([`${qs(t)}!A${L.plan + 2}`, [[m.texts.plan || '']]]);
    if (L.cron >= 0) writes.push([`${qs(t)}!A${L.cron + 2}:E${L.cron + 2}`, [[m.texts.cron1 || '', null, null, null, m.texts.cron2 || '']]]);
    if (L.obs >= 0) writes.push([`${qs(t)}!A${L.obs + 2}`, [[m.texts.obs || '']]]);
    const vr = valRow(L, k => { const v = str((m.vals || {})[k]); return v === '' ? '' : (isNaN(+v) ? v : +v); });
    if (vr) writes.push([`${qs(t)}!${vr[0]}`, vr[1]]);
    if (L.gh >= 0) {
      writes.push([`${qs(t)}!A${L.gh + 2}:C${L.gh + 12}`, pad(gr.ours.map(r => [toCell(r[0]), toCell(r[1]), r[2]]), 11, 3)]);
      writes.push([`${qs(t)}!E${L.gh + 2}:H${L.gh + 12}`, pad(gr.theirs.map(r => [toCell(r[0]), null, toCell(r[1]), r[2]]), 11, 4).map(r => [r[0], null, r[2], r[3]])]);
    }
    let done = 0;
    step(`Guardando (0/${writes.length})…`);
    for (let i = 0; i < writes.length; i += 4) {
      await Promise.all(writes.slice(i, i + 4).map(([r, v]) => writeVals(r, v).then(() => { done++; step(`Guardando (${done}/${writes.length})…`); })));
    }
    // colorear el resultado final (K11:L11) y la pestaña: verde victoria, amarillo empate, rojo derrota
    const fin = ourView(sc.final, awayOf(t)).match(/(\d+)\s*-\s*(\d+)/);
    if (fin) {
      const r = +fin[1] > +fin[2] ? 'w' : +fin[1] === +fin[2] ? 'd' : 'l';
      try { await call('update_spreadsheet', { requests: resultColorReqs(shId, r) }); } catch (e) {}
    }
    // refrescar resumen de estadísticas de esta hoja
    try { const rows2 = await readRows(t); S.stats.sums[m.sheetId] = summarize(sheetById(m.sheetId) || { id: m.sheetId, title: t }, parseLayout(rows2), awayOf(t)); } catch (e) {}
    for (const p of m.roster) if (p.extra && !S.extrasPool.some(x => up(x.name) === up(p.name))) S.extrasPool.push({ name: p.name, dorsal: p.dorsal });
    m.dirty = false; m.autoFill = false; m.savedAt = Date.now(); m.seed = false;
    UI.sync = 'ok'; UI.syncMsg = 'Guardado en el Excel';
    persist();
  } catch (e) {
    UI.sync = 'error';
    UI.syncMsg = (e && (e.code === 'server_unavailable' || e.code === 'upstream_error'))
      ? 'No sé si se llegó a guardar (Google no contestó). Vuelve a pulsar Guardar: la app relee el Excel antes de escribir.'
      : errText(e);
  }
  render();
}

// Colores de resultado, los mismos que ya usas en el Excel
const RES_COLORS = {
  w: { cell: { red: 0.7137255, green: 0.84313726, blue: 0.65882355 }, tab: { red: 0.7137255, green: 0.84313726, blue: 0.65882355 } },
  d: { cell: { red: 1, green: 0.8980392, blue: 0.6 }, tab: { red: 1, green: 0.8980392, blue: 0.6 } },
  l: { cell: { red: 0.91764706, green: 0.6, blue: 0.6 }, tab: { red: 0.8784314, green: 0.4, blue: 0.4 } },
};
function resultColorReqs(sheetId, r) {
  const c = r ? RES_COLORS[r] : null;
  return [
    { repeatCell: { range: { sheetId, startRowIndex: 10, endRowIndex: 11, startColumnIndex: 10, endColumnIndex: 12 },
      cell: { userEnteredFormat: { backgroundColorStyle: c ? { rgbColor: c.cell } : { themeColor: 'BACKGROUND' } } }, fields: 'userEnteredFormat.backgroundColorStyle' } },
    { updateSheetProperties: { properties: { sheetId, tabColorStyle: { rgbColor: c ? c.tab : { red: 0.8, green: 0.8, blue: 0.8 } } }, fields: 'tabColorStyle' } },
  ];
}

// ===== BORRAR UNA JORNADA DEL EXCEL =====
// Deja la hoja como la plantilla: conserva textos fijos, nombres, dorsales y formato; vacía todo lo apuntado.
async function wipeJornada(m) {
  if (!ready()) { UI.sync = 'error'; UI.syncMsg = 'Entra con Google para poder borrar la jornada del Excel.'; return render(); }
  UI.sync = 'saving'; UI.syncMsg = 'Borrando la jornada…'; render();
  try {
    const t = m.title; const L = parseLayout(await readRows(t));
    const writes = blankWrites(t, L);
    await Promise.all(writes.map(([r, v]) => writeVals(r, v)));
    await call('update_formulas', { spreadsheetId: sid(), range: `${qs(t)}!D11`, formulas: [[CIT_FORMULA]] });
    try { await call('update_spreadsheet', { requests: [...labelCells(m.sheetId, L, {}), ...resultColorReqs(m.sheetId, null)] }); } catch (e) {}
    delete S.stats.sums[m.sheetId]; delete S.matches[m.sheetId];
    if (UI.editStats) delete UI.editStats[m.sheetId];
    UI.sync = 'ok'; UI.syncMsg = 'Jornada borrada';
    S.ui.step = 'previa'; persist();
    await openMatch(m.sheetId, { reload: true });
    showToast(`Jornada ${sheetShort(t).n} borrada del Excel`);
  } catch (e) { UI.sync = 'error'; UI.syncMsg = 'No se pudo borrar del todo: ' + errText(e) + ' Vuelve a intentarlo.'; render(); }
}
// Lo que se vacía de una hoja de jornada (se quedan nombres, dorsales y formato)
function blankWrites(t, L) {
    const blank = (n, w) => Array.from({ length: n }, () => Array(w).fill(''));
    const writes = [
      [`${qs(t)}!D8:D10`, blank(3, 1)],
      [`${qs(t)}!K8:K11`, [[''], [''], [null], ['']]],
      [`${qs(t)}!A${L.hdr + 2}:M${L.total}`, L.players.map(r => r.blank ? Array(13).fill(null) : [null, null, false, false, '', '', '', '', false, '', '', '', L.hasCap ? false : null])],
    ];
    if (L.rh >= 0) { writes.push([`${qs(t)}!A${L.rh + 2}:F${L.rh + 12}`, blank(11, 6)]); writes.push([`${qs(t)}!H${L.rh + 14}`, [['']]]); }
    if (L.sist >= 0) writes.push([`${qs(t)}!H${L.sist + 3}`, [['']]]);
    if (L.plan >= 0) writes.push([`${qs(t)}!A${L.plan + 2}`, [['']]]);
    if (L.cron >= 0) writes.push([`${qs(t)}!A${L.cron + 2}:E${L.cron + 2}`, [['', null, null, null, '']]]);
    if (L.obs >= 0) writes.push([`${qs(t)}!A${L.obs + 2}`, [['']]]);
    const vr = valRow(L, () => ''); if (vr) writes.push([`${qs(t)}!${vr[0]}`, vr[1]]);
    if (L.gh >= 0) { writes.push([`${qs(t)}!A${L.gh + 2}:C${L.gh + 12}`, blank(11, 3)]); writes.push([`${qs(t)}!E${L.gh + 2}:H${L.gh + 12}`, blank(11, 4).map(r => [r[0], null, r[2], r[3]])]); }
    return writes;
}

// ===== ESTADÍSTICAS =====
async function loadStats(force = false) {
  if (!ready() || UI.statsProgress) return;
  const list = S.sheets.filter(s => force || !S.stats.sums[s.id]);
  if (!list.length) return;
  UI.statsProgress = { done: 0, total: list.length }; UI.err.stats = null; render();
  let fails = 0;
  try {
    const p = await call('batch_get', { ranges: list.map(s => `${qs(s.title)}!A1:M140`) }, { read: true });
    (p.valueRanges || []).forEach((vr, i) => {
      const sh = list[i];
      try { S.stats.sums[sh.id] = summarize(sh, parseLayout(vr.values || []), awayOf(sh.title)); } catch (e) { fails++; }
    });
  } catch (e) { UI.err.stats = errText(e); }
  if (FFCV_SNAP == null) await loadFfcv();
  S.stats.at = Date.now(); UI.statsProgress = null;
  if (fails) UI.err.stats = `${fails} hoja${fails > 1 ? 's' : ''} con un formato que no reconozco.`;
  { const m = cur(); if (m && autoCaptain(m)) m.autoFill = true; }
  persist(); render();
}

// ===== EVENTOS DEL PARTIDO =====
function rivalPlayer(m, dorsal, create = true) {
  let p = m.rival.players.find(x => str(x.dorsal) === str(dorsal) && str(dorsal) !== '');
  if (!p && create && str(dorsal) && m.rival.players.filter(x => !x.fed).length < 11) { p = { name: '', dorsal: str(dorsal), pos: '', goals: 0, y: 0, r: 0, tag: '', info: '', note: '', fed: false }; m.rival.players.push(p); }
  return p;
}
function addEvent(m, e) {
  if (e.t === 'move') { const other = compute(m, H()).field[e.slot]; if (other) delete m.ov[other]; }
  e.id = uid(); e.seq = m.seq = (m.seq || 1) + 1;
  if (m.clock.phase === 'h1' || m.clock.phase === 'h2') e.ts = Date.now(); // hora real, para medir el tiempo en cada posición
  m.events.push(e);
  for (const k of ['scorer', 'assist', 'og', 'pid', 'out', 'in']) if (e[k]) delete m.ov[e[k]];
  if (e.t === 'rgoal' && !e.og && e.dorsal) { const p = rivalPlayer(m, e.dorsal); if (p) { p.goals = (+p.goals || 0) + 1; p.fed = false; } }
  if (e.t === 'rcard') { const p = rivalPlayer(m, e.dorsal); if (p) { p.fed = false; if (e.color === 'Y') p.y = (+p.y || 0) + 1; else p.r = (+p.r || 0) + 1; } }
  touch(m);
}
function removeEvent(m, id) {
  const e = m.events.find(x => x.id === id); if (!e) return;
  if (e.t === 'rgoal' && !e.og && e.dorsal) { const p = rivalPlayer(m, e.dorsal, false); if (p) p.goals = Math.max(0, (+p.goals || 0) - 1); }
  if (e.t === 'rcard') { const p = rivalPlayer(m, e.dorsal, false); if (p) { if (e.color === 'Y') p.y = Math.max(0, (+p.y || 0) - 1); else p.r = Math.max(0, (+p.r || 0) - 1); } }
  m.events = m.events.filter(x => x.id !== id);
  touch(m);
}
// en el primer minuto de cada parte se apunta el 1 (o el 46), para no confundir partes
// Cambio de posición tocando el campo: otra jugadora (se intercambian) o un hueco libre
function doMove(m, slot) {
  const pid = UI.pickMove; UI.pickMove = null;
  const comp = compute(m, H());
  const from = m.clock.phase === 'pre' ? Object.keys(m.lineup).find(k => m.lineup[k] === pid) : Object.keys(comp.field).find(k => comp.field[k] === pid);
  if (!from || String(from) === String(slot)) return render();
  if (m.clock.phase === 'pre') { const other = m.lineup[slot]; m.lineup[slot] = pid; if (other) m.lineup[from] = other; else delete m.lineup[from]; return touch(m); }
  const other = comp.field[slot];
  addEvent(m, { t: 'move', pid, slot: +slot, ...nowMinute(m) });
  const ev = m.events[m.events.length - 1]; const nm = rmap(m);
  showToast(other ? `${title(nm[pid].name)} pasa al ${slot} y ${title(nm[other].name)} al ${from} (${fmtMin(ev.min, ev.half, H())}')` : `${title(nm[pid].name)} pasa al ${slot} (${fmtMin(ev.min, ev.half, H())}')`, ev.id);
}
// Mantener pulsada una suplente: más opciones (tarjetas en el banquillo, etc.)
let lpTimer = null, lpStart = null, lpAt = 0;
const lpFired = () => Date.now() - lpAt < 400;
document.addEventListener('pointerdown', ev => {
  const el = ev.target.closest('.bchip[data-id]'); if (!el) return;
  lpStart = { x: ev.clientX, y: ev.clientY }; clearTimeout(lpTimer);
  lpTimer = setTimeout(() => { lpAt = Date.now(); if (navigator.vibrate) navigator.vibrate(15); UI.pickIn = null; UI.pickMove = null; openSheet({ type: 'bench', pid: el.dataset.id }); }, 480);
});
document.addEventListener('pointermove', ev => { if (lpStart && Math.hypot(ev.clientX - lpStart.x, ev.clientY - lpStart.y) > 10) { clearTimeout(lpTimer); lpStart = null; } });
for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, () => { clearTimeout(lpTimer); lpStart = null; });
document.addEventListener('contextmenu', ev => { if (ev.target.closest('.bchip')) ev.preventDefault(); });
// Arrastrar en el campo: mantén pulsada una jugadora y suéltala sobre otra (se intercambian) o sobre un hueco libre
let drag = null;
document.addEventListener('pointerdown', ev => {
  const el = ev.target.closest('.livepitch .tok[data-act="livePlayer"]'); if (!el || UI.pickIn || UI.pickMove) return;
  const start = { x: ev.clientX, y: ev.clientY };
  drag = { el, start, armed: false, timer: setTimeout(() => {
    if (!drag || drag.el !== el) return;
    drag.armed = true; lpAt = Date.now(); if (navigator.vibrate) navigator.vibrate(15);
    const r = el.getBoundingClientRect();
    const g = el.cloneNode(true); g.classList.add('dragghost'); g.style.left = r.left + 'px'; g.style.top = r.top + 'px'; g.style.width = r.width + 'px';
    document.body.appendChild(g); drag.ghost = g; drag.dx = start.x - r.left; drag.dy = start.y - r.top;
    el.classList.add('dragsrc'); el.closest('.livepitch').classList.add('picking', 'dragging');
  }, 280) };
});
document.addEventListener('pointermove', ev => {
  if (!drag) return;
  if (!drag.armed) { if (Math.hypot(ev.clientX - drag.start.x, ev.clientY - drag.start.y) > 10) { clearTimeout(drag.timer); drag = null; } return; }
  drag.ghost.style.left = (ev.clientX - drag.dx) + 'px'; drag.ghost.style.top = (ev.clientY - drag.dy) + 'px';
  drag.ghost.style.visibility = 'hidden'; const under = document.elementFromPoint(ev.clientX, ev.clientY); drag.ghost.style.visibility = '';
  const t = under && under.closest('.livepitch .tok');
  document.querySelectorAll('.tok.dropover').forEach(x => x !== t && x.classList.remove('dropover'));
  if (t && t !== drag.el) t.classList.add('dropover');
});
function endDrag(ev, cancel) {
  if (!drag) return; const d = drag; drag = null; clearTimeout(d.timer);
  if (!d.armed) return;
  lpAt = Date.now();
  let target = null;
  if (!cancel && ev) { d.ghost.style.visibility = 'hidden'; const under = document.elementFromPoint(ev.clientX, ev.clientY); target = under && under.closest('.livepitch .tok'); }
  d.ghost.remove(); d.el.classList.remove('dragsrc');
  const pitchEl = d.el.closest('.livepitch'); if (pitchEl) pitchEl.classList.remove('picking', 'dragging');
  if (target && target !== d.el) { const m = cur(); UI.pickMove = d.el.dataset.id; doMove(m, +target.dataset.slot); }
  else render();
}
document.addEventListener('pointerup', ev => endDrag(ev, false));
document.addEventListener('pointercancel', ev => endDrag(ev, true));
document.addEventListener('touchmove', ev => { if (drag && drag.armed) ev.preventDefault(); }, { passive: false });
document.addEventListener('contextmenu', ev => { if (ev.target.closest('.livepitch .tok')) ev.preventDefault(); });
// Sistema escrito a mano: si es uno de la lista se elige; si no, se coloca solo a partir de los números
function applyFormationText(m) {
  const t = str(m.formationText); if (!t || !/\d/.test(t)) return;
  const key = guessFormation(t);
  if (!key) { showToast('No sé colocar ese sistema en el campo: tienen que sumar entre 7 y 11 jugadoras con la portera (p. ej. 1-3-5-2).'); return; }
  if (key === m.formation) return;
  m.formation = key; for (const sl of Object.keys(m.lineup)) if (!FORMATIONS[key][sl]) delete m.lineup[sl];
  touch(m);
  if (DYN.has(key)) showToast(`Sistema ${key} colocado en el campo a partir de los números.`);
}
// Arrastrar en el once: mantén pulsado un hueco y muévelo por el campo (solo el dibujo)
let odrag = null;
document.addEventListener('pointerdown', ev => {
  const el = ev.target.closest('.oncepitch .tok'); if (!el) return;
  const start = { x: ev.clientX, y: ev.clientY };
  odrag = { el, start, armed: false, timer: setTimeout(() => {
    if (!odrag || odrag.el !== el) return;
    odrag.armed = true; lpAt = Date.now(); if (navigator.vibrate) navigator.vibrate(15);
    el.classList.add('moving'); el.closest('.pitch').classList.add('dragging');
  }, 280) };
});
const odragPos = ev => { const r = odrag.el.closest('.pitch').getBoundingClientRect();
  const x = Math.max(5, Math.min(95, (ev.clientX - r.left) / r.width * 100)), top = Math.max(5, Math.min(95, (ev.clientY - r.top) / r.height * 100));
  return { x: Math.round(x), y: Math.round(100 - top), top }; };
document.addEventListener('pointermove', ev => {
  if (!odrag) return;
  if (!odrag.armed) { if (Math.hypot(ev.clientX - odrag.start.x, ev.clientY - odrag.start.y) > 10) { clearTimeout(odrag.timer); odrag = null; } return; }
  const p = odragPos(ev); odrag.el.style.left = p.x + '%'; odrag.el.style.top = p.top + '%'; odrag.last = p;
});
function endODrag(cancel) {
  if (!odrag) return; const d = odrag; odrag = null; clearTimeout(d.timer);
  if (!d.armed) return; lpAt = Date.now();
  const m = cur(); if (!cancel && d.last && m) { S.look = S.look || {}; const k = lookKey(m); (S.look[k] = S.look[k] || {})[d.el.dataset.slot] = [d.last.x, d.last.y]; persist(); }
  render();
}
document.addEventListener('pointerup', () => endODrag(false));
document.addEventListener('pointercancel', () => endODrag(true));
document.addEventListener('touchmove', ev => { if (odrag && odrag.armed) ev.preventDefault(); }, { passive: false });
document.addEventListener('contextmenu', ev => { if (ev.target.closest('.oncepitch .tok')) ev.preventDefault(); });
const nowMinute = m => { const half = clockHalf(m.clock); return { min: Math.max(half === 2 && m.clock.phase === 'h2' ? H() + 1 : 1, clockMinute(m.clock, H())), half }; };

// ===== AVISOS Y PANTALLA ENCENDIDA =====
let toastTimer = null;
function showToast(text, undo = null) { UI.toast = { text, undo, t: Date.now() }; clearTimeout(toastTimer); toastTimer = setTimeout(() => { UI.toast = null; renderToast(); }, 6000); render(); }
function renderToast() {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
  const t = UI.toast;
  el.className = t ? 'show' : '';
  el.innerHTML = t ? `<span>${esc(t.text)}</span>${t.undo ? '<button data-act="undoToast">Deshacer</button>' : ''}` : '';
}
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) {}
}
document.addEventListener('visibilitychange', () => { const m = cur(); if (document.visibilityState === 'visible' && m && (m.clock.phase === 'h1' || m.clock.phase === 'h2')) { keepAwake(true); render(); } });

// ===== ICONOS =====
const IC = {
  ball: '<svg viewBox="0 0 24 24" class="ic"><circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 7.2l4 2.9-1.5 4.7h-5L8 10.1z" fill="currentColor"/><path d="M12 7.2V2.8M16 10.1l4.2-1.4M14.5 14.8l2.6 3.6M9.5 14.8l-2.6 3.6M8 10.1L3.8 8.7" stroke="currentColor" stroke-width="1.5"/></svg>',
  sub: '<svg viewBox="0 0 24 24" class="ic"><path d="M7 4v13M7 17l-3-3M7 17l3-3" stroke="var(--good)" stroke-width="2.2" fill="none" stroke-linecap="round"/><path d="M17 20V7M17 7l-3 3M17 7l3 3" stroke="var(--red)" stroke-width="2.2" fill="none" stroke-linecap="round"/></svg>',
  move: '<svg viewBox="0 0 24 24" class="ic"><path d="M4 12h16M16 8l4 4-4 4M8 8l-4 4 4 4" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>',
  card: c => c === 'YY' ? '<span class="cardyy" title="Doble amarilla"><span class="cardic y"></span><span class="cardic y"></span><span class="cardic r"></span></span>' : `<span class="cardic ${c === 'Y' ? 'y' : 'r'}"></span>`,
  match: '<svg viewBox="0 0 24 24" class="ic"><rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 4v16M3 9h3v6H3M21 9h-3v6h3" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="12" r="2.4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  stats: '<svg viewBox="0 0 24 24" class="ic"><path d="M5 20V11M12 20V5M19 20v-7" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>',
  gear: '<svg viewBox="0 0 24 24" class="ic"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.9"/></svg>',
  upload: '<svg viewBox="0 0 24 24" class="ic"><path d="M7 17.5h-.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 17.6 7.6 4.5 4.5 0 0 1 17.5 17.5H17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 20v-8m-3.2 3L12 11.8l3.2 3.2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  check2: '<svg viewBox="0 0 24 24" class="ic"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  table: '<svg viewBox="0 0 24 24" class="ic"><path d="M7 4h10v3.5a5 5 0 0 1-10 0z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><path d="M7 5.5H4.5v1.2A3 3 0 0 0 7.3 9.6M17 5.5h2.5v1.2a3 3 0 0 1-2.8 2.9M12 12.5v3.5M8.5 20h7M9.5 20l.6-4h3.8l.6 4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  cal: '<svg viewBox="0 0 24 24" class="ic"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><rect x="7" y="13" width="3" height="3" rx=".6" fill="currentColor"/></svg>',
  home: '<svg viewBox="0 0 24 24" class="ic"><path d="M3.5 11.2L12 4l8.5 7.2" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/><path d="M6 9.8V20h4.5v-5.5h3V20H18V9.8" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"/></svg>',
  back: '<svg viewBox="0 0 24 24" class="ic"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  pin: '<svg viewBox="0 0 24 24" class="ic"><path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z" fill="currentColor"/></svg>',
  plane: '<svg viewBox="0 0 24 24" class="ic"><path d="M21.5 4.1c-.7-.7-1.9-.6-2.6.1l-3.6 3.6L6.6 5.3 4.7 7.2l7 3.9-3.4 3.4-2.9-.4-1.5 1.5 3.4 1.6 1.6 3.4 1.5-1.5-.4-2.9 3.4-3.4 3.9 7 1.9-1.9-2.5-8.7 3.6-3.6c.7-.7.8-1.9.1-2.6z" fill="currentColor"/></svg>',
  star: '<svg viewBox="0 0 24 24" class="ic"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" fill="currentColor"/></svg>',
};

// ===== VISTAS =====
const STEPS = [['previa', 'Previa'], ['convocatoria', 'Convocatoria'], ['once', 'Once'], ['rival', 'Rival'], ['directo', 'Directo'], ['cierre', 'Cierre']];

function render() {
  if (UI.hold) return;
  const app = $('#app'); if (!app) return;
  const y = window.scrollY;
  const m = cur();
  // el «APOLO vs RIVAL» solo en la pestaña Partido; en las demás, solo el nombre de la pestaña
  const home = S.ui.tab === 'match' && (S.ui.home || !m || fedOnly());
  const sub = S.ui.tab === 'clas' && FFCV_SNAP && (S.ui.acta || S.ui.clasTeam);
  const clasT = (S.ui.clasView || 'res') === 'res' ? 'Resultados' : 'Clasificación';
  const head = home ? homeTop() : S.ui.tab === 'match' ? topbar(m) : sub ? `<header class="top"><button class="homebtn" data-act="navBack" aria-label="Volver atrás">${IC.back}</button><button class="matchup tappick" data-act="navHome" aria-label="Ir a ${clasT}"><span class="us">${clasT}</span></button>${calBtn()}</header>` : `<header class="top"><div class="matchup"><span class="us">${{ stats: 'Estadísticas', settings: 'Ajustes', cal: 'Calendario', clas: (S.ui.clasView || 'res') === 'res' ? 'Resultados' : 'Clasificación' }[S.ui.tab] || ''}</span></div>${calBtn()}</header>`;
  app.innerHTML = head + `<main id="main">${home ? homeView() : S.ui.tab === 'match' ? matchView(m) : S.ui.tab === 'stats' ? statsView() : S.ui.tab === 'cal' ? calView() : S.ui.tab === 'clas' ? clasView() : settingsView()}</main>` + navbar();
  window.scrollTo(0, y);
  // en las filas deslizables de botones, el elegido queda en el centro (al repintar se perdía la posición)
  for (const row of app.querySelectorAll('.chips.scroll')) {
    const on = row.querySelector('.chip.on'); if (!on) continue;
    row.scrollLeft = Math.max(0, on.offsetLeft - row.offsetLeft - (row.clientWidth - on.offsetWidth) / 2);
  }
  renderSheet(); renderToast();
}
function topbar(m) {
  const opp = m ? title(sheetShort(m.title).name) : '—';
  let chip;
  if (mcpState === 'none') chip = `<button class="sync dirty" data-act="signin">Entrar con Google</button>`;
  // iconos compactos para que quepa el nombre del rival: subir al Excel (pendiente), balón (guardando), ✓ (al día)
  else if (UI.sync === 'saving') chip = `<span class="sync busy ico" title="${esc(UI.syncMsg)}">${ballSpin()}</span>`;
  else if (m && m.dirty) chip = `<button class="sync dirty ico" data-act="save" aria-label="Guardar en Excel" title="Guardar en Excel">${IC.upload}</button>`;
  else chip = `<span class="sync ok ico" title="${m && m.savedAt ? 'Guardado ' + timeAgo(m.savedAt) : 'Al día con el Excel'}" aria-label="Guardado en el Excel">${IC.check2}</span>`;
  return `<header class="top tight"><button class="homebtn" data-act="goHome" aria-label="Volver a las jornadas">${IC.home}</button><div class="matchup"><span class="us">${esc(title(m ? m.team : '').replace(/^[A-Z]\.[A-Z]\.\s*/i, ''))}</span><span class="vs">vs</span><span class="them">${esc(opp)}</span></div>${chip}${calBtn()}</header>`
    + (UI.sync === 'error' ? `<div class="banner err" role="alert">${esc(UI.syncMsg)} <button class="link" data-act="save">Reintentar</button></div>` : '')
    + (UI.err.auth ? `<div class="banner err">${esc(UI.err.auth)}</div>` : '')
    + (UI.err.ffcv ? `<div class="banner err">${esc(UI.err.ffcv)}</div>` : '')
    + (mcpState === 'none' && !(m && m.roster.length) ? `<div class="banner">Entra con tu cuenta de Google para cargar las jornadas de tu Excel. Durante el partido no hace falta conexión: lo apuntado se queda en el móvil hasta que guardes.</div>` : '');
}
function timeAgo(t) { const s = Math.round((Date.now() - t) / 1000); if (s < 60) return 'ahora'; if (s < 3600) return `hace ${Math.round(s / 60)} min`; const d = new Date(t); return `el ${d.getDate()}/${d.getMonth() + 1} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
// ===== CALENDARIO (propio de la app, con el calendario de la federación) =====
const calBtn = () => `<button class="calbtn ${S.ui.tab === 'cal' ? 'on' : ''}" data-act="calToggle" aria-label="Calendario">${IC.cal}</button>`;
const ymKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
// Escudo de un equipo (descargado de la federación) o sus iniciales si no hay
function crestHtml(name, cls = '') {
  const c = FFCV_SNAP && FFCV_SNAP.clas ? teamByName(name) : null; const src = c && c[11] ? `data/${c[11]}` : '';
  const stop = new Set(['SD', 'CF', 'UE', 'CD', 'UD', 'FC', 'CE', 'CFB', 'CLUB', 'DE', 'DEL', 'LA', 'EL', 'PD']);
  const ini = noacc(up(name)).replace(/'[AB]'/g, ' ').replace(/\b[A-Z]\.(?=[A-Z]\.)/g, '').replace(/[^A-Z ]/g, ' ').split(/\s+/).filter(w => w.length > 1 && !stop.has(w)).slice(0, 2).map(w => w[0]).join('') || '?';
  return `<span class="crest ${cls}"><b>${esc(ini)}</b>${src ? `<img src="${esc(src)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</span>`;
}
function calItems() {
  if (!FFCV_SNAP || !FFCV_SNAP.cal) return [];
  return FFCV_SNAP.cal.map(x => {
    const rest = /descansa/i.test(x[3] + ' ' + x[4]); const home = isOurs(x[3]);
    const sh = rest ? null : S.sheets.find(s => sheetShort(s.title).n === x[0]);
    const sum = sh && S.stats.sums[sh.id];
    return { n: x[0], d: dmy(x[1]), hora: x[2], rest, home, rival: home ? x[4] : x[3], campo: x[5], sh, final: (sum && sum.final) || (rest ? null : ourResult(x[0])) };
  }).filter(x => x.d).sort((a, b) => a.d - b.d);
}
function calStartMonth() {
  const it = calItems(); const t = ymKey(new Date()); if (!it.length) return t;
  const lo = ymKey(it[0].d), hi = ymKey(it[it.length - 1].d);
  return t < lo ? lo : t > hi ? hi : t;
}
function calView() {
  const it = calItems();
  if (!it.length) return `<section class="pad"><div class="card"><h3 class="h3">Sin calendario</h3><p class="muted">El calendario sale de la federación. Conecta el Excel de tu equipo en Ajustes y espera a que se descarguen sus datos.</p></div></section>`;
  const [y, mo] = (S.ui.calMonth || calStartMonth()).split('-').map(Number);
  const first = new Date(y, mo - 1, 1), days = new Date(y, mo, 0).getDate(), lead = (first.getDay() + 6) % 7;
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const inMonth = it.filter(x => x.d.getFullYear() === y && x.d.getMonth() === mo - 1);
  const byDay = {}; for (const x of inMonth) byDay[x.d.getDate()] = x;
  const minM = ymKey(it[0].d), maxM = ymKey(it[it.length - 1].d), curM = ymKey(first);
  const rc = x => !x.final ? '' : x.final[0] > x.final[1] ? 'w' : x.final[0] === x.final[1] ? 'd' : 'l';
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push('<div class="cday out"></div>');
  for (let d = 1; d <= days; d++) {
    const x = byDay[d]; const dt = new Date(y, mo - 1, d); const wk = dt.getDay() === 0 || dt.getDay() === 6;
    const cls = `cday ${wk ? 'wk' : ''} ${+dt === +t ? 'today' : ''} ${x ? (x.rest ? 'rest' : 'game ' + rc(x)) : ''}`;
    const inner = `<small>${d}</small>${x ? (x.rest ? '<em>Desc.</em>' : `${crestHtml(x.rival)}<i class="ha ${x.home ? 'h' : 'a'}">${x.home ? IC.home : IC.plane}</i>`) : ''}`;
    cells.push(x && !x.rest ? `<button class="${cls}" data-act="calDay" data-n="${x.n}" aria-label="Jornada ${x.n}: ${esc(title(x.rival))}">${inner}</button>` : `<div class="${cls}">${inner}</div>`);
  }
  const wd = ['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((l, i) => `<span class="${i > 4 ? 'wk' : ''}">${l}</span>`).join('');
  const dayName = d => ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][d.getDay()];
  const list = inMonth.map(x => x.rest
    ? `<div class="cgame rest"><span class="cj">J${x.n}</span><span class="cdate">${dayName(x.d)} ${x.d.getDate()}</span><span class="crest none"><b>—</b></span><span class="cname">Descanso</span></div>`
    : `<button data-act="calDay" data-n="${x.n}" class="cgame ${rc(x)}"><span class="cj">J${x.n}</span><span class="cdate">${dayName(x.d)} ${x.d.getDate()}${x.hora ? `<br><small>${esc(x.hora)}</small>` : ''}</span>${crestHtml(x.rival)}<span class="cname">${esc(title(x.rival))}<small><i class="ha ${x.home ? 'h' : 'a'}">${x.home ? IC.home : IC.plane}</i>${x.home ? 'En casa' : 'Fuera'}</small></span>${x.final ? `<b class="cres">${haScore(x.final, x.home)}</b>` : ''}</button>`).join('');
  return `<section class="pad"><div class="card calcard">
    <div class="calhead"><button class="btn icon" data-act="calMove" data-v="-1" ${curM <= minM ? 'disabled' : ''} aria-label="Mes anterior">‹</button><button class="calmonth" data-act="calPickMonth" aria-label="Elegir mes"><span>${MESES[mo - 1]}</span> <span class="muted">${y}</span><svg viewBox="0 0 24 24" class="ic chev"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button><button class="btn icon" data-act="calMove" data-v="1" ${curM >= maxM ? 'disabled' : ''} aria-label="Mes siguiente">›</button></div>
    <div class="cweek">${wd}</div><div class="cgrid">${cells.join('')}</div>
    ${fedBusyBar()}<div class="calfoot"><p class="calkey muted small"><i class="ha h">${IC.home}</i>En casa <i class="ha a">${IC.plane}</i>Fuera</p><button class="calref" data-act="calRefresh" ${UI.fed ? 'disabled' : ''}>${UI.fed ? ballSpin() + ' Actualizando' : '↻ Actualizar'}</button></div>
    <p class="calage">Federación: ${ffcvAge()}</p></div>
    <div class="card"><div class="eyebrow">Partidos de ${MESES[mo - 1]}</div>${list || '<p class="muted small">Este mes no hay jornadas.</p>'}</div></section>`;
}
// ===== CLASIFICACIÓN (calculada con los resultados de la federación) =====
const clasBtn = () => `<button class="calbtn ${S.ui.tab === 'clas' ? 'on' : ''}" data-act="clasToggle" aria-label="Clasificación">${IC.table}</button>`;
const lastPlayedJ = () => FFCV_SNAP && FFCV_SNAP.matches.length ? Math.max(...FFCV_SNAP.matches.map(x => x[0]).filter(n => n > 0)) : 0;
const scoreOf = r => { const m = str(r).match(/(\d+)\s*-\s*(\d+)/); return m ? [+m[1], +m[2]] : null; };
// mode: 'all' | 'home' | 'away'; upTo: última jornada que cuenta
function standings(mode = 'all', upTo = lastPlayedJ()) {
  const T = new Map();
  for (const c of FFCV_SNAP.clas) T.set(c[1], { cod: c[1], name: c[2], off: c[0], pj: 0, g: 0, e: 0, p: 0, gf: 0, gc: 0, pts: 0, form: [] });
  const ms = FFCV_SNAP.matches.filter(x => x[0] > 0 && x[0] <= upTo && scoreOf(x[6])).sort((a, b) => a[0] - b[0]);
  const add = (cod, gf, gc, j) => { const t = T.get(cod); if (!t) return; t.pj++; t.gf += gf; t.gc += gc;
    const r = gf > gc ? 'w' : gf === gc ? 'd' : 'l'; t[{ w: 'g', d: 'e', l: 'p' }[r]]++; t.pts += { w: 3, d: 1, l: 0 }[r]; t.form.push({ r, j }); };
  for (const x of ms) { const [a, b] = scoreOf(x[6]); if (mode !== 'away') add(x[2], a, b, x[0]); if (mode !== 'home') add(x[3], b, a, x[0]); }
  const L = [...T.values()]; for (const t of L) { t.dg = t.gf - t.gc; t.form = t.form.slice(-5); }
  // desempate: puntos, enfrentamientos entre las empatadas, diferencia de goles, goles a favor
  const official = mode === 'all' && upTo >= lastPlayedJ();
  const h2h = (grp) => { const set = new Set(grp.map(t => t.cod)); const mini = new Map(grp.map(t => [t.cod, { pts: 0, dg: 0 }]));
    for (const x of ms) if (set.has(x[2]) && set.has(x[3])) { const [a, b] = scoreOf(x[6]); const A = mini.get(x[2]), B = mini.get(x[3]);
      A.dg += a - b; B.dg += b - a; if (a > b) A.pts += 3; else if (a < b) B.pts += 3; else { A.pts++; B.pts++; } }
    return mini; };
  L.sort((a, b) => b.pts - a.pts);
  const out = [];
  for (let i = 0; i < L.length;) {
    let k = i; while (k < L.length && L[k].pts === L[i].pts) k++;
    const grp = L.slice(i, k);
    if (official) grp.sort((a, b) => a.off - b.off);
    else { const mini = h2h(grp); grp.sort((a, b) => (mini.get(b.cod).pts - mini.get(a.cod).pts) || (mini.get(b.cod).dg - mini.get(a.cod).dg) || (b.dg - a.dg) || (b.gf - a.gf) || a.name.localeCompare(b.name)); }
    out.push(...grp); i = k;
  }
  out.forEach((t, i) => t.pos = i + 1);
  return out;
}
const formPill = f => `<i class="rpill ${f.r}" title="J${f.j}">${{ w: 'V', d: 'E', l: 'D' }[f.r]}</i>`;
// ===== FICHA DE PARTIDO (acta de la federación) =====
const ACTAS = {};
function fixActa(a) {
  for (const s of ['l', 'v']) { const T = a[s]; if (!T) continue; const yc = {};
    T.cards = (T.cards || []).map(k => k[2] === 'Y' && (yc[k[3] || k[1]] = (yc[k[3] || k[1]] || 0) + 1) > 1 ? [k[0], k[1], 'YY', k[3]] : k); }
  return a;
}
async function loadActa(c) {
  if (ACTAS[c] && ACTAS[c] !== 'err') return;
  ACTAS[c] = 'loading';
  try {
    let r = null; const tok = ghTok();
    if (tok && UI.fedFresh && Date.now() - UI.fedFresh < 15 * 6e4) r = await fetch(`${GH_API}/contents/data/ffcv/actas/${c}.json?ref=main`, { headers: { ...ghHead(tok), Accept: 'application/vnd.github.raw+json' }, cache: 'no-store' }).catch(() => null);
    if (!r || !r.ok) r = await fetch(`data/ffcv/actas/${c}.json?t=${Math.floor(Date.now() / 6e5)}`);
    ACTAS[c] = r.ok ? fixActa(await r.json()) : 'err';
  } catch (e) { ACTAS[c] = 'err'; }
  render();
}
// colores: equipación 1 de cada uno; si se parecen, la visitante usa la 2
const hexRgb = h => { const m = str(h).match(/^#?([0-9a-f]{6})$/i); if (!m) return null; const n = parseInt(m[1], 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const colDist = (a, b) => { const x = hexRgb(a), y = hexRgb(b); if (!x || !y) return 999; return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
const lum = h => { const c = hexRgb(h); if (!c) return 0; return (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255; };
function kitsFor(lc, vc) {
  const K = (FFCV_SNAP && FFCV_SNAP.kits) || {};
  const k = (cod, n) => { const q = K[cod]; return q && q[n] && q[n][0] ? q[n] : null; };
  const home = k(lc, 0) || k(lc, 1) || ['#ff7a00', ''];
  let away = k(vc, 0);
  const clash = kit => !kit || colDist(kit[0], home[0]) < 120;
  if (clash(away)) { const a2 = k(vc, 1); away = !clash(a2) ? a2 : (lum(home[0]) < .5 ? ['#ffffff', ''] : ['#1b2a55', '']); }
  return [home, away];
}
let shirtN = 0;
function shirtSvg(kit, dorsal, cap) {
  const [c1, c2] = kit; const id = 'sh' + (++shirtN); const dark = lum(c1) > .62;
  const stroke = dark ? 'rgba(0,0,0,.45)' : 'rgba(255,255,255,.55)';
  const fill = c2 ? `url(#${id})` : c1;
  return `<svg viewBox="0 0 40 40" class="shirt" aria-hidden="true">${c2 ? `<defs><pattern id="${id}" width="8" height="40" patternUnits="userSpaceOnUse"><rect width="8" height="40" fill="${c1}"/><rect width="4" height="40" fill="${c2}"/></pattern></defs>` : ''}
    <path d="M14 4.5 8.5 6.8 2 13.5l5 6 3.6-3V37h18.8V16.5l3.6 3 5-6-6.5-6.7L26 4.5c-1.3 2.4-3.5 3.6-6 3.6s-4.7-1.2-6-3.6z" fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linejoin="round"/>
    <text x="20" y="28.5" text-anchor="middle" class="sn" fill="${dark ? '#17201b' : '#fff'}" stroke="${dark ? 'rgba(255,255,255,.7)' : 'rgba(0,0,0,.45)'}">${esc(dorsal)}</text>
    ${cap ? '<g><circle cx="33" cy="9" r="5.6" fill="#ffd23f" stroke="#17201b" stroke-width="1"/><text x="33" y="11.6" text-anchor="middle" class="sc">C</text></g>' : ''}</svg>`;
}
// líneas del sistema a partir de la posición de cada jugadora en el acta
const DEPTH = { LD: 1, LI: 1, DFC: 1, CAR: 1, LTD: 1, LTI: 1, MCD: 2, MC: 3, MD: 3, MI: 3, MCO: 4, MP: 4, ED: 5, EI: 5, SD: 6, DC: 6, DEL: 6 };
const LAT = p => /^(LI|MI|EI|LTI|CI)$/.test(p) ? 0 : /^(LD|MD|ED|LTD|CD)$/.test(p) ? 2 : 1;
function lineup(side) {
  const tit = side.pl.filter(p => p[2]);
  const gk = tit.find(p => p[4] || p[5] === 'P') || null;
  const rest = tit.filter(p => p !== gk).map(p => ({ p, d: DEPTH[p[5]] || 3 })).sort((a, b) => a.d - b.d || LAT(a.p[5]) - LAT(b.p[5]) || (+a.p[0] - +b.p[0]));
  let counts = str(side.esq).split(/[-.]/).map(Number).filter(n => n > 0); if (counts[0] === 1) counts = counts.slice(1);
  let lines = [];
  // acta sin posiciones ni sistema: se colocan en un sistema estándar por dorsal (y se avisa debajo del campo)
  const noPos = rest.length && rest.every(x => !x.p[5]);
  if (noPos && !(counts.length && counts.reduce((a, b) => a + b, 0) === rest.length)) counts = ({ 10: [4, 4, 2], 9: [4, 3, 1], 8: [3, 3, 1], 7: [3, 2, 1], 6: [2, 2, 1], 5: [2, 2] }[rest.length] || [rest.length]);
  if (counts.length && counts.reduce((a, b) => a + b, 0) === rest.length) { let i = 0; for (const c of counts) { lines.push(rest.slice(i, i + c)); i += c; } }
  else { const g = {}; for (const x of rest) (g[x.d <= 1 ? 1 : x.d >= 5 ? 3 : 2] = g[x.d <= 1 ? 1 : x.d >= 5 ? 3 : 2] || []).push(x); lines = Object.keys(g).sort().map(k => g[k]); }
  lines = lines.map(l => l.sort((a, b) => LAT(a.p[5]) - LAT(b.p[5]) || a.d - b.d || (+a.p[0] - +b.p[0])).map(x => x.p));
  return { gk: gk || null, lines, noPos };
}
function hPitch(a) {
  const [kh, ka] = kitsFor(a.l.cod, a.v.cod);
  const ev = s => { const o = {}; for (const g of a[s].goals) if (g[2] !== '102') (o[g[3]] = o[g[3]] || { g: 0, c: '' }).g++; for (const c of a[s].cards) { const e = (o[c[3]] = o[c[3]] || { g: 0, c: '' }); e.c = c[2] === 'Y' ? (e.c || 'y') : c[2] === 'YY' ? 'yy' : 'r'; } return o; };
  const toks = (s, kit, mirror) => {
    const { gk, lines } = lineup(a[s]); const E = ev(s); const k = lines.length; let html = '';
    const put = (p, x, y) => { const e = E[p[6]] || {}; const X = mirror ? 100 - x : x;
      html += `<button class="hshirt" style="left:${X}%;top:${y}%" data-act="fplayer" data-a="${esc(p[7] || a.c)}" data-s="${p[8] || s}" data-p="${esc(p[6])}" ${p[7] ? 'data-season="1"' : ''} aria-label="${esc(p[0])} ${esc(nameFmt(p[1]))}">${shirtSvg(kit, p[0], p[3])}${e.g ? `<i class="hev g">${IC.ball}${e.g > 1 ? e.g : ''}</i>` : ''}${e.c ? `<i class="hev c ${e.c}"></i>` : ''}</button>`; };
    if (gk) put(gk, 5.5, 50);
    lines.forEach((l, i) => { const x = k > 1 ? 17 + i * (27 / (k - 1)) : 28; const n = l.length; const span = Math.min(78, (n - 1) * 24);
      l.forEach((p, j) => put(p, x, n > 1 ? 50 - span / 2 + j * span / (n - 1) : 50)); });
    return html;
  };
  return `<div class="hhead"><span>${crestHtml(a.l.name)}<b>${esc(a.l.esq || '')}</b></span><span><b>${esc(a.v.esq || '')}</b>${crestHtml(a.v.name)}</span></div>
    <div class="hpitch"><svg class="hlines" viewBox="0 0 105 68" preserveAspectRatio="none" aria-hidden="true"><g fill="none" stroke="rgba(255,255,255,.8)" stroke-width=".45">
      <rect x="1" y="1" width="103" height="66"/><line x1="52.5" y1="1" x2="52.5" y2="67"/><circle cx="52.5" cy="34" r="8.5"/><circle cx="52.5" cy="34" r=".55" fill="#fff"/>
      <rect x="1" y="14" width="16" height="40"/><rect x="1" y="25" width="5.5" height="18"/><rect x="88" y="14" width="16" height="40"/><rect x="98.5" y="25" width="5.5" height="18"/>
      <path d="M17 27a8 8 0 0 1 0 14M88 27a8 8 0 0 0 0 14"/></g></svg>
      ${toks('l', kh, false)}${toks('v', ka, true)}</div>
    ${['l', 'v'].filter(s => lineup(a[s]).noPos).map(s => `<p class="muted small center">El acta no indica las posiciones de ${esc(title(a[s].name))}: van colocadas por dorsal.</p>`).join('')}`;
}
const POS_GROUP = p => p === 'P' ? 0 : (DEPTH[p] || 3) <= 1 ? 1 : (DEPTH[p] || 3) >= 5 ? 3 : 2;
function actaView(c) {
  const a = ACTAS[c];
  const back = '';
  if (!a || a === 'loading') { if (!a) loadActa(c); return `<section class="pad">${back}<div class="card"><p class="muted">${ballSpin()} Cargando el acta…</p></div></section>`; }
  const g = gameOf(c);
  if (g && !g.sc && !(a && typeof a === 'object' && a.susp)) return preView(g, typeof a === 'object' ? a : null, back);
  if (a === 'err') return `<section class="pad">${back}<div class="card"><p class="muted">El acta de este partido todavía no está descargada. Llega con la próxima actualización de la federación.</p></div></section>`;
  const us = ourCod(); const d = dmy(str(a.fecha).replace(/-/g, '/'));
  const nm = n => esc(nameFmt(n));
  const pb = (s, cod, name) => { const T = a[s]; const p = T.pl.find(x => (cod && x[6] === cod) || (!cod && noacc(up(x[1])) === noacc(up(name)))); return p ? `<b class="plink" data-act="fplayer" data-a="${esc(a.c)}" data-s="${s}" data-p="${esc(p[6])}">${nm(name)}</b>` : `<b>${nm(name)}</b>`; };
  // goles y tarjetas en orden de minuto
  const evs = [];
  for (const s of ['l', 'v']) {
    for (const g of a[s].goals) evs.push({ s, m: g[0], html: `<i class="evi">${IC.ball}</i>${pb(s, g[3], g[1])}${g[2] === '101' ? ' <small>(pen.)</small>' : g[2] === '102' ? ' <small>(p.p.)</small>' : ''}` });
    for (const k of a[s].cards) evs.push({ s, m: k[0], html: `<i class="evi">${IC.card(k[2])}</i>${pb(s, k[3], k[1])}${k[2] === 'R' ? ' <small>(roja)</small>' : ''}` });
    for (const x of a[s].subs || []) { const v = Object.entries(x); const min = +(v.find(([k]) => /minuto/.test(k)) || [])[1] || 0; const inn = (v.find(([k]) => /entra/.test(k) && /nombre/.test(k)) || [])[1]; const out = (v.find(([k]) => /sale/.test(k) && /nombre/.test(k)) || [])[1]; if (inn || out) evs.push({ s, m: min, html: `<i class="evi sub">⇄</i>${pb(s, '', inn || '')}${out ? ` <small>por ${nm(out)}</small>` : ''}` }); }
  }
  evs.sort((x, y) => x.m - y.m);
  const timeline = evs.length ? evs.map(e => `<div class="evrow ${e.s}"><div>${e.s === 'l' ? e.html : ''}</div><span class="evm">${e.m ? e.m + "'" : '—'}</span><div>${e.s === 'v' ? e.html : ''}</div></div>`).join('') : '<p class="muted small">Sin goles ni tarjetas en el acta.</p>';
  const team = s => {
    const T = a[s]; const groups = ['Portera', 'Defensas', 'Centrocampistas', 'Delanteras'];
    const E = {}; for (const g of T.goals) if (g[2] !== '102') (E[g[3]] = E[g[3]] || { g: 0, y: 0, r: 0 }).g++; for (const k of T.cards) { const e = (E[k[3]] = E[k[3]] || { g: 0, y: 0, r: 0 }); if (k[2] === 'Y') e.y++; else if (k[2] === 'YY') e.yy = 1; else e.r++; }
    const row = p => { const e = E[p[6]] || {}; return `<button class="lrow" data-act="fplayer" data-a="${esc(a.c)}" data-s="${s}" data-p="${esc(p[6])}"><span class="disc sm">${esc(p[0])}</span><span class="ln"><b>${nm(p[1])}</b>${p[3] ? ' <i class="cap inl">C</i>' : ''}<small>${esc(p[5] || '')}</small></span><span class="le">${e.g ? `<i class="evi">${IC.ball}</i>${e.g > 1 ? e.g : ''}` : ''}${e.yy ? IC.card('YY') : e.y ? IC.card('Y') : ''}${e.r ? IC.card('R') : ''}</span></button>`; };
    const tit = T.pl.filter(p => p[2]), sup = T.pl.filter(p => !p[2]);
    const byG = [0, 1, 2, 3].map(g => tit.filter(p => (p[4] ? 0 : POS_GROUP(p[5])) === g).sort((x, y) => +x[0] - +y[0]));
    return `<div class="card lcard"><div class="lhead">${crestHtml(T.name)}<b data-act="clasTeam" data-v="${esc(T.cod)}">${esc(title(T.name))}</b><small>${esc(T.esq || '')}</small></div>
      ${byG.map((l, i) => l.length ? `<div class="lgrp">${groups[i]}</div>${l.map(row).join('')}` : '').join('')}
      ${sup.length ? `<div class="lgrp">Suplentes</div>${sup.sort((x, y) => +x[0] - +y[0]).map(row).join('')}` : ''}
      ${T.staff.length ? `<div class="lgrp">Cuerpo técnico</div>${T.staff.map(([r, n]) => `<div class="lrow st"><span class="ln"><b>${nm(n)}</b><small>${esc(r)}</small></span></div>`).join('')}` : ''}</div>`;
  };
  const susp = !!a.susp; const gL = susp ? a.l.goals.length : a.l.g, gV = susp ? a.v.goals.length : a.v.g;
  const r = susp ? 'susp' : (() => { const gl = +a.l.g, gv = +a.v.g; if (a.l.cod === us) return gl > gv ? 'w' : gl === gv ? 'd' : 'l'; if (a.v.cod === us) return gv > gl ? 'w' : gl === gv ? 'd' : 'l'; return ''; })();
  return `<section class="pad">${back}
    <div class="card acthead"><div class="am"><span class="cap1">${d ? ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][d.getDay()] + ' ' + d.getDate() + ' de ' + MESES[d.getMonth()] : esc(a.fecha)}</span> · Jornada ${esc(a.j)}${a.hora ? ' · ' + esc(a.hora) : ''}</div>
      <div class="asc"><button class="ateam" data-act="clasTeam" data-v="${esc(a.l.cod)}">${crestHtml(a.l.name, 'big')}<b class="${a.l.cod === us ? 'us' : ''}">${esc(title(a.l.name))}</b></button>
        <span class="ares ${r}">${esc(gL)}<i>-</i>${esc(gV)}${susp ? '<em class="estado">Suspendido</em>' : ''}</span>
        <button class="ateam" data-act="clasTeam" data-v="${esc(a.v.cod)}">${crestHtml(a.v.name, 'big')}<b class="${a.v.cod === us ? 'us' : ''}">${esc(title(a.v.name))}</b></button></div>
      ${susp ? `<div class="am">El partido se suspendió${a.motivo ? ' (' + esc(a.motivo) + ')' : ''}. Esto es lo que recoge el acta hasta entonces.</div>` : ''}</div>
    <div class="card"><div class="eyebrow">Alineaciones</div>${hPitch(a)}</div>
    <div class="card"><div class="eyebrow">Goles y tarjetas</div>${timeline}</div>
    ${team('l')}${team('v')}
    ${campoCard(a.campo)}
    ${a.arb.length ? `<div class="card"><div class="eyebrow">Árbitros</div>${a.arb.map(([t, n]) => `<div class="lrow st"><span class="ln"><b>${nm(n)}</b><small>${esc(t)}</small></span></div>`).join('')}</div>` : ''}</section>`;
}
// Ficha de una jugadora: su partido y su temporada (actas de la federación)
function renderFPlayer(root, s) {
  const a = ACTAS[s.a]; if (!a || typeof a !== 'object') { UI.sheet = null; return; }
  const T = a[s.s]; const p = T.pl.find(x => x[6] === s.p); if (!p) { UI.sheet = null; return; }
  root.classList.add('open');
  const key = noacc(up(p[1]));
  const tm = FFCV_SNAP && FFCV_SNAP.teams.find(t => t.cod === T.cod); const P = tm && tm.pl.find(x => noacc(up(x[0])) === key);
  const gs = T.goals.filter(g => g[3] === p[6]), cs = T.cards.filter(k => k[3] === p[6]);
  // si es de nuestro equipo y hay Excel: enlace a sus estadísticas completas
  let full = '';
  if (T.cod === ourCod() && !fedOnly() && S.sheets.length) {
    const A = aggregate(S.sheets.map(x => S.stats.sums[x.id]).filter(Boolean));
    const first = noacc(up(p[1])).split(',').pop().trim().split(' ')[0];
    const q = A.players.find(x => str(x.dorsal) === str(p[0]) && noacc(up(x.name)).includes(first)) || A.players.find(x => noacc(up(x.name)).includes(first) && first.length > 2);
    if (q) full = `<button class="btn primary wide" data-act="fplayerFull" data-key="${esc(q.key)}">Ver sus estadísticas completas</button>`;
  }
  const body = `<div class="fphead"><span class="disc">${esc(p[0])}</span><div><b>${esc(nameFmt(p[1]))}</b>${p[3] ? ' <i class="cap inl">C</i>' : ''}<small>${esc(title(T.name))}${p[5] ? ' · ' + esc(p[5]) : ''}</small></div></div>
    ${s.season ? '' : `<div class="eyebrow">En este partido</div>
    <p class="small">${p[2] ? 'Titular' : 'Suplente'}${p[3] ? ', capitana' : ''}${gs.length ? ` · ${gs.length} gol${gs.length > 1 ? 'es' : ''} (${gs.map(g => g[0] + "'" + (g[2] === '101' ? ' pen.' : '')).join(', ')})` : ''}${cs.length ? ` · ${cs.map(k => (k[2] === 'Y' ? 'amarilla' : k[2] === 'YY' ? 'segunda amarilla (expulsada)' : 'roja') + ' ' + k[0] + "'").join(', ')}` : ''}</p>`}
    ${P ? `<div class="eyebrow">Temporada</div><div class="tiles fp"><div class="tile"><small>Convocada</small><b>${P[3]}</b></div><div class="tile"><small>Titular</small><b>${P[4]}</b></div><div class="tile"><small>Goles</small><b>${P[5]}${P[6] ? `<small> (${P[6]} p.)</small>` : ''}</b></div><div class="tile"><small>Tarjetas</small><b class="tcards">${IC.card('Y')}${P[8]}<span></span>${P[11] ? `${IC.card('YY')}${P[11]}<span></span>` : ''}${IC.card('R')}${P[9] - (P[11] || 0)}</b></div></div>${P[10] ? `<p class="small muted">Capitana en ${P[10]} partido${P[10] > 1 ? 's' : ''}.</p>` : ''}` : ''}
    ${full}`;
  root.innerHTML = `<div class="scrim" data-act="close"></div><div class="panel" role="dialog" aria-modal="true"><div class="grab"></div><div class="ph"><h3>Jugadora</h3><button class="x" data-act="close" aria-label="Cerrar">×</button></div><div class="pb">${body}</div></div>`;
}
// ===== ACTUALIZAR CON LA FEDERACIÓN AL MOMENTO (botón ↻) =====
// La web de la federación solo se puede leer desde la tarea de GitHub: el botón la lanza con la clave de GitHub de Marta
// (guardada en la hoja de la app, fila «gh_token»), espera a que termine y carga los datos nuevos.
const GH_API = 'https://api.github.com/repos/locust033/apolo_stats';
const ghTok = () => str(S.ghToken || AV.cfg.gh_token).trim();
const ghHead = t => ({ Authorization: 'Bearer ' + t, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
function applyFfcvJson(j) {
  const snap = parseFfcvRows([['at', j.at], ...(j.rows || []).filter(x => x[0] !== 'at')]);
  if (snap) { FFCV_SNAP = snap; try { localStorage.setItem(ffcvKey(), JSON.stringify(snap)); } catch (e) {} }
  return snap;
}
function fedDiff(a, b) {
  if (!b) return 'Sin datos nuevos.';
  if (!a) return 'Datos de la federación cargados.';
  const key = x => x[7] || `${x[0]}|${x[2]}|${x[3]}`;
  const old = new Set(a.matches.map(key)); const nuevos = b.matches.filter(x => !old.has(key(x)));
  const us = ourCod(); const mio = nuevos.find(x => x[2] === us || x[3] === us);
  const sk = x => x.join('|'); const os = new Set(a.sanc.map(sk)); const ns = b.sanc.filter(x => !os.has(sk(x))).length;
  const parts = [];
  if (nuevos.length) parts.push(`${nuevos.length} resultado${nuevos.length > 1 ? 's' : ''} nuevo${nuevos.length > 1 ? 's' : ''}${mio ? ` (el nuestro: ${title(mio[4])} ${mio[6]} ${title(mio[5])})` : ''}`);
  if (ns) parts.push(`${ns} sanci${ns > 1 ? 'ones nuevas' : 'ón nueva'}`);
  return parts.length ? parts.join(' y ') + '.' : 'Ya estaba todo al día.';
}
async function fedNotify(text) {
  showToast(text);
  if (document.hidden) try { const reg = await navigator.serviceWorker.ready; await reg.showNotification('Datos de la federación', { body: text.replace(/<[^>]+>/g, ''), icon: 'icons/icon-192.png', tag: 'fed' }); } catch (e) {}
}
async function fedRefresh() {
  if (UI.fed) return;
  if (!ready()) return signIn('');
  const team = ourCod(); if (!team) return;
  UI.fed = { msg: 'Consultando la federación…' }; render();
  const step = m => { if (UI.fed) { UI.fed.msg = m; render(); } };
  try {
    if (!ghTok() && appSid()) try { const rows = (await call('get_values', { range: `'AVISOS'!A1:B600`, sid: appSid() }, { read: true })).values || []; const t = (rows.find(r => r[0] === 'gh_token') || [])[1]; if (t) { S.ghToken = t; persist(); } } catch (e) {}
    if (!fedOnly()) await refreshSheets().catch(() => {});
    const tok = ghTok();
    if (!tok) {
      await setAvisosKeyApp('ffcv_sync:' + team, new Date().toISOString()).catch(() => {});
      await loadFfcv(); if (!fedOnly()) await loadStats(true);
      UI.fed = null; render();
      return fedNotify('Para consultar la federación al momento falta la clave de GitHub (Ajustes › App). Sin ella, los datos se ponen al día solos cada pocas horas.');
    }
    const H = ghHead(tok); const before = FFCV_SNAP;
    const nc = () => `&_=${Date.now()}`;
    // última versión de los datos y última consulta antes de pedir la nueva
    const lastSha = async () => { const r = await fetch(`${GH_API}/commits?path=data/ffcv/${team}.json&sha=main&per_page=1${nc()}`, { headers: H, cache: 'no-store' }); const j = r.ok ? await r.json() : []; return (j[0] || {}).sha || ''; };
    const lastRun = async () => { const r = await fetch(`${GH_API}/actions/workflows/avisos.yml/runs?event=workflow_dispatch&per_page=1${nc()}`, { headers: H, cache: 'no-store' }); const j = r.ok ? await r.json() : {}; return (j.workflow_runs || [])[0] || null; };
    const sha0 = await lastSha().catch(() => ''); const run0 = await lastRun().catch(() => null);
    const r = await fetch(`${GH_API}/actions/workflows/avisos.yml/dispatches`, { method: 'POST', headers: H, body: JSON.stringify({ ref: 'main', inputs: { team } }) });
    if (r.status === 401 || r.status === 403 || r.status === 404) throw { message: 'GitHub no acepta la clave (¿ha caducado o le falta el permiso de Actions?). Revísala en Ajustes › App.' };
    if (!r.ok) throw { message: `GitHub respondió ${r.status}.` };
    // se espera a que cambien los datos (la consulta los guarda al terminar); como mucho 5 minutos
    let changed = false, doneAt = 0;
    for (let i = 0; i < 60 && !changed; i++) {
      await sleep(5000);
      const sh = await lastSha().catch(() => ''); if (sh && sh !== sha0) { changed = true; break; }
      const run = await lastRun().catch(() => null);
      if (run && (!run0 || run.id !== run0.id) && run.status === 'completed') { if (!doneAt) doneAt = Date.now(); else if (Date.now() - doneAt > 20000) break; }
    }
    if (!changed && !doneAt) throw { message: 'La consulta está tardando más de lo normal. Los datos llegarán solos en unos minutos.' };
    step('Cargando los datos nuevos…');
    const raw = await fetch(`${GH_API}/contents/data/ffcv/${team}.json?ref=main`, { headers: { ...H, Accept: 'application/vnd.github.raw+json' }, cache: 'no-store' });
    if (!raw.ok) throw { message: `No se pudieron leer los datos nuevos (${raw.status}).` };
    const j = await raw.json();
    const fresh = before && j.at && before.at && Date.parse(j.at) > Date.parse(before.at) || !before;
    const snap = applyFfcvJson(j);
    UI.fedFresh = Date.now(); for (const k of Object.keys(ACTAS)) delete ACTAS[k];
    if (!fedOnly()) await loadStats(true).catch(() => {});
    UI.fed = null; render();
    fedNotify(fresh ? 'Actualizado con la federación. ' + fedDiff(before, snap) : 'La federación no ha respondido bien esta vez: los datos siguen siendo los de antes. Prueba de nuevo en un rato.');
  } catch (e) { UI.fed = null; render(); fedNotify('No se pudo actualizar: ' + (e && e.message ? e.message : errText(e))); }
}
const fedBusyBar = () => ''; // mientras actualiza solo gira el balón en el botón ↻
// Clave de GitHub (Ajustes › App)
function ghCard() {
  const has = !!ghTok();
  return `<div class="card"><h3 class="h3">Actualizar al momento</h3>
    ${has && !UI.ghEdit ? `<div class="locked">${IC.check2}<b>Clave de GitHub guardada</b></div>
      <p class="muted small">Con el botón ↻ la app consulta la federación en ese momento (tarda 1 o 2 minutos) y te avisa al terminar.</p>
      <div class="acts"><button class="btn ghost" data-act="ghTest">Probar</button><button class="btn ghost" data-act="ghEdit">Cambiar</button></div>`
    : `<p class="muted small">La web de la federación solo la puede leer la tarea de GitHub. Para que el botón ↻ la lance al momento hace falta una clave de GitHub con permiso para ejecutar las tareas del proyecto. Se guarda en tu hoja «Stats Apolo app», así sirve en todos tus móviles.</p>
      <p class="small"><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">Crear la clave en GitHub</a>: repositorio <b>apolo_stats</b>, permiso <b>Actions: Read and write</b>.</p>
      ${field('Clave', `<input id="ghInput" type="password" value="" placeholder="github_pat_…" autocapitalize="off" autocorrect="off" autocomplete="off">`)}
      <div class="acts"><button class="btn primary" data-act="ghSave">Guardar</button>${has ? '<button class="btn ghost" data-act="ghCancel">Cancelar</button>' : ''}</div>`}
    ${UI.ghMsg ? `<p class="small ${UI.ghOk ? 'ok' : 'muted'}">${esc(UI.ghMsg)}</p>` : ''}</div>`;
}
async function ghCheck(tok) {
  const r = await fetch(`${GH_API}/actions/workflows/avisos.yml`, { headers: ghHead(tok), cache: 'no-store' }).catch(() => null);
  return !!(r && r.ok);
}
function navPush() { const st = S.ui.nav = S.ui.nav || []; st.push({ a: S.ui.acta || null, t: S.ui.clasTeam || null, k: !!S.ui.clasCal, y: window.scrollY }); if (st.length > 20) st.shift(); }
// ===== PARTIDOS SIN JUGAR O SUSPENDIDOS: información, campo, bajas y alineaciones probables =====
// Partido de la jornada a partir de su acta: [jugado] de M, [por jugar o suspendido] de F
function gameOf(c) {
  if (!FFCV_SNAP || !c) return null;
  const m = FFCV_SNAP.matches.find(x => x[7] === c);
  if (m) return { j: m[0], d: dmy(m[1]), lc: m[2], vc: m[3], ln: m[4], vn: m[5], sc: scoreOf(m[6]), acta: c };
  const f = (FFCV_SNAP.fix || []).find(x => x[8] === c);
  if (f) return { j: f[0], d: dmy(f[1]), hora: f[2], lc: f[3], vc: f[4], ln: f[5], vn: f[6], campo: f[7], acta: c, st: f[9], motivo: f[10] };
  return null;
}
const ESTADO = { 3: 'Suspendido', 2: 'Aplazado' };
const estadoOf = g => g && (ESTADO[g.st] || (g.motivo ? title(g.motivo) : ''));
// Dirección del campo (la de la federación) y botón para Google Maps
function campoCard(name) {
  if (!name) return '';
  const c = (FFCV_SNAP && FFCV_SNAP.campos || {})[campoKey(name)];
  const addr = c ? [c.dir, [c.cp, c.loc].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '';
  const q = c && c.lat && c.lng && +c.lat && +c.lng ? `${c.lat},${c.lng}` : [name, addr].filter(Boolean).join(', ');
  return `<div class="card campo"><div class="eyebrow">Campo</div><b>${esc(title(lugarFmt(name)))}</b>${addr ? `<p class="muted small">${esc(addr)}</p>` : ''}
    <a class="btn primary wide maps" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}" target="_blank" rel="noopener">${IC.pin}Cómo llegar</a></div>`;
}
// Sanciones de un equipo: cada sanción empieza a contar el primer partido después del comité
const ymdDay = v => { const m = str(v).match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
function sancionesDe(cod) {
  if (!FFCV_SNAP) return [];
  // partidos que cuentan para cumplir: los jugados y los suspendidos ya empezados (la sancionada no pudo jugarlos)
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const played = [...FFCV_SNAP.matches.filter(x => (x[2] === cod || x[3] === cod) && scoreOf(x[6])).map(x => ({ d: dmy(x[1]), j: x[0] })),
    ...(FFCV_SNAP.fix || []).filter(x => (x[3] === cod || x[4] === cod) && x[9] === '3' && dmy(x[1]) && dmy(x[1]) < today).map(x => ({ d: dmy(x[1]), j: x[0], susp: 1 }))]
    .sort((a, b) => ((a.d ? +a.d : 0) - (b.d ? +b.d : 0)) || a.j - b.j);
  const fut = (FFCV_SNAP.fix || []).filter(x => (x[3] === cod || x[4] === cod) && x[3] && x[4] && x[9] !== '3' && !/descansa/i.test(x[5] + ' ' + x[6]))
    .map(x => ({ d: dmy(x[1]), j: x[0], acta: x[8], oppCod: x[3] === cod ? x[4] : x[3], opp: x[3] === cod ? x[6] : x[5] }))
    .sort((a, b) => ((a.d ? +a.d : 9e15) - (b.d ? +b.d : 9e15)) || a.j - b.j);
  const g = new Map();
  for (const s of FFCV_SNAP.sanc.filter(s => s[2] === cod)) {
    const k = (s[7] || noacc(up(s[3]))) + '|' + s[0]; const o = g.get(k) || { n: nameFmt(s[3]), lic: s[7], fecha: s[0], j: s[1], partidos: 0, motivos: [] };
    o.partidos += +s[6] || 0; const mt = str(s[5] || s[4]).trim(); if (mt && !o.motivos.includes(mt)) o.motivos.push(mt); g.set(k, o);
  }
  return [...g.values()].map(o => {
    const cd = ymdDay(o.fecha); const after = x => !cd || !x.d || x.d > cd;
    const sv = played.filter(after).slice(0, o.partidos); const served = sv.length; const pend = Math.max(0, o.partidos - served);
    return { ...o, served, pend, inSusp: sv.filter(x => x.susp).map(x => x.j), misses: fut.filter(after).slice(0, pend) };
  }).sort((a, b) => (b.pend > 0) - (a.pend > 0) || str(b.fecha).localeCompare(str(a.fecha)));
}
const motivoCorto = m => { const t = str(m).trim().replace(/\s+/g, ' '); return /doble amonestaci/i.test(t) ? 'Doble amarilla' : t.charAt(0).toUpperCase() + t.slice(1); };
const fechaCorta = v => { const d = ymdDay(v); return d ? `${d.getDate()} ${MESES[d.getMonth()].slice(0, 3)}` : esc(v); };
function sancItem(o) {
  const us = ourCod();
  const miss = o.misses.map(x => `J${x.j}${x.oppCod === us ? ' <b>contra nosotras</b>' : ` vs ${esc(title(x.opp))}`}`);
  const st = o.pend ? (miss.length ? `No puede jugar: ${miss.join(', ')}` : `Le ${o.pend > 1 ? 'quedan ' + o.pend + ' partidos' : 'queda 1 partido'}`) : `Ya cumplida${o.inSusp.length ? ` (en el partido suspendido de la J${o.inSusp.join(', J')})` : ''}`;
  return `<li class="${o.pend ? 'bad' : 'done'}"><b>${esc(o.n)}</b><span>Comité del ${fechaCorta(o.fecha)} · ${o.motivos.map(motivoCorto).map(esc).join(' · ')} · ${o.partidos} partido${o.partidos > 1 ? 's' : ''}</span><em>${st}</em></li>`;
}
// Once probable: las titulares de sus últimos partidos (los más recientes pesan más), sin las sancionadas
const PRE_N = 5;
function lastActas(cod) {
  return FFCV_SNAP.matches.filter(x => (x[2] === cod || x[3] === cod) && x[7] && scoreOf(x[6])).sort((a, b) => b[0] - a[0]).slice(0, PRE_N).map(x => x[7]);
}
function probable(cod, name, outLic) {
  const cs = lastActas(cod); const pend = cs.filter(c => !ACTAS[c] || ACTAS[c] === 'loading'); pend.forEach(c => { if (!ACTAS[c]) loadActa(c); });
  if (pend.length) return { loading: true };
  const P = new Map(); const esq = {}; let n = 0;
  cs.forEach((c, i) => { const a = ACTAS[c]; if (!a || typeof a !== 'object') return; const T = a.l.cod === cod ? a.l : a.v.cod === cod ? a.v : null; if (!T || !T.pl.length) return;
    n++; if (T.esq) esq[T.esq] = (esq[T.esq] || 0) + 1; const w = PRE_N - i;
    const sd = T === a.l ? 'l' : 'v';
    for (const p of T.pl) { const k = p[6] || p[1]; const o = P.get(k) || { p, c, sd, w: 0, tit: 0, gk: 0, pos: {} };
      if (!o.p[5] && p[5]) { o.p = p; o.c = c; o.sd = sd; } if (p[2]) { o.tit++; o.w += w; if (p[4]) o.gk++; if (p[5]) o.pos[p[5]] = (o.pos[p[5]] || 0) + 1; } P.set(k, o); } });
  const out = new Set(outLic);
  const all = [...P.values()].filter(o => o.tit && !out.has(o.p[6]) && !out.has(noacc(up(o.p[1]))));
  const gk = all.filter(o => o.gk).sort((a, b) => b.w - a.w)[0];
  const rest = all.filter(o => o !== gk).sort((a, b) => b.w - a.w || b.tit - a.tit).slice(0, gk ? 10 : 11);
  const pick = [gk, ...rest].filter(Boolean).map(o => { const pos = Object.entries(o.pos).sort((a, b) => b[1] - a[1])[0]; return { o, row: [o.p[0], o.p[1], 1, 0, o === gk ? 1 : 0, pos ? pos[0] : '', o.p[6], o.c, o.sd] }; });
  const e = Object.entries(esq).sort((a, b) => b[1] - a[1])[0];
  return { n, side: { cod, name, esq: e ? e[0] : '', pl: pick.map(x => x.row), goals: [], cards: [], staff: [] }, list: pick.map(x => ({ p: x.row, tit: x.o.tit })) };
}
function preView(g, a, back) {
  const us = ourCod(); const d = g.d; const est = estadoOf(g);
  const hora = (a && a.hora) || g.hora; const campo = (a && a.campo) || g.campo;
  const sl = sancionesDe(g.lc).filter(o => o.misses.some(x => x.acta === g.acta)), sv = sancionesDe(g.vc).filter(o => o.misses.some(x => x.acta === g.acta));
  const L = probable(g.lc, g.ln, sl.map(o => o.lic || noacc(up(o.n)))), V = probable(g.vc, g.vn, sv.map(o => o.lic || noacc(up(o.n))));
  let pitch = '';
  if (L.loading || V.loading) pitch = `<p class="muted small">${ballSpin()} Mirando sus últimos partidos…</p>`;
  else if (L.side.pl.length || V.side.pl.length) pitch = hPitch({ c: 'pre', l: L.side, v: V.side });
  else pitch = '<p class="muted small">Todavía no hay actas para calcularlas.</p>';
  const plist = (X, nm) => X.loading || !X.list.length ? '' : `<div class="card lcard"><div class="lhead">${crestHtml(nm)}<b data-act="clasTeam" data-v="${esc(X.side.cod)}">${esc(title(nm))}</b><small>${esc(X.side.esq || '')}</small></div>
    ${X.list.map(({ p, tit }) => `<button class="lrow" data-act="fplayer" data-a="${esc(p[7])}" data-s="${p[8]}" data-p="${esc(p[6])}" data-season="1"><span class="disc sm">${esc(p[0])}</span><span class="ln"><b>${esc(nameFmt(p[1]))}</b><small>${esc(p[5] || (p[4] ? 'P' : ''))}</small></span><span class="le muted small">titular ${tit}/${X.n}</span></button>`).join('')}</div>`;
  const bajas = (list, nm) => list.length ? `<p class="small"><b>${esc(title(nm))}</b></p><ul class="slist">${list.map(sancItem).join('')}</ul>` : '';
  return `<section class="pad">${back}
    <div class="card acthead"><div class="am"><span class="cap1">${d ? ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][d.getDay()] + ' ' + d.getDate() + ' de ' + MESES[d.getMonth()] : 'Sin fecha'}</span> · Jornada ${esc(g.j)}</div>
      <div class="asc"><button class="ateam" data-act="clasTeam" data-v="${esc(g.lc)}">${crestHtml(g.ln, 'big')}<b class="${g.lc === us ? 'us' : ''}">${esc(title(g.ln))}</b></button>
        <span class="ares pre">${est ? `<em class="estado">${esc(est)}</em>` : esc(hora || 'vs')}</span>
        <button class="ateam" data-act="clasTeam" data-v="${esc(g.vc)}">${crestHtml(g.vn, 'big')}<b class="${g.vc === us ? 'us' : ''}">${esc(title(g.vn))}</b></button></div></div>
    ${campoCard(campo)}
    ${a && a.arb && a.arb.length ? `<div class="card"><div class="eyebrow">Árbitros</div>${a.arb.map(([t, n]) => `<div class="lrow st"><span class="ln"><b>${esc(nameFmt(n))}</b><small>${esc(t)}</small></span></div>`).join('')}</div>` : ''}
    <div class="card"><div class="eyebrow">Bajas por sanción</div>${sl.length || sv.length ? bajas(sl, g.ln) + bajas(sv, g.vn) : '<p class="muted small">Ninguna jugadora sancionada para este partido.</p>'}</div>
    <div class="card"><div class="eyebrow">Alineaciones probables</div>${pitch}<p class="muted small center">Según las titulares de sus últimos ${PRE_N} partidos, sin las sancionadas.</p></div>
    ${plist(L, g.ln)}${plist(V, g.vn)}</section>`;
}
// ===== RESULTADOS DE CADA JORNADA (todos los partidos del grupo) =====
const allJ = () => { if (!FFCV_SNAP) return 0; const js = [...FFCV_SNAP.matches, ...(FFCV_SNAP.fix || []), ...FFCV_SNAP.cal].map(x => +x[0]).filter(n => n > 0); return js.length ? Math.max(...js) : 0; };
function jornadaGames(j) {
  const g = [];
  for (const x of FFCV_SNAP.matches) if (x[0] === j) g.push({ d: dmy(x[1]), lc: x[2], vc: x[3], ln: x[4], vn: x[5], sc: scoreOf(x[6]), acta: x[7] });
  for (const x of FFCV_SNAP.fix || []) if (x[0] === j && !/descansa/i.test(x[5] + ' ' + x[6]) && x[3] && x[4]) g.push({ d: dmy(x[1]), hora: x[2], lc: x[3], vc: x[4], ln: x[5], vn: x[6], campo: x[7], acta: x[8], st: x[9], motivo: x[10] });
  g.sort((a, b) => ((a.d ? +a.d : 9e15) - (b.d ? +b.d : 9e15)) || str(a.hora).localeCompare(str(b.hora)));
  const playing = new Set(g.flatMap(x => [x.lc, x.vc]));
  const rest = FFCV_SNAP.clas.filter(c => !playing.has(c[1])).map(c => c[2]);
  return { games: g, rest };
}
function resultsView() {
  const N = allJ(); if (!N) return '<div class="card"><p class="muted">Todavía no hay jornadas.</p></div>';
  const j = Math.min(Math.max(1, S.ui.resJ || lastPlayedJ() || 1), N);
  const { games, rest } = jornadaGames(j); const us = ourCod();
  const dayName = d => d ? ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][d.getDay()] + ' ' + d.getDate() + ' ' + MESES[d.getMonth()].slice(0, 3) : '';
  const done = games.filter(x => x.sc).length; games.filter(x => x.st === '3' && x.acta && !ACTAS[x.acta]).forEach(x => loadActa(x.acta));
  const nav = `<div class="jnav"><button class="btn icon" data-act="resJ" data-v="${j - 1}" ${j <= 1 ? 'disabled' : ''} aria-label="Jornada anterior">‹</button>
    <select class="resj" data-act-change="resJ">${Array.from({ length: N }, (_, i) => i + 1).map(n => `<option value="${n}" ${n === j ? 'selected' : ''}>Jornada ${n}</option>`).join('')}</select>
    <button class="btn icon" data-act="resJ" data-v="${j + 1}" ${j >= N ? 'disabled' : ''} aria-label="Jornada siguiente">›</button></div>`;
  const side = (cod, name, cls) => `<span class="rteam ${cls} ${cod === us ? 'us' : ''}">${cls === 'l' ? `<b>${esc(title(name))}</b>${crestHtml(name)}` : `${crestHtml(name)}<b>${esc(title(name))}</b>`}</span>`;
  const rows = games.map(x => {
    const mine = x.lc === us || x.vc === us; let cls = '';
    if (x.sc && mine) { const [a, b] = x.lc === us ? x.sc : [x.sc[1], x.sc[0]]; cls = a > b ? 'w' : a === b ? 'd' : 'l'; }
    const est = estadoOf(x);
    const mid = x.sc ? `<span class="rsc ${cls}">${x.sc[0]}<i>-</i>${x.sc[1]}</span>` : est ? `<span class="rsc susp">${esc(est.slice(0, 5))}.</span>` : `<span class="rsc pend">${esc(x.hora || '—')}</span>`;
    return `<div class="rgame ${mine ? 'mine' : ''} ${x.acta ? 'tap' : ''}" ${x.acta ? `data-act="actaOpen" data-v="${esc(x.acta)}"` : ''}><div class="rmeta"><span class="cap1">${esc(dayName(x.d))}</span>${est ? ` · <b class="estado">${esc(est)}</b>` : !x.sc && x.campo ? ` · ${esc(title(lugarFmt(x.campo)))}` : ''}</div>
      <div class="rline">${side(x.lc, x.ln, 'l')}${mid}${side(x.vc, x.vn, 'v')}</div></div>`;
  }).join('');
  return `${nav}<div class="card rescard"><div class="eyebrow">${done === games.length && games.length ? 'Jornada terminada' : done ? `${done} de ${games.length} partidos jugados` : 'Por jugar'}</div>${rows || '<p class="muted small">Sin partidos en esta jornada.</p>'}
    ${rest.length ? `<p class="rrest muted small">Descansa: <b>${rest.map(n => esc(title(n))).join(', ')}</b></p>` : ''}</div>`;
}
function clasView() {
  if (!FFCV_SNAP || !FFCV_SNAP.clas.length) return `<section class="pad"><div class="card"><h3 class="h3">Sin clasificación</h3><p class="muted">La clasificación sale de la federación. Conecta el Excel de tu equipo en Ajustes y espera a que se descarguen sus datos.</p></div></section>`;
  if (S.ui.acta) return actaView(S.ui.acta);
  if (S.ui.clasTeam && FFCV_SNAP.clas.some(c => c[1] === S.ui.clasTeam)) return clasTeamView(S.ui.clasTeam);
  const cv = S.ui.clasView || 'res';
  const top = `<div class="clastop"><div class="seg wide clastabs">${[['res', 'Resultados'], ['tabla', 'Clasificación']].map(([v, l]) => `<button class="${cv === v ? 'on' : ''}" data-act="clasView" data-v="${v}">${l}</button>`).join('')}</div>
    <button class="refbtn" data-act="calRefresh" ${UI.fed ? 'disabled' : ''} aria-label="Actualizar con la federación" title="Actualizar con la federación">${UI.fed ? ballSpin() : '↻'}</button></div>${fedBusyBar()}`;
  const age = `<p class="muted small center">Datos de la federación: ${ffcvAge()}.</p>`;
  if (cv === 'res') return `<section class="pad">${top}${resultsView()}${age}</section>`;
  const lastJ = lastPlayedJ(); const mode = S.ui.clasMode || 'all'; const upTo = Math.min(S.ui.clasJ || lastJ, lastJ);
  const rows = standings(mode, upTo);
  const sk = S.ui.clasSort || 'pos', dir = S.ui.clasDir || 1;
  const val = { pos: t => t.pos, name: t => t.name, pts: t => t.pts, pj: t => t.pj, g: t => t.g, e: t => t.e, p: t => t.p, gf: t => t.gf, gc: t => t.gc, dg: t => t.dg, form: t => t.form.reduce((s, f) => s + { w: 3, d: 1, l: 0 }[f.r], 0) }[sk] || (t => t.pos);
  const sorted = [...rows].sort((a, b) => { const x = val(a), y = val(b); const c = typeof x === 'string' ? x.localeCompare(y, 'es') : x - y; return (c * (['pos', 'name'].includes(sk) ? 1 : -1) * dir) || a.pos - b.pos; });
  const th = (k, l, cls = '') => `<th class="${cls} ${sk === k ? 'on' : ''}" data-act="clasSort" data-k="${k}">${l}${sk === k ? `<i>${dir === 1 ? '▾' : '▴'}</i>` : ''}</th>`;
  const us = ourCod();
  const jSel = `<select class="clasj" data-act-change="clasJ">${Array.from({ length: lastJ }, (_, i) => lastJ - i).map(j => `<option value="${j}" ${j === upTo ? 'selected' : ''}>${j === lastJ ? `Jornada ${j} (actual)` : `Jornada ${j}`}</option>`).join('')}</select>`;
  return `<section class="pad">${top}
    <div class="seg wide clasmode">${[['all', 'General'], ['home', 'En casa'], ['away', 'Fuera']].map(([v, l]) => `<button class="${mode === v ? 'on' : ''}" data-act="clasMode" data-v="${v}">${l}</button>`).join('')}</div>
    <div class="clasbar"><span class="muted small">Hasta la</span>${jSel}</div>
    <div class="card ctable"><div class="tscroll"><table class="clas">
      <thead><tr>${th('pos', '#', 'stk')}${th('name', 'Equipo', 'nm')}${th('pts', 'PTS', 'pts')}${th('pj', 'PJ')}${th('g', 'G')}${th('e', 'E')}${th('p', 'P')}${th('gf', 'GF')}${th('gc', 'GC')}${th('dg', 'DG')}${th('form', 'Últimos 5', 'frm')}</tr></thead>
      <tbody>${sorted.map(t => `<tr class="${t.cod === us ? 'us' : ''}" data-act="clasTeam" data-v="${esc(t.cod)}">
        <td class="stk"><div class="stkin"><span class="pos">${t.pos}</span>${crestHtml(t.name)}</div></td><td class="nm">${esc(title(t.name))}</td><td class="pts"><b>${t.pts}</b></td>
        <td>${t.pj}</td><td>${t.g}</td><td>${t.e}</td><td>${t.p}</td><td>${t.gf}</td><td>${t.gc}</td><td>${t.dg > 0 ? '+' : ''}${t.dg}</td>
        <td class="frm"><div class="frmin">${t.form.map(formPill).join('') || '<span class="muted">—</span>'}</div></td></tr>`).join('')}</tbody></table></div></div>
    ${mode === 'all' ? '' : `<p class="muted small center">Solo los partidos ${mode === 'home' ? 'en casa' : 'fuera'}.</p>`}${age}</section>`;
}
// Calendario y resultados de un equipo (jugados y por jugar)
function teamFixtures(cod) {
  const out = [];
  for (const x of FFCV_SNAP.matches) if ((x[2] === cod || x[3] === cod) && x[0] > 0) {
    const home = x[2] === cod; const sc = scoreOf(x[6]); const gf = sc ? (home ? sc[0] : sc[1]) : null, ga = sc ? (home ? sc[1] : sc[0]) : null;
    out.push({ j: x[0], d: dmy(x[1]), home, opp: home ? x[5] : x[4], oppCod: home ? x[3] : x[2], gf, ga, r: sc ? (gf > ga ? 'w' : gf === ga ? 'd' : 'l') : '' });
  }
  for (const x of FFCV_SNAP.fix || []) if (x[3] === cod || x[4] === cod) {
    const home = x[3] === cod; const opp = home ? x[6] : x[5];
    out.push({ j: x[0], d: dmy(x[1]), hora: x[2], home, opp, oppCod: home ? x[4] : x[3], rest: /descansa/i.test(opp) || !(home ? x[4] : x[3]), campo: x[7], st: x[9] });
  }
  return out.sort((a, b) => a.j - b.j);
}
function clasTeamView(cod) {
  const st = standings('all'); const t = st.find(x => x.cod === cod) || {}; const name = t.name || (FFCV_SNAP.clas.find(c => c[1] === cod) || [])[2] || '';
  const tm = FFCV_SNAP.teams.find(x => x.cod === cod) || { es: [] }; const esC = tm.es.reduce((o, e) => (o[e] = (o[e] || 0) + 1, o), {}); const esTop = Object.entries(esC).sort((a, b) => b[1] - a[1])[0];
  const fx = teamFixtures(cod); const dayName = d => d ? ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][d.getDay()] + ' ' + d.getDate() + ' ' + MESES[d.getMonth()].slice(0, 3) : '';
  const next = fx.find(x => !x.r && !x.rest && x.st !== '3');
  const rowOf = x => x.rest
    ? `<div class="hrow rest"><span class="cj">J${x.j}</span><span class="crest none"><b>—</b></span><span class="hname">Descanso<small class="cap1">${dayName(x.d)}</small></span></div>`
    : `<button class="hrow ${x.r} ${next && x === next ? 'next' : ''}" data-act="clasTeam" data-v="${esc(x.oppCod)}"><span class="cj">J${x.j}</span>${crestHtml(x.opp)}<span class="hname">${esc(title(x.opp))}<small><i class="ha ${x.home ? 'h' : 'a'}">${x.home ? IC.home : IC.plane}</i><span class="cap1">${dayName(x.d)}</span>${x.st === '3' ? ' · <b class="estado">Suspendido</b>' : !x.r && x.hora ? ` · ${esc(x.hora)}` : ''}</small></span>${x.r ? `<b class="cres">${x.home ? `${x.gf}-${x.ga}` : `${x.ga}-${x.gf}`}</b>` : ''}</button>`;
  // resumen: sus 4 últimos partidos jugados y el siguiente; el calendario entero, en su propia pantalla
  const lastP = fx.filter(x => x.r).slice(-4); const list = S.ui.clasCal ? fx : [...lastP, next].filter(Boolean);
  const rows = list.map(rowOf).join('');
  if (S.ui.clasCal) return `<section class="pad"><div class="card teamhead"><div class="herorow">${crestHtml(name, 'big')}<div><b>${esc(title(name))}</b><span class="herometa">Calendario completo</span></div></div></div>
    <div class="card hlist">${rows || '<p class="muted small">Sin partidos.</p>'}</div></section>`;
  return `<section class="pad">
    <div class="card teamhead"><div class="herorow">${crestHtml(name, 'big')}<div><b>${esc(title(name))}</b><span class="herometa">${t.pos ? `${t.pos}º · ${t.pts} puntos` : ''}${cod === ourCod() ? ' · tu equipo' : ''}</span></div></div>
      <div class="tiles"><div class="tile"><small>PJ</small><b>${t.pj ?? 0}</b></div><div class="tile"><small>V-E-D</small><b>${t.g ?? 0}-${t.e ?? 0}-${t.p ?? 0}</b></div><div class="tile"><small>Goles</small><b>${t.gf ?? 0}-${t.gc ?? 0}</b></div></div>
      ${t.form && t.form.length ? `<div class="sumline"><span class="muted small">Últimos 5</span>${t.form.map(formPill).join('')}<span class="sp"></span>${esTop ? `<span class="muted small">Sistema <b>${esc(esTop[0])}</b></span>` : ''}</div>` : ''}</div>
    <div class="card hlist"><div class="eyebrow">Últimos partidos${next ? ' y próximo rival' : ''}</div>${rows || '<p class="muted small">Sin partidos.</p>'}
      <button class="btn ghost wide morebtn" data-act="teamCal">Ver calendario completo</button></div>
    <h3 class="h3 sect">Plantilla y estadísticas</h3>
    ${scoutView(cod, true, true)}</section>`;
}
// ===== EQUIPOS SIN EXCEL («solo federación») =====
// Resultado de nuestro equipo en una jornada, sacado de las actas: [a favor, en contra]
function ourResult(n) {
  if (!FFCV_SNAP) return null; const c = ourCod();
  const x = FFCV_SNAP.matches.find(r => r[0] === n && (r[2] === c || r[3] === c)); if (!x) return null;
  const sc = scoreOf(x[6]); if (!sc) return null; return x[2] === c ? sc : [sc[1], sc[0]];
}
// Estadísticas de nuestras jugadoras con lo que dicen las actas
function fedStatsView() {
  const tabs = `<div class="seg">${[['equipo', 'Mi equipo'], ['scout', 'Rivales']].map(([k, l]) => `<button class="${(S.ui.stab === 'scout' ? 'scout' : 'equipo') === k ? 'on' : ''}" data-act="stab" data-v="${k}">${l}</button>`).join('')}</div>`;
  if (!FFCV_SNAP) return `<section class="pad">${tabs}<div class="card"><p class="muted">Todavía no hay datos de la federación de este equipo. Llegan en unos minutos después de añadirlo.</p></div></section>`;
  if (S.ui.stab === 'scout') return `<section class="pad">${tabs}${scoutView()}</section>`;
  const cod = ourCod(); const team = FFCV_SNAP.teams.find(t => t.cod === cod) || { pl: [], es: [] };
  const t = standings('all').find(x => x.cod === cod) || {};
  const P = team.pl.map(p => ({ n: nameFmt(p[0]), d: p[1], pos: p[2], pj: p[3], ti: p[4], g: p[5], pen: p[6], og: p[7], y: p[8], r: p[9], c: p[10], dy: p[11] || 0 }));
  const sk = S.ui.fedSort || 'pj', dir = S.ui.fedDir || 1;
  const val = { n: p => p.n, d: p => +p.d || 0, pj: p => p.pj, ti: p => p.ti, g: p => p.g, y: p => p.y, r: p => p.r, c: p => p.c }[sk] || (p => p.pj);
  P.sort((a, b) => { const x = val(a), y = val(b); const c = typeof x === 'string' ? x.localeCompare(y, 'es') : x - y; return (c * (['n', 'd'].includes(sk) ? 1 : -1) * dir) || b.pj - a.pj || a.n.localeCompare(b.n, 'es'); });
  const th = (k, l, cls = '') => `<th class="${cls} ${sk === k ? 'on' : ''}" data-act="fedSort" data-k="${k}">${l}${sk === k ? `<i>${dir === 1 ? '▾' : '▴'}</i>` : ''}</th>`;
  const esC = team.es.reduce((o, e) => (o[e] = (o[e] || 0) + 1, o), {}); const esTop = Object.entries(esC).sort((a, b) => b[1] - a[1])[0];
  return `<section class="pad">${tabs}
    <div class="card"><div class="eyebrow">Temporada · ${ffcvAge()}</div>
      <div class="tiles"><div class="tile"><small>Posición</small><b>${t.pos ? t.pos + 'º' : '—'}</b></div><div class="tile"><small>Puntos</small><b>${t.pts ?? 0}</b></div><div class="tile"><small>V-E-D</small><b>${t.g ?? 0}-${t.e ?? 0}-${t.p ?? 0}</b></div><div class="tile"><small>Goles</small><b>${t.gf ?? 0}-${t.gc ?? 0}</b></div></div>
      ${t.form && t.form.length ? `<div class="sumline"><span class="muted small">Últimos 5</span>${t.form.map(formPill).join('')}<span class="sp"></span>${esTop ? `<span class="muted small">Sistema <b>${esc(esTop[0])}</b></span>` : ''}</div>` : ''}</div>
    <div class="card ctable"><div class="tscroll"><table class="clas fedp">
      <thead><tr>${th('n', 'Jugadora', 'stk')}${th('pj', 'Conv.')}${th('ti', 'Tit.')}${th('g', 'Goles')}${th('y', 'TA')}${th('r', 'TR')}${th('c', 'Cap.')}</tr></thead>
      <tbody>${P.map(p => `<tr><td class="stk"><div class="stkin"><span class="disc sm">${esc(p.d)}</span><span class="pn">${esc(p.n)}${p.pos ? `<small>${esc(p.pos)}</small>` : ''}</span></div></td>
        <td>${p.pj}</td><td>${p.ti}</td><td>${p.g ? `<b>${p.g}</b>${p.pen ? `<small class="muted"> (${p.pen} p.)</small>` : ''}` : '0'}</td><td>${p.y}</td><td>${p.r}</td><td>${p.c}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Sin actas todavía.</td></tr>'}</tbody></table></div></div>
    <p class="muted small center">Datos de las actas de la federación: convocatorias, titularidades, goles (p. = de penalti), tarjetas y capitanías. Los minutos, posiciones y asistencias solo se apuntan con un Excel conectado.</p></section>`;
}
function navbar() {
  const b = (t, ic, l) => `<button class="${S.ui.tab === t ? 'on' : ''}" data-act="tab" data-v="${t}" aria-label="${l}">${ic}<span>${l}</span></button>`;
  return `<nav class="bottom">${b('match', IC.match, 'Partido')}${b('clas', IC.table, 'Resultados')}${b('stats', IC.stats, 'Estadísticas')}${b('settings', IC.gear, 'Ajustes')}</nav>`;
}

const resClass = sum => { if (!sum || !sum.final) return 'pending'; const [a, b] = sum.final; return a > b ? 'w' : a === b ? 'd' : 'l'; };
function jornadaRail() {
  const curSh = sheetById(S.current); const cs = curSh ? sheetShort(curSh.title) : { n: '', name: '' };
  const cSum = curSh && S.stats.sums[curSh.id];
  const open = !!S.ui.railOpen;
  const chev = `<svg viewBox="0 0 24 24" class="ic chev ${open ? 'up' : ''}"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const head = `<button class="railhead ${resClass(cSum)}" data-act="railToggle" aria-expanded="${open}"><b>J${cs.n}</b><span class="rn">${esc(title(cs.name))}</span>${cSum && cSum.final ? `<em>${cSum.final.join('-')}</em>` : ''}<span class="sp"></span><span class="rl">${open ? 'Ocultar' : 'Jornadas'}</span>${chev}</button>`;
  if (!open) return `<div class="railwrap">${head}</div>`;
  const items = [...S.sheets.map(s => ({ n: sheetShort(s.title).n, s })), ...restDays().map(r => ({ n: r.n, rest: r }))].sort((a, b) => a.n - b.n);
  return `<div class="railwrap">${head}<div class="rail" id="rail">${items.map(({ s, rest }) => {
    if (rest) return `<div class="jchip rest"><b>J${rest.n}</b><span>Descanso</span><em>${esc(rest.fecha.slice(0, 5))}</em></div>`;
    const sh = sheetShort(s.title), sum = S.stats.sums[s.id], lm = S.matches[s.id];
    const res = sum && sum.final ? haScore(sum.final, !awayOf(s.title)) : '';
    return `<button class="jchip ${resClass(sum)} ${String(S.current) === String(s.id) ? 'on' : ''} ${lm && lm.dirty ? 'dirty' : ''}" data-act="openJ" data-id="${s.id}" id="j${s.id}"><b>J${sh.n}</b><span>${esc(title(sh.name))}</span>${res ? `<em>${res}</em>` : ''}</button>`;
  }).join('')}</div></div>`;
}
// ===== INICIO DE LA PESTAÑA PARTIDO: elegir jornada =====
function homeTop() {
  // los dos equipos son «Apolo 'A'»: arriba basta con la categoría (Juvenil, Amateur…)
  const t = catOf(ffcvCfg()) || (ffcvCfg() && ffcvCfg().name ? title(ffcvCfg().name).replace(/^[A-Z]\.[A-Z]\.\s*/i, '') : '');
  const many = teamsList().length > 1;
  return `<header class="top">${many ? '<button class="matchup tappick" data-act="teamPicker" aria-label="Cambiar de equipo">' : '<div class="matchup">'}<span class="us">Jornadas</span>${t ? `<span class="vs">${esc(t)}</span>` : ''}${many ? '</button>' : '</div>'}${mcpState === 'none' ? '<button class="sync dirty" data-act="signin">Entrar con Google</button>' : ''}${calBtn()}</header>`
    + (UI.err.auth ? `<div class="banner err">${esc(UI.err.auth)}</div>` : '') + (UI.err.ffcv ? `<div class="banner err">${esc(UI.err.ffcv)}</div>` : '');
}
// Jornadas del Excel + descansos, con los datos de la federación (fecha, hora, casa/fuera)
function homeItems() {
  if (fedOnly()) {
    return (FFCV_SNAP ? FFCV_SNAP.cal : []).map(x => { const rest = /descansa/i.test(x[3] + ' ' + x[4]); const home = isOurs(x[3]);
      return { n: x[0], d: dmy(x[1]), hora: x[2], rest, home, rival: home ? x[4] : x[3], final: rest ? null : ourResult(x[0]) }; }).sort((a, b) => a.n - b.n);
  }
  const items = S.sheets.map(sh => {
    const n = sheetShort(sh.title).n, f = calOf(sh.title), sum = S.stats.sums[sh.id], lm = S.matches[sh.id];
    const rival = f ? (isOurs(f[3]) ? f[4] : f[3]) : sheetShort(sh.title).name;
    return { n, sh, d: f ? dmy(f[1]) : null, hora: f ? f[2] : '', home: f ? isOurs(f[3]) : null, rival, final: sum && sum.final, dirty: !!(lm && lm.dirty), live: !!(lm && ['h1', 'ht', 'h2'].includes(lm.clock.phase)) };
  });
  for (const r of restDays()) items.push({ n: r.n, rest: true, d: dmy(r.fecha) });
  return items.sort((a, b) => a.n - b.n);
}
function homeView() {
  if (!fedOnly() && (!sid() || !S.sheets.length || S.settings.build)) return matchView(null);
  if (fedOnly() && !FFCV_SNAP) return `<section class="pad"><div class="card"><h3 class="h3">Preparando los datos</h3><p class="muted">Los datos de la federación de este equipo llegan en unos minutos. Vuelve a abrir la app en un rato.</p></div></section>`;
  const it = homeItems(); const dayName = d => ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][d.getDay()];
  const live = it.find(x => x.live); const next = live || it.find(x => !x.rest && !x.final);
  const go = x => x.sh ? `data-act="openJ" data-go="1" data-id="${x.sh.id}"` : `data-act="calDay" data-n="${x.n}"`;
  const rc = x => !x.final ? '' : x.final[0] > x.final[1] ? 'w' : x.final[0] === x.final[1] ? 'd' : 'l';
  const ha = x => x.home == null ? '' : `<i class="ha ${x.home ? 'h' : 'a'}">${x.home ? IC.home : IC.plane}</i>`;
  const when = x => x.d ? `${dayName(x.d)} ${x.d.getDate()} ${MESES[x.d.getMonth()].slice(0, 3)}` : '';
  const hero = next ? `<button class="card hero" ${go(next)}>
      <div class="eyebrow">${next.live ? '<span class="livedot"></span>Partido en directo' : 'Próxima jornada'} · J${next.n}</div>
      <div class="herorow">${crestHtml(next.rival, 'big')}<div><b>${esc(title(next.rival))}</b>
        <span class="herometa">${ha(next)}${next.home == null ? '' : next.home ? 'En casa' : 'Fuera'}${next.d ? ` · <span class="cap1">${when(next)}</span>` : ''}${next.hora ? ` · ${esc(next.hora)}` : ''}</span>
        ${next.hora && !next.live ? `<span class="herometa">Citación ${esc(citOf(next.hora))}</span>` : ''}</div></div>
      <span class="btn primary wide">${next.live ? 'Volver al directo' : next.sh ? 'Abrir jornada' : 'Ver detalles'}</span></button>` : '';
  let lastM = '';
  // separadores por mes solo si las fechas van en orden (un partido aplazado los desordena)
  const ds = it.filter(x => x.d).map(x => +x.d); const inOrder = ds.every((v, i) => !i || v >= ds[i - 1]);
  const rows = it.map(x => {
    const mk = x.d && inOrder ? MESES[x.d.getMonth()] : ''; const sep = mk && mk !== lastM ? `<div class="hmonth">${mk}</div>` : ''; if (mk) lastM = mk;
    if (x.rest) return sep + `<div class="hrow rest"><span class="cj">J${x.n}</span><span class="crest none"><b>—</b></span><span class="hname">Descanso<small class="cap1">${x.d ? when(x) : ''}</small></span></div>`;
    return sep + `<button class="hrow ${rc(x)} ${next && x.n === next.n ? 'next' : ''}" ${go(x)}><span class="cj">J${x.n}</span>${crestHtml(x.rival)}<span class="hname">${esc(title(x.rival))}<small>${ha(x)}<span class="cap1">${when(x)}</span>${x.hora && !x.final ? ` · ${esc(x.hora)}` : ''}</small></span>${x.dirty ? '<span class="hdirty" title="Cambios sin guardar"></span>' : ''}${x.final ? `<b class="cres">${haScore(x.final, x.home)}</b>` : x.live ? '<span class="hlive">En juego</span>' : ''}</button>`;
  }).join('');
  return `<section class="pad">${hero}<div class="card hlist"><div class="eyebrow">Todas las jornadas</div>${rows}</div></section>`;
}
// Al abrir la app: primera jornada sin resultado, salvo que haya un partido a medias en el móvil
function pickStartJornada() {
  const m = cur();
  if (m && (m.dirty || ['h1', 'ht', 'h2'].includes(m.clock.phase))) return false;
  const f = S.sheets.find(s => { const x = S.stats.sums[s.id]; return !x || !x.final; });
  if (f && String(f.id) !== String(S.current)) { S.current = f.id; return true; }
  return false;
}
function matchView(m) {
  if (!sid() || (!S.sheets.length && !S.settings.build)) return `<section class="pad"><div class="card"><h3 class="h3">Sin equipo conectado</h3><p>${ready() ? 'Conecta el Google Sheet de tu equipo en Ajustes, o añade uno buscándolo en la federación.' : 'Entra con tu cuenta de Google y conecta el Excel de tu equipo en Ajustes.'}</p><button class="btn primary" data-act="tab" data-v="settings" data-st="team">Ir a Ajustes</button></div></section>`;
  if (S.settings.build) return `<section class="pad"><div class="card"><h3 class="h3">Preparando el Excel de ${esc((ffcvCfg() || {}).name || 'este equipo')}</h3><p>${UI.building ? ballSpin() + ' ' : ''}${esc(UI.buildMsg || 'Un momento…')}</p>${UI.building ? '' : '<button class="btn" data-act="buildCheck">Comprobar ahora</button>'}</div></section>`;
  if (!m) return `<section class="pad"><p class="muted">Elige una jornada.</p></section>`;
  if (m.finalized) {
    const loading0 = UI.loading[m.sheetId] ? `<div class="banner">${ballSpin()} Leyendo ${esc(m.title)} del Excel…</div>` : '';
    return loading0 + `<section class="pad">${summaryView(m)}</section>`;
  }
  const step = S.ui.step;
  const si = STEPS.findIndex(([k]) => k === step);
  const chevS = `<svg viewBox="0 0 24 24" class="ic chev ${S.ui.stepsOpen ? 'up' : ''}"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const arrow = (dir, d) => `<button class="stepnav" data-act="stepGo" data-v="${dir}" ${(dir < 0 ? si === 0 : si === STEPS.length - 1) ? 'disabled' : ''} aria-label="${dir < 0 ? 'Paso anterior' : 'Paso siguiente'}"><svg viewBox="0 0 24 24" class="ic"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;
  const tabs = `<div class="stepwrap"><div class="stepbar">${arrow(-1, 'M15 5l-7 7 7 7')}<button class="stephead" data-act="stepsToggle" aria-expanded="${!!S.ui.stepsOpen}"><i>${si + 1}</i><b>${STEPS[si][1]}</b><span class="sp"></span><span class="rl">${S.ui.stepsOpen ? 'Ocultar' : 'Pasos'}</span>${chevS}</button>${arrow(1, 'M9 5l7 7-7 7')}</div>
    ${S.ui.stepsOpen ? `<div class="steps">${STEPS.map(([k, l], i) => `<button class="${step === k ? 'on' : ''}" data-act="step" data-v="${k}"><i>${i + 1}</i>${l}</button>`).join('')}</div>` : ''}</div>`;
  const loading = UI.loading[m.sheetId] ? `<div class="banner">${ballSpin()} Leyendo ${esc(m.title)} del Excel…</div>` : '';
  const err = UI.err.match ? `<div class="banner err">${esc(UI.err.match)} <button class="link" data-act="reloadJ">Reintentar</button></div>` : '';
  const views = { previa: previaView, convocatoria: convView, once: onceView, rival: rivalView, directo: liveView, cierre: cierreView };
  return tabs + loading + err + `<section class="pad">${views[step](m)}</section>`;
}
const field = (label, inner, cls = '') => `<label class="fld ${cls}"><span>${label}</span>${inner}</label>`;
const inp = (path, v, attrs = '') => `<input data-bind="${path}" value="${esc(v)}" ${attrs}>`;
const nextBtn = (to, label) => `<button class="btn primary wide" data-act="step" data-v="${to}">${label}</button>`;

// Calendario del Apolo: el de la federación (pestaña FFCV, se actualiza solo) o, si no hay, el guardado en la app. Sin jornadas de descanso.
const ffcvCal = () => { const c = FFCV_SNAP && FFCV_SNAP.cal ? FFCV_SNAP.cal.filter(x => !/descansa/i.test(x[3] + ' ' + x[4])).sort((a, b) => a[0] - b[0]) : []; return c; };
// Cada hoja «N - RIVAL» es la jornada N de la federación (con los descansos, la numeración salta)
const calOf = t => { const n = sheetShort(t).n; return ffcvCal().find(x => x[0] === n); };
// Jornadas en las que descansamos: [jornada, fecha]
const restDays = () => FFCV_SNAP && FFCV_SNAP.cal ? FFCV_SNAP.cal.filter(x => /descansa/i.test(x[3] + ' ' + x[4])).map(x => ({ n: x[0], fecha: x[1] })).sort((a, b) => a.n - b.n) : [];
const ffcvFor = m => { const f = calOf(m.title); return f ? { j: f[0], fecha: f[1], hora: f[2], local: f[3], visit: f[4], campo: f[5], acta: f[6] } : null; };
const awayOf = t => { const f = calOf(t); return !!f && !isOurs(f[3]); };
// convierte un marcador del Excel (local - visitante) a "nosotras - rival"
// Marcador en orden local-visitante a partir de [nuestros, suyos] (home: jugamos en casa; null = no se sabe)
const haScore = (f, home, sep = '-') => f ? (home === false ? `${f[1]}${sep}${f[0]}` : `${f[0]}${sep}${f[1]}`) : '';
const ourView = (s, away) => { const m = str(s).match(/(\d+)\s*-\s*(\d+)/); if (!m) return str(s); return away ? `${m[2]} - ${m[1]}` : `${m[1]} - ${m[2]}`; };
const ffcvAppUrl = f => `https://resultadosffcv.isquad.es/partido.php?id_competition=${(ffcvCfg() || {}).c}&id_partido=${f.acta}&id_torneo=${(ffcvCfg() || {}).g}`;
const ffcvWebUrl = f => { const c = ffcvCfg() || {}; return `https://ffcv.es/competiciones/?view=partidos&cod_temporada=${c.t || ''}&cod_competicion=${c.c}&cod_grupo=${c.g}&cod_jornada=${f.j}#partidos`; };
const lugarFmt = s => up(str(s).replace(/Mpal\./gi, 'Municipal').replace(/\s*F-11\b/gi, '').replace(/`/g, "'").replace(/\s+/g, ' '));
function ffcvBlock(m) {
  const f = ffcvFor(m); if (!f) return '';
  const snapAt = FFCV_SNAP && FFCV_SNAP.at ? new Date(FFCV_SNAP.at).toLocaleDateString('es-ES') : 'del calendario';
  const home = isOurs(f.local);
  return `<div class="ffcv"><div class="ffcvinfo"><span class="eyebrow">Federación · jornada ${f.j}</span>
      <span>${home ? 'En casa' : 'Fuera'} · ${esc(title(home ? f.visit : f.local))} · ${esc(f.fecha)} ${esc(f.hora)}</span>
      <small class="muted">Horario según la federación (${esc(snapAt)}): puede haber cambiado. La fecha y la hora se rellenan solas el día del partido.</small></div>
    <div class="acts"><a class="btn" href="${ffcvWebUrl(f)}" target="_blank" rel="noopener">Ver el partido en la FFCV</a><a class="btn ghost" href="https://maps.apple.com/?q=${enc(f.campo.trim())}" target="_blank" rel="noopener">Cómo llegar</a></div>
    <small class="muted">Se abre la jornada ${f.j} en ffcv.es: toca «Ver detalles» en vuestro partido. La federación no permite enlazar directamente a la ficha del partido ni a su app.</small>
    <button class="link small" data-act="ffcvFill">Poner fecha, hora y campo de la federación</button></div>`;
}
function previaView(m) {
  const scout = scoutCard(m);
  return `<div class="card">
    <h2 class="h">${esc(m.title.replace(/^(\d+)\s*-\s*/, 'Jornada $1 · '))}</h2>
    ${field('Rival', inp('info.rival', m.info.rival))}
    ${field('Lugar', inp('info.lugar', m.info.lugar, 'placeholder="Campo"'))}
    ${field('Fecha', inp('info.fecha', m.info.fecha, 'type="date"'))}
    <div class="row2">
      ${field('Hora partido', inp('info.hora', m.info.hora, 'type="time"'))}
      ${field('Citación (1 h 15 antes)', `<output id="citOut" class="ro">${esc(citOf(m.info.hora) || '—')}</output>`)}
    </div>
    ${ffcvBlock(m)}
  </div>
  <div class="card">${field('Planteamiento del partido', `<textarea data-bind="texts.plan" rows="5" placeholder="Idea defensiva, ofensiva, ABP…">${esc(m.texts.plan)}</textarea>`)}</div>
  ${scout}
  ${nextBtn('convocatoria', 'Hacer la convocatoria')}`;
}
function scoutCard(m) {
  const key = rivalKey(sheetShort(m.title).name);
  const other = Object.values(S.stats.sums).filter(s => s && s.rkey === key && String(s.id) !== String(m.sheetId) && s.played);
  if (!other.length) return '';
  return other.map(s => `<div class="card scout"><div class="eyebrow">Ya jugamos contra ellas · J${s.n}</div>
    <div class="scoutres"><b>${s.final ? haScore(s.final, !awayOf(s.title), ' – ') : '—'}</b><span>${esc(s.rivalForm || 'Sistema sin apuntar')}</span></div>
    ${s.rivalPlayers.length ? `<ul class="scoutlist">${s.rivalPlayers.map(p => `<li><span class="disc sm">${esc(p.dorsal)}</span><b>${esc(title(p.name))}</b> <small>${esc(p.pos)}</small> <em>${esc(p.note)}</em></li>`).join('')}</ul>` : ''}
    ${s.obs ? `<p class="muted small">${esc(s.obs.slice(0, 220))}${s.obs.length > 220 ? '…' : ''}</p>` : ''}</div>`).join('');
}

// ---- Protección de partidos terminados ----
const isFinished = m => !!m && m.clock.phase === 'end';
const isLocked = m => false; // sustituido por la vista de jornada finalizada
function lockBar(m) {
  return '';
  if (!isFinished(m)) return '';
  return isLocked(m)
    ? `<div class="lockbar"><svg viewBox="0 0 24 24" class="ic"><rect x="5" y="11" width="14" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="1.8"/></svg><span>Partido terminado: estadísticas protegidas. Los textos se pueden editar.</span><button class="link" data-act="unlock">Desbloquear</button></div>`
    : `<div class="lockbar open"><span>Edición desbloqueada: los cambios afectan a las estadísticas.</span><button class="link" data-act="relock">Bloquear</button></div>`;
}
function convView(m) {
  const n = Object.keys(m.called).filter(k => m.called[k] && m.roster.some(p => p.id === k)).length;
  const pool = S.extrasPool.filter(x => !m.roster.some(p => up(p.name) === up(x.name)));
  return `${lockBar(m)}<div class="sumline"><b class="big">${n}</b> convocadas <span class="muted">de ${m.roster.length}</span>
      <span class="sp"></span><button class="btn ghost sm" data-act="callAll">Todas</button><button class="btn ghost sm" data-act="callNone">Ninguna</button></div>
    <div class="list">${m.roster.map(p => `<button class="prow ${m.called[p.id] ? 'on' : ''}" data-act="toggleCall" data-id="${esc(p.id)}">
        <span class="disc">${esc(p.dorsal)}</span><span class="pn">${esc(title(p.name))}${p.extra ? '<i class="tag">Extra</i>' : ''}</span>
        ${p.extra ? `<span class="x" data-act="rmExtra" data-id="${esc(p.id)}" aria-label="Quitar">×</span>` : ''}<span class="chk"></span></button>`).join('')}</div>
    <div class="card">
      <h3 class="h3">Jugadora de otro equipo</h3>
      <p class="muted small">Si sube alguna de un equipo inferior. Al guardar se crea su fila debajo de la última jugadora, con el mismo formato.</p>
      <div class="row2b">${field('Nombre', '<input id="xName" placeholder="Nombre" autocapitalize="characters">')}${field('Dorsal', '<input id="xDorsal" inputmode="numeric" placeholder="Nº">', 'narrow')}</div>
      <button class="btn wide" data-act="addExtra">Añadir a la convocatoria</button>
      ${pool.length ? `<div class="chips">${pool.map((x, i) => `<button class="chip" data-act="addPool" data-i="${S.extrasPool.indexOf(x)}">+ ${esc(title(x.name))} · ${esc(x.dorsal)}</button>`).join('')}</div>` : ''}
    </div>
    ${captainLine(m)}
    ${nextBtn('once', 'Elegir el once')}`;
}

function pitchSVG() {
  return `<svg class="lines" viewBox="0 0 68 90" preserveAspectRatio="none" aria-hidden="true"><g fill="none" stroke="var(--chalk)" stroke-width=".45">
    <rect x="1.5" y="1.5" width="65" height="87"/><line x1="1.5" y1="45" x2="66.5" y2="45"/><circle cx="34" cy="45" r="8.2"/><circle cx="34" cy="45" r=".6" fill="var(--chalk)"/>
    <rect x="14" y="1.5" width="40" height="14.5"/><rect x="24.8" y="1.5" width="18.4" height="5"/><path d="M27 16a8 8 0 0 0 14 0"/>
    <rect x="14" y="74" width="40" height="14.5"/><rect x="24.8" y="83.5" width="18.4" height="5"/><path d="M27 74a8 8 0 0 1 14 0"/></g></svg>`;
}
// Colocación retocada a mano en el campo: solo el dibujo, se queda en el móvil (no va al Excel)
const lookKey = m => `${m.sheetId}|${m.formation}`;
const lookOf = m => (S.look || {})[lookKey(m)] || {};
function pitch(m, mode, comp) {
  const F = { ...(FORMATIONS[m.formation] || FORMATIONS[DEFAULT_FORMATION]) }; const adj = lookOf(m);
  for (const k in adj) if (F[k]) F[k] = adj[k];
  const byId = rmap(m);
  const fieldMap = mode === 'live' ? comp.field : m.lineup;
  let html = '';
  for (const [slot, [x, y]] of Object.entries(F)) {
    const id = fieldMap[slot]; const p = id && byId[id] && m.called[id] ? byId[id] : null;
    const pos = `style="left:${x}%;top:${100 - y}%"`;
    if (!p) { html += `<button class="tok empty" ${pos} data-act="${mode === 'live' ? 'liveSlot' : 'slot'}" data-slot="${slot}"><span class="disc">${slot}</span><span class="nm">${mode === 'live' ? 'Libre' : 'Elegir'}</span></button>`; continue; }
    const c = comp && comp.P[id];
    const badges = (m.captain === id ? '<i class="cap">C</i>' : '') + (c && c.y ? `<i class="yc">${c.y > 1 ? 2 : ''}</i>` : '') + (c && c.g ? `<i class="gl">${c.g > 1 ? c.g : ''}${IC.ball}</i>` : '');
    html += `<button class="tok ${mode === 'live' && UI.pickMove === id ? 'sel' : ''}" ${pos} data-act="${mode === 'live' ? 'livePlayer' : 'slot'}" data-slot="${slot}" data-id="${esc(id)}">
      <span class="disc">${esc(p.dorsal)}${badges}</span><span class="nm">${esc(short(p.name))}</span>${mode === 'live' && c ? `<span class="mins">${c.min}'</span>` : `<span class="mins">${slot}</span>`}</button>`;
  }
  return `<div class="pitch">${pitchSVG()}${html}</div>`;
}
// Cuántas jugadoras en el campo: 11 o menos (si no llegan las convocadas). Los sistemas se filtran por ese número.
function sizeSeg(m) {
  const n = fSize(m.formation); const called = m.roster.filter(p => m.called[p.id]).length;
  return `<div class="sizeseg"><span class="muted small">En el campo</span><div class="seg">${[11, 10, 9, 8, 7].map(k => `<button class="${n === k ? 'on' : ''}" data-act="fieldSize" data-v="${k}">${k}</button>`).join('')}</div></div>
    ${called && called < n ? `<p class="muted small">Solo hay ${called} convocadas: elige ${called < 7 ? 7 : called} arriba para usar un sistema de ${called < 7 ? 7 : called}.</p>` : ''}`;
}
function formationChips(m) {
  const n = fSize(m.formation);
  return `<div class="chips scroll">${Object.keys(FORMATIONS).filter(f => fSize(f) === n && (!DYN.has(f) || f === m.formation)).map(f => `<button class="chip ${m.formation === f ? 'on' : ''}" data-act="formation" data-v="${f}">${f}</button>`).join('')}</div>`;
}
function onceView(m) {
  const byId = rmap(m);
  const placed = new Set(Object.values(m.lineup));
  const calledList = m.roster.filter(p => m.called[p.id]);
  const bench = calledList.filter(p => !placed.has(p.id));
  const nPlaced = Object.values(m.lineup).filter(id => m.called[id]).length;
  return `${lockBar(m)}${sizeSeg(m)}${formationChips(m)}
    ${field('Sistema tal y como lo apuntas en el Excel', inp('formationText', m.formationText, `placeholder="${esc(m.formation)}"`))}
    <div class="sumline"><b class="big">${nPlaced}</b>/${fSize(m.formation)} titulares <span class="sp"></span>${nPlaced < Object.keys(FORMATIONS[m.formation] || {}).length && !isLocked(m) ? '<button class="btn sm" data-act="suggestOnce">Sugerir once</button>' : ''}${nPlaced ? '<button class="btn ghost sm" data-act="clearOnce">Vaciar</button>' : ''}</div>
    ${captainLine(m)}
    <div class="oncepitch">${pitch(m, 'once')}</div>
    ${Object.keys(lookOf(m)).length ? '<p class="muted small center"><button class="link small" data-act="lookReset">Volver a la colocación del sistema</button></p>' : ''}
    <h3 class="h3">Suplentes <span class="muted">${bench.length}</span></h3>
    <div class="benchrow">${bench.map(p => `<span class="bchip"><span class="disc sm">${esc(p.dorsal)}</span>${esc(short(p.name))}</span>`).join('') || '<span class="muted small">Nadie en el banquillo</span>'}</div>
    
    ${nextBtn('rival', 'Apuntar el rival')}`;
}

// Sistemas del rival: varios separados por " - " (como en el Excel: "1.4.4.2 - 1.4.2.4.")
const normF = s => str(s).replace(/[^\d]/g, '');
const rivalForms = m => str(m.rival.formation).split(/\s+-\s+/).map(s => s.trim()).filter(Boolean);
function rivalView(m, live = false) {
  const forms = ['1.4.4.2', '1.4.3.3', '1.4.2.3.1', '1.3.5.2', '1.5.3.2', '1.4.1.4.1'];
  const ro = isLocked(m) ? 'readonly' : '';
  const fr = live ? null : ffcvRivalTeam(m);
  const fed = fr ? `<details class="fedinfo" ${UI.fedClosed ? '' : 'open'}><summary data-act="fedToggle">Lo que dice la federación de ${esc(title(fr.clas[2]))}</summary>${scoutView(fr.clas[1], true)}</details>` : '';
  return `${live ? '' : lockBar(m)}${fed}
    ${live ? '' : '<h3 class="h3">Tus notas del rival</h3><p class="muted small">El sistema viene de la federación. Las destacadas marcadas «Federación» son solo una sugerencia: no se guardan en el Excel hasta que las modificas (nota, posición, goles, tarjetas…). En el Directo, «Apuntar rival» te deja seguir apuntando.</p>'}
    <div class="card">${field('Nombre del rival', inp('rival.name', m.rival.name || m.info.rival))}
    ${field('Sistema del rival', inp('rival.formation', m.rival.formation, 'placeholder="p. ej. 1.4.4.2 - 1.4.2.4."'))}
    <div class="chips">${forms.map(f => `<button class="chip ${rivalForms(m).some(x => normF(x) === normF(f)) ? 'on' : ''}" data-act="rivalForm" data-v="${f}">${f}</button>`).join('')}</div></div>
    <h3 class="h3">Jugadoras destacadas <span class="muted">${m.rival.players.filter(p => !p.fed).length}/11</span></h3>
    ${m.rival.players.map((p, i) => UI.rpEdit !== i ? `<div class="card rprow ${p.fed ? 'isfed' : ''}">
      <span class="disc sm">${esc(p.dorsal || '?')}</span>
      <div class="rpi"><b>${esc(title(p.name) || 'Sin nombre')}</b>${p.pos ? ` <small>${esc(p.pos)}</small>` : ''}${p.fed ? ' <i class="fedtag">Federación</i>' : ''}${p.tag ? `<span class="rtag">${esc(title(p.tag))}</span>` : ''}${p.info ? `<small class="rinfo">Temporada: ${esc(p.info)}</small>` : ''}${p.note ? `<em>${esc(p.note)}</em>` : ''}</div>
      ${p.goals ? `<span class="tc">${IC.ball}${p.goals}</span>` : ''}${p.y ? `<span class="tc">${IC.card('Y')}${p.y}</span>` : ''}${p.r ? `<span class="tc">${IC.card('R')}${p.r}</span>` : ''}
      <button class="btn ghost sm" data-act="rpEdit" data-i="${i}">Modificar</button></div>` : `<div class="card rp">
      <div class="row2b">${field('Nombre', inp(`rival.players.${i}.name`, p.name, 'autocapitalize="characters"'))}${field('Dorsal', inp(`rival.players.${i}.dorsal`, p.dorsal, 'inputmode="numeric"'), 'narrow')}</div>
      <div class="chips tight">${RIVAL_POS.map(x => `<button class="chip sm ${p.pos === x ? 'on' : ''}" data-act="rpPos" data-i="${i}" data-v="${x}">${x}</button>`).join('')}</div>
      <div class="row3">${field('Goles', inp(`rival.players.${i}.goals`, p.goals || '', 'type="number" min="0" inputmode="numeric" ' + ro))}${field('Amarillas', inp(`rival.players.${i}.y`, p.y || '', 'type="number" min="0" inputmode="numeric" ' + ro))}${field('Rojas', inp(`rival.players.${i}.r`, p.r || '', 'type="number" min="0" inputmode="numeric" ' + ro))}</div>
      <div class="chips tight"><button class="chip sm ${p.tag ? 'on' : ''}" data-act="rpTag" data-i="${i}">Goleadora</button></div>
      ${p.info ? `<p class="muted small">Temporada (federación): ${esc(p.info)}. Esto no va al Excel.</p>` : ''}
      ${field('Tu nota', inp(`rival.players.${i}.note`, p.note, 'placeholder="Rápida, técnica, juego aéreo…"'))}
      <p class="muted small">En el Excel: «${esc(joinNote(p) || '—')}»</p>
      <div class="acts"><button class="btn primary" data-act="rpDone">Hecho</button><button class="btn danger" data-act="rpDel" data-i="${i}">Quitar</button></div></div>`).join('')}
    ${m.rival.players.filter(p => !p.fed).length < 11 ? `<button class="btn wide" data-act="rpAdd">+ Añadir jugadora rival</button>` : ''}
    ${live ? '' : nextBtn('directo', 'Ir al directo')}`;
}

function clockText(m) {
  const c = m.clock, Hh = H();
  const mmss = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
  if (c.phase === 'h1') return mmss(Date.now() - c.h1Start);
  if (c.phase === 'h2') return mmss(Date.now() - c.h2Start + Hh * 60000);
  if (c.phase === 'ht') return 'Descanso';
  if (c.phase === 'end') return 'Final';
  return '00:00';
}
const PHASE_BTN = { pre: 'Empezar 1ª parte', h1: 'Descanso', ht: 'Empezar 2ª parte', h2: 'Final del partido', end: null };
const PHASE_LBL = { pre: 'Sin empezar', h1: '1ª parte', ht: 'Descanso', h2: '2ª parte', end: 'Terminado' };
function liveView(m) {
  const comp = compute(m, H());
  const byId = rmap(m);
  const onIds = new Set(Object.values(comp.field));
  const bench = m.roster.filter(p => m.called[p.id] && !onIds.has(p.id));
  const sc = scoreStrings(m, comp, awayOf(m.title));
  const gf = comp.gf[0] + comp.gf[1], gc = comp.gc[0] + comp.gc[1];
  const imported = !hasGoalEvents(m) && m.imp && m.imp.score.final;
  const nTit = Object.values(m.lineup).filter(id => m.called[id]).length;
  return `${lockBar(m)}<div class="board">
      ${(() => { const away = awayOf(m.title); const usN = esc(title(m.team).replace(/^C\.d\. /i, '')), rvN = esc(title(m.info.rival).replace(/^[A-Z]\.[A-Z]\.\s*/i, ''));
        const [a, b] = imported ? str(ourView(m.imp.score.final, away)).split(/\s*-\s*/) : [gf, gc];
        return away ? `<div class="score"><span class="t">${rvN}</span><b>${esc(b)}<i>–</i>${esc(a)}</b><span class="t us">${usN}</span></div>` : `<div class="score"><span class="t us">${usN}</span><b>${esc(a)}<i>–</i>${esc(b)}</b><span class="t">${rvN}</span></div>`; })()}
      <div class="clockrow"><span class="phase">${PHASE_LBL[m.clock.phase]}</span><span class="clock" data-clock>${clockText(m)}</span>
        ${m.clock.phase === 'h1' || m.clock.phase === 'h2' ? '<button class="link" data-act="adjust">Ajustar</button>' : ''}</div>
      <div class="phasebtns">${PHASE_BTN[m.clock.phase] ? `<button class="btn primary" data-act="phase">${PHASE_BTN[m.clock.phase]}</button>` : ''}
        ${m.clock.phase !== 'pre' ? '<button class="btn ghost sm" data-act="phaseBack">Deshacer</button>' : ''}</div>
      ${m.clock.phase !== 'pre' ? '<button class="link resetlink" data-act="askResetLive">Reiniciar el directo desde cero</button>' : ''}
    </div>
    <div class="seg">${[['us', 'Nuestro equipo'], ['rival', 'Apuntar rival']].map(([k, l]) => `<button class="${(S.ui.liveSide || 'us') === k ? 'on' : ''}" data-act="liveSide" data-v="${k}">${l}</button>`).join('')}</div>
    ${S.ui.liveSide === 'rival' ? rivalLive(m) : `
    ${nTit < fSize(m.formation) ? `<div class="banner">Faltan titulares (${nTit}/${fSize(m.formation)}). Puedes completarlo en <button class="link" data-act="step" data-v="once">Once</button>.</div>` : ''}
    ${imported ? `<div class="banner">Este partido ya estaba en el Excel. Si apuntas un gol nuevo, el marcador se recalcula solo con los goles apuntados aquí.</div>` : ''}
    <div class="quick two"><button class="btn rgoal" data-act="rgoalStart">${IC.ball} Gol rival</button><button class="btn" data-act="rcardStart">${IC.card('Y')} Tarjeta rival</button></div>
    ${UI.pickMove ? `<div class="pickbar"><span>Cambio de posición de <b>${esc(title(rmap(m)[UI.pickMove]?.name || ''))}</b>: toca su nueva posición (otra jugadora o un hueco libre)</span><button class="link" data-act="pickCancel">Cancelar</button></div>` : ''}
    ${UI.pickIn ? `<div class="pickbar"><span>Entra <b>${esc(title(rmap(m)[UI.pickIn]?.name || ''))}</b>: toca a la jugadora que sale${Object.keys(comp.field).length < fSize(m.formation) ? ' o un hueco libre' : ''}</span><button class="link" data-act="pickCancel">Cancelar</button></div>` : ''}
    <div class="livepitch ${UI.pickIn || UI.pickMove ? 'picking' : ''}">${pitch(m, 'live', comp)}</div>
    <div class="formline"><span class="muted small">${Object.keys(comp.field).length < fSize(m.formation) && m.clock.phase !== 'pre' ? `<b class="short">${Object.keys(comp.field).length} en el campo</b> · ` : ''}Sistema ${esc(m.formation)}</span><button class="link" data-act="formSheet">Cambiar</button></div>
    <h3 class="h3">Banquillo <span class="muted small">toca una y luego a quién sustituye · mantén pulsada para tarjetas</span></h3>
    <div class="benchrow">${bench.map(p => { const c = comp.P[p.id]; const dis = c.expelled;
      return `<button class="bchip ${dis ? 'dim' : ''} ${UI.pickIn === p.id ? 'sel' : ''}" data-act="${dis ? 'noop' : 'benchIn'}" data-id="${esc(p.id)}"><span class="disc sm">${esc(p.dorsal)}</span><span class="bn">${esc(short(p.name))}<small>${c.min ? `${c.min}' jugados` : 'sin jugar'}${c.leftAt != null && !c.expelled ? ` · fuera desde el ${c.leftAt}'` : ''}</small></span>${c.expelled ? IC.card('R') : ''}</button>`; }).join('') || '<span class="muted small">Sin suplentes</span>'}</div>
    <h3 class="h3">Lo que ha pasado</h3>
    ${eventLog(m, byId)}`}`;
}
function rivalLive(m) {
  // Vista rápida para apuntar al rival durante el partido; el marcador y el reloj siguen arriba
  return `<div class="quick"><button class="btn rgoal" data-act="rgoalStart">${IC.ball} Gol rival</button><button class="btn" data-act="rcardStart">${IC.card('Y')} Tarjeta rival</button><button class="btn" data-act="rpAdd">+ Jugadora</button></div>
    ${rivalView(m, true)}`;
}
function eventText(e, byId) {
  const n = id => (id && byId[id] ? esc(title(byId[id].name)) : '¿?');
  if (e.t === 'goal') return `<b>Gol</b> de ${e.scorer ? n(e.scorer) : 'propia puerta rival'}${e.assist ? ` · asist. ${n(e.assist)}` : ''}`;
  if (e.t === 'rgoal') return `<b>Gol rival</b> ${e.og ? `(en propia de ${n(e.og)})` : e.dorsal ? `del ${esc(e.dorsal)}` : ''}`;
  if (e.t === 'card') return `${e.color === 'Y' ? 'Amarilla' : 'Roja'} a ${n(e.pid)}`;
  if (e.t === 'rcard') return `${e.color === 'Y' ? 'Amarilla' : 'Roja'} al ${esc(e.dorsal)} rival`;
  if (e.t === 'sub') return `Entra ${n(e.in)} · sale ${n(e.out)}`;
  if (e.t === 'out') return `Sale ${n(e.pid)} sin cambio`;
  if (e.t === 'in') return `Entra ${n(e.pid)} (hueco ${esc(e.slot)})`;
  if (e.t === 'move') return `${n(e.pid)} pasa a la posición ${esc(e.slot)}`;
  return '';
}
function eventIcon(e) { return e.t === 'goal' || e.t === 'rgoal' ? IC.ball : e.t === 'card' || e.t === 'rcard' ? IC.card(e.color) : (e.t === 'sub' || e.t === 'out' || e.t === 'in') ? IC.sub : IC.move; }
function eventLog(m, byId) {
  const evs = sortedEvents(m).reverse();
  if (!evs.length) return '<p class="muted small">Aún no hay nada apuntado.</p>';
  return `<ol class="log">${evs.map(e => `<li class="ev-${e.t}"><button data-act="evEdit" data-id="${e.id}"><span class="lm">${fmtMin(e.min, e.half, H())}'</span>${eventIcon(e)}<span class="lt">${eventText(e, byId)}${e.desc ? `<small>${esc(e.desc)}</small>` : ''}</span></button></li>`).join('')}</ol>`;
}

function summaryView(m) {
  const comp = compute(m, H()); const aw = awayOf(m.title); const sc = scoreStrings(m, comp, aw); const byId = rmap(m);
  const edit = !!(UI.editStats || {})[m.sheetId];
  const rows = m.roster.filter(p => m.called[p.id]);
  const gr = goalRows(m, H());
  const st = Object.fromEntries(rows.map(p => [p.id, finalStats(m, comp, p.id)]));
  const v = x => (x === '' || x == null ? '' : esc(x));
  const cell = (p, f, w = 'n') => edit
    ? `<td><input class="cin ${f in (m.ov[p.id] || {}) ? 'ovr' : ''} ${w}" data-ov="${esc(p.id)}|${f}" value="${esc(st[p.id][f])}" ${f === 'pos' ? '' : 'inputmode="numeric"'} aria-label="${f}"></td>`
    : `<td>${v(st[p.id][f])}</td>`;
  const fin = sc.final ? ourView(sc.final, aw).split('-').map(s => +s) : null;
  const res = fin ? (fin[0] > fin[1] ? 'w' : fin[0] === fin[1] ? 'd' : 'l') : 'pending';
  const played = rows.filter(p => st[p.id].tit || st[p.id].min || st[p.id].pos);
  return `<div class="card result fin-${res}">
      <div class="finhead"><span class="finbadge"><svg viewBox="0 0 24 24" class="ic"><path d="M5 12.5l4.2 4.2L19 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>Jornada finalizada</span><span class="muted small">${esc(fmtFecha(m.info.fecha) || '')}${m.info.lugar ? ' · ' + esc(title(m.info.lugar)) : ''}</span></div>
      <div class="resrow"><div><small>1ª parte</small><b>${esc(ourView(sc.h1, aw) || '—')}</b></div><div><small>2ª parte</small><b>${esc(ourView(sc.h2, aw) || '—')}</b></div><div class="fin"><small>Final</small><b>${esc(ourView(sc.final, aw) || '—')}</b></div></div>
    </div>
    ${edit ? `<div class="lockbar open"><span>Editando estadísticas: los cambios se escriben en el Excel al guardar.</span><button class="link" data-act="editStatsOff">Hecho</button></div>`
           : `<div class="acts"><button class="btn" data-act="askEditStats">Cambiar estadísticas</button><button class="btn danger" data-act="askWipeJ">Borrar datos de la jornada</button></div>`}
    <h3 class="h3">Jugadoras</h3>
    <div class="tablewrap"><table class="review"><thead><tr><th>Jugadora</th><th>T/S</th><th>Min</th><th>Pos</th><th>G</th><th>A</th><th>GP</th><th>TA</th><th>TR</th></tr></thead><tbody>
      ${rows.map(p => `<tr><th><span class="disc sm">${esc(p.dorsal)}</span>${esc(short(p.name))}${st[p.id].cap ? ' <i class="cap inl">C</i>' : ''}${st[p.id].mvp ? ' <i class="mvpi">MVP</i>' : ''}</th>
        <td>${st[p.id].tit ? '<b class="pillT">T</b>' : '<b class="pillS">S</b>'}</td>${cell(p, 'min')}${cell(p, 'pos', 'w')}${cell(p, 'g')}${cell(p, 'a')}${cell(p, 'gp')}${cell(p, 'ta')}${cell(p, 'tr')}</tr>`).join('')}
    </tbody></table></div>
    ${edit ? `<h3 class="h3">MVP</h3><div class="chips">${(played.length ? played : rows).map(p => `<button class="chip ${m.mvp[p.id] ? 'on' : ''}" data-act="mvp" data-id="${esc(p.id)}">${m.mvp[p.id] ? IC.star : ''}${esc(title(p.name))}</button>`).join('')}</div>
      <h3 class="h3">Capitana</h3><div class="chips">${rows.map(p => `<button class="chip ${m.captain === p.id ? 'on' : ''}" data-act="setCapSum" data-id="${esc(p.id)}">${esc(title(p.name))}</button>`).join('')}</div>` : ''}
    <div class="card"><div class="eyebrow">Goles</div>
      ${goalListHtml(gr, rows)}</div>
    ${m.rival.players.some(p => !p.fed) ? `<div class="card scout"><div class="eyebrow">Rival · jugadoras destacadas</div><ul class="scoutlist">${m.rival.players.filter(p => !p.fed).map(p => `<li><span class="disc sm">${esc(p.dorsal)}</span><b>${esc(title(p.name))}</b> <small>${esc(p.pos)}</small> ${p.goals ? `<small>${p.goals} gol</small>` : ''} ${fmtCards(p.y, p.r) ? `<small>${fmtCards(p.y, p.r)}</small>` : ''} <em>${esc(joinNote(p))}</em></li>`).join('')}</ul></div>` : ''}
    <div class="card">${field('Planteamiento del partido', `<textarea data-bind="texts.plan" rows="4">${esc(m.texts.plan)}</textarea>`)}
      ${field('Crónica 1ª parte', `<textarea data-bind="texts.cron1" rows="5">${esc(m.texts.cron1)}</textarea>`)}
      ${field('Crónica 2ª parte', `<textarea data-bind="texts.cron2" rows="5">${esc(m.texts.cron2)}</textarea>`)}
      ${field('Observaciones generales', `<textarea data-bind="texts.obs" rows="4">${esc(m.texts.obs)}</textarea>`)}
      ${field('Positivo', `<textarea data-bind="texts.pos" rows="3" placeholder="Garra, ABP, desplazamientos largos…">${esc(m.texts.pos)}</textarea>`)}
      ${field('A mejorar', `<textarea data-bind="texts.mej" rows="3" placeholder="Concentración, combinaciones en corto…">${esc(m.texts.mej)}</textarea>`)}</div>
    ${valsCard(m)}
    <button class="btn primary wide big" data-act="save" ${UI.sync === 'saving' ? 'disabled' : ''}>${UI.sync === 'saving' ? esc(UI.syncMsg) : 'Guardar en el Excel'}</button>
    <button class="link" data-act="askReopen">Reabrir la jornada (convocatoria, once y directo)</button>`;
}
// Valoraciones del campo: nota del 1 al 10 por apartado; tocar la misma nota la quita
function valsCard(m) {
  const v = m.vals || {};
  return `<div class="card vals"><div class="eyebrow">Valoraciones</div>
    ${VAL_FIELDS.map(([k, , label]) => `<div class="valrow"><div class="vlab"><span>${esc(label)}</span><b>${esc(str(v[k])) || '—'}</b></div>
      <div class="vnums">${Array.from({ length: 10 }, (_, i) => i + 1).map(n => `<button class="vn ${str(v[k]) === String(n) ? 'on' : ''}" data-act="setVal" data-k="${k}" data-n="${n}" aria-label="${esc(label)} ${n}">${n}</button>`).join('')}</div></div>`).join('')}
  </div>`;
}
// Goles en orden de minuto, con una línea discontinua entre la 1ª y la 2ª parte
function goalHalfKey(min) {
  const t = str(min).replace(/'/g, ''); const mm = t.match(/^(\d+)(?:\s*\+\s*(\d+))?/); if (!mm) return [2, 9999];
  const base = +mm[1], extra = +(mm[2] || 0);
  return [base <= H() ? 1 : 2, base + extra / 100];
}
function goalListHtml(gr, rows) {
  if (!gr.ours.length && !gr.theirs.length) return '<p class="muted small">Sin goles apuntados.</p>';
  const name = r => { const p = rows.find(p => str(p.dorsal) === str(r[1])); return p ? title(p.name) : (r[1] ? '#' + r[1] : 'Gol'); };
  const all = [...gr.ours.map((r, i) => ({ r, us: true, i })), ...gr.theirs.map((r, i) => ({ r, us: false, i }))]
    .map(g => ({ ...g, k: goalHalfKey(g.r[0]) })).sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || (a.us === b.us ? a.i - b.i : 0));
  const li = g => g.us ? `<li class="us"><b>${esc(g.r[0])}'</b><span>${esc(name(g.r))}</span><small>${esc(g.r[2] || '')}</small></li>`
    : `<li class="them"><b>${esc(g.r[0])}'</b><span>Rival${g.r[1] ? ' #' + esc(g.r[1]) : ''}</span><small>${esc(g.r[2] || '')}</small></li>`;
  const h1 = all.filter(g => g.k[0] === 1), h2 = all.filter(g => g.k[0] === 2);
  const empty = t => `<li class="gnone">${t}</li>`;
  return `<ul class="glist">${h1.length ? h1.map(li).join('') : empty('Sin goles en la 1ª parte')}<li class="ghalf" aria-hidden="true"><span>Descanso</span></li>${h2.length ? h2.map(li).join('') : empty('Sin goles en la 2ª parte')}</ul>`;
}
function cierreView(m) {
  const comp = compute(m, H());
  const aw = awayOf(m.title);
  const sc = scoreStrings(m, comp, aw);
  const played = m.roster.filter(p => comp.P[p.id] && (comp.P[p.id].tit || comp.P[p.id].min > 0 || (m.ov[p.id] && (m.ov[p.id].pos || m.ov[p.id].min))));
  const rows = m.roster.filter(p => m.called[p.id]);
  const hasOv = Object.keys(m.ov).length > 0;
  const lk = isLocked(m);
  const cell = (p, st, f, w = 'n') => `<td><input class="cin ${f in (m.ov[p.id] || {}) ? 'ovr' : ''} ${w}" data-ov="${esc(p.id)}|${f}" value="${esc(st[f])}" ${f === 'pos' ? '' : 'inputmode="numeric"'} ${lk ? 'readonly data-locked="1"' : ''} aria-label="${f}"></td>`;
  return `${lockBar(m)}<div class="card result"><div class="eyebrow">Resultado</div>
      <div class="resrow"><div><small>1ª parte</small><b>${esc(ourView(sc.h1, aw) || '—')}</b></div><div><small>2ª parte</small><b>${esc(ourView(sc.h2, aw) || '—')}</b></div><div class="fin"><small>Final</small><b>${esc(ourView(sc.final, aw) || '—')}</b></div></div>
      <p class="muted small">Nosotras – ${esc(title(sheetShort(m.title).name))}.${aw ? ' Jugamos fuera: en el Excel se guarda como local – visitante (' + esc(sc.final || '—') + ').' : ''}</p>
      ${m.clock.phase !== 'end' ? `<button class="btn ghost sm" data-act="markEnd">Dar el partido por terminado</button>` : ''}</div>
    <h3 class="h3">MVP del partido</h3>
    <div class="chips">${(played.length ? played : rows).map(p => `<button class="chip ${m.mvp[p.id] ? 'on' : ''}" data-act="mvp" data-id="${esc(p.id)}">${m.mvp[p.id] ? IC.star : ''}${esc(title(p.name))}</button>`).join('')}</div>
    <div class="card">${field('Crónica 1ª parte', `<textarea data-bind="texts.cron1" rows="5">${esc(m.texts.cron1)}</textarea>`)}
      ${field('Crónica 2ª parte', `<textarea data-bind="texts.cron2" rows="5">${esc(m.texts.cron2)}</textarea>`)}
      ${field('Observaciones generales', `<textarea data-bind="texts.obs" rows="4">${esc(m.texts.obs)}</textarea>`)}
      ${field('Positivo', `<textarea data-bind="texts.pos" rows="3" placeholder="Garra, ABP, desplazamientos largos…">${esc(m.texts.pos)}</textarea>`)}
      ${field('A mejorar', `<textarea data-bind="texts.mej" rows="3" placeholder="Concentración, combinaciones en corto…">${esc(m.texts.mej)}</textarea>`)}</div>
    ${valsCard(m)}
    <h3 class="h3">Repaso antes de guardar</h3>
    <div class="tablewrap"><table class="review"><thead><tr><th>Jugadora</th><th>T/S</th><th>Min</th><th>Pos</th><th>G</th><th>A</th><th>GP</th><th>TA</th><th>TR</th></tr></thead><tbody>
      ${rows.map(p => { const st = finalStats(m, comp, p.id); return `<tr><th><span class="disc sm">${esc(p.dorsal)}</span>${esc(short(p.name))}${st.cap ? ' <i class="cap inl">C</i>' : ''}${st.mvp ? ' <i class="mvpi">MVP</i>' : ''}</th>
        <td>${st.tit ? '<b class="pillT">T</b>' : '<b class="pillS">S</b>'}</td>${cell(p, st, 'min')}${cell(p, st, 'pos', 'w')}${cell(p, st, 'g')}${cell(p, st, 'a')}${cell(p, st, 'gp')}${cell(p, st, 'ta')}${cell(p, st, 'tr')}</tr>`; }).join('')}
    </tbody></table></div>
    ${hasOv ? `<button class="link" data-act="clearOv">Quitar correcciones y recalcular todo desde el directo</button>` : ''}
    ${m.clock.phase === 'end' ? `<button class="btn primary wide big" data-act="finalize" ${UI.sync === 'saving' ? 'disabled' : ''}>Finalizar jornada y guardar</button>
    <button class="btn wide" data-act="save" ${UI.sync === 'saving' ? 'disabled' : ''}>${UI.sync === 'saving' ? esc(UI.syncMsg) : 'Solo guardar en el Excel'}</button>`
    : `<button class="btn primary wide big" data-act="save" ${UI.sync === 'saving' ? 'disabled' : ''}>${UI.sync === 'saving' ? esc(UI.syncMsg) : 'Guardar en el Excel'}</button>`}
    <p class="muted small center">${m.clock.phase === 'end' ? 'Al finalizar, la jornada queda cerrada: solo verás el resumen y podrás añadir textos. ' : ''}${m.savedAt ? `Último guardado ${timeAgo(m.savedAt)}.` : 'Aún no se ha guardado esta jornada desde la app.'} Se escriben ${esc(m.title)}: datos, jugadoras, rival, sistemas, crónicas y goles.</p>
    <button class="link" data-act="askReload">Descartar lo de este móvil y volver a cargar desde el Excel</button>`;
}

// ---- Estadísticas ----
function statsView() {
  if (fedOnly()) return fedStatsView();
  const sums = S.sheets.map(s => S.stats.sums[s.id]).filter(Boolean);
  const A = aggregate(sums);
  const tabs = `<div class="seg">${[['equipo', 'Equipo'], ['jugadoras', 'Jugadoras'], ['scout', 'Rival'], ['rivales', 'Notas']].map(([k, l]) => `<button class="${S.ui.stab === k ? 'on' : ''}" data-act="stab" data-v="${k}">${l}</button>`).join('')}</div>`;
  const prog = UI.statsProgress ? `<div class="banner">${ballSpin()} Leyendo jornadas del Excel… ${UI.statsProgress.done}/${UI.statsProgress.total}</div>` : '';
  const head = `<div class="sumline"><span class="muted small">${S.stats.at ? `Datos del Excel · ${timeAgo(S.stats.at)}` : `${sums.length} de ${S.sheets.length} jornadas leídas`}</span><span class="sp"></span><button class="btn ghost sm" data-act="statsReload" ${!ready() || UI.statsProgress ? 'disabled' : ''}>Actualizar</button></div>`;
  const err = UI.err.stats ? `<div class="banner err">${esc(UI.err.stats)}</div>` : '';
  if (S.ui.stab === 'scout') return `<section class="pad">${tabs}${scoutView()}</section>`;
  if (!A.games.length) return `<section class="pad">${tabs}${head}${prog}${err}<p class="muted">Todavía no hay partidos jugados en el Excel.</p></section>`;
  const v = S.ui.stab === 'jugadoras' ? playersStats(A) : S.ui.stab === 'rivales' ? rivalStats(A) : teamStats(A);
  return `<section class="pad">${tabs}${head}${prog}${err}${v}</section>`;
}
function bars(items, fmt = x => x) {
  const max = Math.max(1, ...items.map(i => i.v));
  return `<div class="bars">${items.map(i => `<div class="bar" title="${esc(i.l)}: ${esc(fmt(i.v))}"><span class="bl">${esc(i.l)}</span><span class="bt"><span class="bf" style="width:${(i.v / max) * 100}%"></span></span><span class="bv">${esc(fmt(i.v))}</span></div>`).join('')}</div>`;
}
function teamStats(A) {
  const t = A.team;
  const tiles = [['Partidos', t.pj], ['Puntos', t.pts], ['Balance', `${t.w}-${t.d}-${t.l}`], ['Goles', `${t.gf}:${t.gc}`]];
  const tr = ['1-15', '16-30', '31-45', '46-60', '61-75', '76-90'];
  const top = (k, n = 5) => [...A.players].filter(p => p[k] > 0).sort((a, b) => b[k] - a[k]).slice(0, n);
  return `<div class="tiles">${tiles.map(([l, v]) => `<div class="tile"><small>${l}</small><b>${v}</b></div>`).join('')}</div>
    <div class="card"><div class="eyebrow">Resultados</div><div class="results">${[...A.games, ...restDays().filter(r => A.games.some(g => g.n > r.n))].sort((a, b) => a.n - b.n).map(g => { if (!g.id) return `<div class="res rest"><small>J${g.n}</small><b>—</b><span>Descanso</span></div>`; const f = g.final; const r = !f ? '' : f[0] > f[1] ? 'w' : f[0] === f[1] ? 'd' : 'l';
      return `<button class="res ${r}" data-act="openJ" data-id="${g.id}" data-go="1"><i>${{ w: 'V', d: 'E', l: 'D' }[r] || ''}</i><small>J${g.n}</small><b>${f ? haScore(f, !awayOf(g.title)) : '—'}</b><span>${esc(title(sheetShort(g.title).name))}</span></button>`; }).join('')}</div>
      <p class="muted small">Porterías a cero: <b>${t.cs}</b>.</p></div>
    <div class="card"><div class="eyebrow">Goles por parte</div>
      <div class="halves"><div><small>1ª parte</small><b>${t.gf1}<i>:</i>${t.gc1}</b></div><div><small>2ª parte</small><b>${t.gf2}<i>:</i>${t.gc2}</b></div></div></div>
    <div class="card"><div class="eyebrow">Goles a favor por tramo</div>${bars(tr.map((l, i) => ({ l, v: t.tramosF[i] })))}</div>
    <div class="card"><div class="eyebrow">Goles en contra por tramo</div>${bars(tr.map((l, i) => ({ l, v: t.tramosC[i] })))}</div>
    <div class="card"><div class="eyebrow">Goleadoras</div>${top('g').length ? bars(top('g').map(p => ({ l: title(p.name), v: p.g }))) : '<p class="muted small">Sin goles apuntados.</p>'}</div>
    <div class="card"><div class="eyebrow">Asistentes</div>${top('a').length ? bars(top('a').map(p => ({ l: title(p.name), v: p.a }))) : '<p class="muted small">Sin asistencias apuntadas.</p>'}</div>`;
}
function playersStats(A) {
  const cols = [['name', 'Jugadora'], ['conv', 'Conv'], ['pj', 'PJ'], ['tit', 'Tit'], ['min', 'Min'], ['mconv', 'Min/conv'], ['g', 'G'], ['a', 'A'], ['mvp', 'MVP'], ['ta', 'TA'], ['tr', 'TR']];
  const k = S.ui.sort, d = S.ui.dir;
  const full = 2 * H();
  // minutos sobre los que podía jugar: solo partidos en los que estuvo convocada
  const list = A.players.map(p => ({ ...p, mconv: p.convMin ? p.min / (p.convMin * full) : 0 })).sort((a, b) => ((k === 'name' ? a.name.localeCompare(b.name) : a[k] - b[k]) * (d < 0 ? -1 : 1)) || a.name.localeCompare(b.name));
  const maxMin = Math.max(1, A.gamesMin) * 2 * H();
  return `${A.games.some(g => g.noMin) ? `<p class="muted small">Sin datos de minutos (no cuentan en las medias): ${A.games.filter(g => g.noMin).map(g => 'J' + g.n).join(', ')}.</p>` : ''}
    <div class="tablewrap"><table class="stats"><thead><tr>${cols.map(([c, l]) => `<th><button data-act="sort" data-v="${c}" class="${k === c ? 'on' : ''}">${l}${k === c ? (d < 0 ? ' ↓' : ' ↑') : ''}</button></th>`).join('')}</tr></thead>
    <tbody>${list.map(p => `<tr data-act="pdetail" data-key="${esc(p.key)}"><th><span class="disc sm">${esc(p.dorsal)}</span>${esc(short(p.name))}</th><td>${p.conv}</td><td>${p.pj}</td><td>${p.tit}</td><td>${p.min || '—'}${p.min ? `<span class="pct">${Math.round(p.min / maxMin * 100)}%</span>` : ''}</td><td>${p.convMin ? `${Math.round(p.min / p.convMin)}'<span class="pct">${Math.round(p.mconv * 100)}%</span>` : '—'}</td><td>${p.g || ''}</td><td>${p.a || ''}</td><td>${p.mvp || ''}</td><td>${p.ta || ''}</td><td>${p.tr || ''}</td></tr>`).join('')}</tbody></table></div>`;
}
function rivalStats(A) {
  return A.games.map(g => `<div class="card scout"><div class="eyebrow">J${g.n} · ${esc(title(g.rival))}</div>
    <div class="scoutres"><b>${g.final ? haScore(g.final, !awayOf(g.title), ' – ') : '—'}</b><span>${esc(g.rivalForm || 'Sistema sin apuntar')}</span></div>
    ${g.rivalPlayers.length ? `<ul class="scoutlist">${g.rivalPlayers.map(p => `<li><span class="disc sm">${esc(p.dorsal)}</span><b>${esc(title(p.name))}</b> <small>${esc(p.pos)}</small> ${p.goals ? `<small>${esc(p.goals)} gol</small>` : ''} ${p.cards ? `<small>${esc(p.cards)}</small>` : ''} <em>${esc(p.note)}</em></li>`).join('')}</ul>` : '<p class="muted small">Sin jugadoras destacadas apuntadas.</p>'}</div>`).join('');
}


// ---- Rival de la jornada (datos de la federación) ----
// «DEL SAZ GIMENEZ, PAULA» → «Paula Del Saz»: nombre + primer apellido (con sus partículas: de, del, la…)
const nameFmt = n => { n = str(n); if (n.includes(',')) { const [ap, no] = n.split(','); const w = ap.trim().split(/\s+/); let k = 0; while (k < w.length - 1 && /^(DE|DEL|LA|LAS|LOS|SAN|SANTA|VAN|VON|DA|DO|DOS|EL)$/i.test(w[k])) k++; return title(no.trim()) + ' ' + title(w.slice(0, k + 1).join(' ')); } return title(n); };
const teamByName = name => { const k = rivalKey(name); return FFCV_SNAP.clas.find(c => rivalKey(c[2]) === k) || FFCV_SNAP.clas.find(c => rivalKey(c[2]).includes(k) || k.includes(rivalKey(c[2]))); };
function defaultScoutCod() {
  const m = cur(); const f = m && ffcvFor(m);
  if (f) { const t = teamByName(isOurs(f.local) ? f.visit : f.local); if (t) return t[1]; }
  return (FFCV_SNAP.clas.find(c => c[1] !== ourCod()) || [])[1];
}
function teamResults(cod) {
  return FFCV_SNAP.matches.filter(x => x[2] === cod || x[3] === cod).map(x => {
    const [a, b] = x[6].split('-').map(s => +s.trim()); const home = x[2] === cod;
    const gf = home ? a : b, ga = home ? b : a;
    return { j: x[0], fecha: x[1], home, opp: home ? x[5] : x[4], oppCod: home ? x[3] : x[2], gf, ga, r: gf > ga ? 'w' : gf === ga ? 'd' : 'l' };
  }).sort((p, q) => q.j - p.j);
}
const dmy = s => { const m = String(s).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null; };
function scoutView(forceCod = null, embedded = false, noRes = false) {
  if (!FFCV_SNAP) return `<div class="card"><p class="muted">Todavía no hay datos de la federación. ${ready() ? '<button class="link" data-act="ffcvSync">Pedir los datos</button>' : 'Entra con Google para cargarlos.'}</p></div>`;
  const cod = forceCod || (S.ui.scoutCod && FFCV_SNAP.clas.some(c => c[1] === S.ui.scoutCod) ? S.ui.scoutCod : defaultScoutCod());
  const t = FFCV_SNAP.clas.find(c => c[1] === cod); const team = FFCV_SNAP.teams.find(x => x.cod === cod) || { pl: [], es: [] };
  const isNext = cod === defaultScoutCod();
  // equipos por orden alfabético (sin «C.F.», «U.D.»… delante)
  const tLabel = c => title(c[2]).replace(/^[A-Z]\.[A-Z]\.(?:[A-Z]\.)?\s*/i, '');
  const chips = embedded ? '' : `<div class="chips scroll">${FFCV_SNAP.clas.filter(c => c[1] !== ourCod()).sort((x, y) => tLabel(x).localeCompare(tLabel(y), 'es', { sensitivity: 'base' })).map(c => `<button class="chip ${c[1] === cod ? 'on' : ''}" data-act="scoutTeam" data-v="${c[1]}">${esc(tLabel(c))}</button>`).join('')}</div>`;
  const res = teamResults(cod);
  const pill = r => { const k = { G: 'w', E: 'd', P: 'l' }[r] || r; return `<i class="rpill ${k}">${{ w: 'V', d: 'E', l: 'D' }[k]}</i>`; };
  const esc_ = team.es.reduce((o, e) => (o[e] = (o[e] || 0) + 1, o), {}); const esTop = Object.entries(esc_).sort((a, b) => b[1] - a[1])[0];
  const P = team.pl.map(p => ({ n: nameFmt(p[0]), d: p[1], pos: p[2], pj: p[3], ti: p[4], g: p[5], pen: p[6], og: p[7], y: p[8], r: p[9], c: p[10], dy: p[11] || 0 }));
  const scorers = P.filter(p => p.g > 0).sort((a, b) => b.g - a.g || a.pj - b.pj);
  const cards = P.filter(p => p.y || p.r).sort((a, b) => (b.r * 3 + b.y) - (a.r * 3 + a.y));
  const eleven = [...P].sort((a, b) => b.ti - a.ti || b.pj - a.pj).slice(0, 11);
  const posOrder = ['P', 'LD', 'DFC', 'LI', 'MD', 'MC', 'MI', 'ED', 'EI', 'DC', ''];
  eleven.sort((a, b) => posOrder.indexOf(a.pos) - posOrder.indexOf(b.pos));
  // sanciones
  const sanc = sancionesDe(cod);
  // rivales comunes
  const ours = teamResults(ourCod());
  const common = [...new Set(ours.map(o => o.oppCod))].filter(c => c !== cod).map(c => ({ c, name: (ours.find(o => o.oppCod === c) || {}).opp, us: ours.filter(o => o.oppCod === c), them: res.filter(o => o.oppCod === c) })).filter(x => x.them.length);
  const head2 = ours.filter(o => o.oppCod === cod);
  const row = (p, extra) => `<li><span class="disc sm">${esc(p.d)}</span><b>${esc(p.n)}</b>${p.pos ? `<small>${esc(p.pos)}</small>` : ''}<span class="sp"></span>${extra}</li>`;
  return `${chips}
  ${noRes ? '' : `  <div class="card">
    <div class="eyebrow">${isNext ? 'Rival de esta jornada' : 'Equipo'} · ${ffcvAge()} <button class="link small" data-act="ffcvSync" ${UI.fed ? 'disabled' : ''}>${UI.fed ? 'Actualizando…' : 'Actualizar'}</button></div>
    <h2 class="h">${esc(title(t[2]))}</h2>
    <div class="tiles"><div class="tile"><small>Posición</small><b>${t[0]}º</b></div><div class="tile"><small>Puntos</small><b>${t[9]}</b></div><div class="tile"><small>V-E-D</small><b>${t[4]}-${t[5]}-${t[6]}</b></div><div class="tile"><small>Goles</small><b>${t[7]}:${t[8]}</b></div></div>
    <div class="sumline"><span class="muted small">Racha</span>${t[10].split('').map(pill).join('')}<span class="sp"></span>${esTop ? `<span class="muted small">Sistema habitual <b>${esc(esTop[0])}</b> (${esTop[1]}/${team.es.length})</span>` : ''}</div>
  </div>`}
  <div class="card"><div class="eyebrow">Sancionadas</div>
    ${sanc.length ? `<ul class="slist">${sanc.map(sancItem).join('')}</ul>` : '<p class="muted small">Sin sanciones publicadas por el comité para este equipo.</p>'}
    ${cards.some(p => p.y >= 4) ? `<p class="small">Con 4 amarillas (cerca del ciclo): ${cards.filter(p => p.y >= 4).map(p => `<b>${esc(p.n)}</b>`).join(', ')}</p>` : ''}
  </div>
  ${noRes ? (head2.length ? `<div class="card"><div class="eyebrow">Contra nosotras</div><p class="small">${head2.map(r => `<b>${r.home ? `${r.gf}-${r.ga}` : `${r.ga}-${r.gf}`}</b> (J${r.j})`).join(', ')}</p></div>` : '') : `<div class="card"><div class="eyebrow">Últimos resultados</div>
    <ul class="rlist">${res.slice(0, 6).map(r => `<li>${pill(r.r)}<small>J${r.j}</small><span>${r.home ? 'vs' : 'en'} ${esc(title(r.opp))}</span><b>${r.home ? `${r.gf}-${r.ga}` : `${r.ga}-${r.gf}`}</b></li>`).join('') || '<li class="muted small">Sin partidos jugados.</li>'}</ul>
    ${head2.length ? `<p class="small">Contra nosotras: ${head2.map(r => `<b>${r.home ? `${r.gf}-${r.ga}` : `${r.ga}-${r.gf}`}</b> (J${r.j})`).join(', ')}</p>` : ''}</div>`}
  <div class="card"><div class="eyebrow">Goleadoras</div>
    ${scorers.length ? `<ul class="plist2">${scorers.slice(0, 8).map(p => row(p, `<span class="num">${p.g}${p.pen ? `<small> (${p.pen} pen.)</small>` : ''}</span><small class="muted">${p.pj} PJ</small>`)).join('')}</ul>` : '<p class="muted small">Ningún gol registrado en las actas.</p>'}</div>
  <div class="card"><div class="eyebrow">Tarjetas</div>
    ${cards.length ? `<ul class="plist2">${cards.map(p => row(p, `${p.y ? `<span class="tc">${IC.card('Y')}${p.y}</span>` : ''}${p.dy ? `<span class="tc">${IC.card('YY')}${p.dy}</span>` : ''}${p.r - p.dy ? `<span class="tc">${IC.card('R')}${p.r - p.dy}</span>` : ''}`)).join('')}</ul>` : '<p class="muted small">Sin tarjetas en las actas.</p>'}</div>
  <div class="card"><div class="eyebrow">Once más habitual</div>
    <ul class="plist2">${eleven.map(p => row(p, `<small class="muted">${p.ti}/${res.length} titular</small>${p.c ? ' <i class="cap inl">C</i>' : ''}`)).join('')}</ul></div>
  ${cod === ourCod() ? '' : `<div class="card"><div class="eyebrow">Contra los mismos rivales</div>
    ${common.length ? `<ul class="clist">${common.map(x => `<li><b>${esc(title(x.name))}</b><span>Nosotras ${x.us.map(r => `${pill(r.r)}${r.home ? `${r.gf}-${r.ga}` : `${r.ga}-${r.gf}`}`).join(' ')}</span><span>${esc(title(t[2]).replace(/^[A-Z]\.[A-Z]\.(?:[A-Z]\.)?\s*/i, ''))} ${x.them.map(r => `${pill(r.r)}${r.home ? `${r.gf}-${r.ga}` : `${r.ga}-${r.gf}`}`).join(' ')}</span></li>`).join('')}</ul>` : '<p class="muted small">Todavía no hay rivales en común.</p>'}</div>`}
  <p class="muted small center">Datos de las actas y clasificación de la FFCV a ${esc(new Date(FFCV_SNAP.at).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' }))}. Pídeme en el chat que los actualice.</p>`;
}

function settingsView() {
  if (UI.addT) return `<section class="pad">${addTeamView()}</section>`;
  // sin Excel conectado, lo primero es conectarlo: se abre en «Equipo»
  const st = !appSid() ? 'app' : !S.settings.sid ? 'team' : (S.ui.setTab || 'app');
  const seg = `<div class="seg wide settabs">${[['app', 'App'], ['team', 'Equipo']].map(([v, l]) => `<button class="${st === v ? 'on' : ''}" data-act="setTab" data-v="${v}">${l}</button>`).join('')}</div>`;
  if (st === 'app') return `<section class="pad">${seg}
    <div class="card"><h3 class="h3">General</h3>
    ${field('Al abrir la app', `<div class="seg wide">${[['home', 'Inicio (jornadas)'], ['next', 'Próxima jornada']].map(([v, l]) => `<button class="${(S.settings.startView || 'home') === v ? 'on' : ''}" data-act="startView" data-v="${v}">${l}</button>`).join('')}</div>`)}
    </div>
    <div class="card"><h3 class="h3">Cuenta de Google</h3>
    ${CLIENT_ID_DEFAULT ? '' : field('ID de cliente de Google (OAuth)', inp('@settings.clientId', S.settings.clientId, 'placeholder="xxxx.apps.googleusercontent.com" autocapitalize="off" autocorrect="off"'))}
    <p class="muted small">${ready() ? `Conectada con tu cuenta de Google. La sesión dura hasta las ${new Date(AUTH.exp).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })} y luego se renueva sola.` : 'Sin sesión.'}</p>
    <div class="acts">${ready() ? '<button class="btn ghost" data-act="signout">Cerrar sesión</button>' : '<button class="btn primary" data-act="signin">Entrar con Google</button>'}</div></div>
    ${appSheetCard()}
    ${appSid() ? ghCard() : ''}
    ${appSid() ? avisosCard() : ''}</section>`;
  return `<section class="pad">${S.settings.sid || appSid() ? seg : ''}<div class="card">
    ${S.settings.sid && !UI.editSid
      ? teamsBlock()
      : field('Google Sheet (pega el enlace)', `<input id="sidInput" value="" placeholder="https://docs.google.com/spreadsheets/d/…" autocapitalize="off" autocorrect="off"><div class="acts"><button class="btn primary" data-act="saveSid">${S.settings.sid ? 'Añadir este equipo' : 'Conectar este Excel'}</button>${S.settings.sid ? '<button class="btn ghost" data-act="cancelSid">Cancelar</button>' : ''}</div>`)}
    ${UI.err.sid ? `<div class="banner err">${esc(UI.err.sid)}</div>` : ''}
    ${fedOnly() ? '' : `<div class="acts">${ready() ? '<button class="btn" data-act="reconnect">Volver a leer las jornadas</button>' : '<button class="btn primary" data-act="signin">Entrar con Google</button>'}</div>`}
    ${UI.err.sheets ? `<p class="muted small">${esc(UI.err.sheets)}</p>` : ''}</div>
    ${fedOnly() ? `<div class="card"><h3 class="h3">Sin Excel</h3><p class="muted small">Este equipo solo usa los datos de la federación: jornadas, calendario, clasificación y estadísticas de las actas. Si conectas un Excel, tendrás también convocatorias, once, directo y todas las estadísticas, como en el juvenil.</p><button class="btn primary wide" data-act="fedConnect">Conectar un Excel</button></div></section>` : `
    <div class="card"><h3 class="h3">Partido</h3>
    ${field('Duración de cada parte', `<select data-bind="@settings.half">${[25, 30, 35, 40, 45].map(n => `<option value="${n}" ${+S.settings.half === n ? 'selected' : ''}>${n} minutos</option>`).join('')}</select>`)}
    </div>
    ${captainsCard()}
    <div class="card"><h3 class="h3">Cómo se rellena el Excel</h3>
    <ul class="howto"><li><b>TITULAR</b>: en el once inicial. <b>SUPLENTE</b>: convocada que empieza en el banquillo.</li>
    <li><b>MINUTOS</b>: se calculan con los cambios, rojas y el reloj (partes de ${H()}').</li>
    <li><b>POSICIÓN</b>: número del hueco del sistema; si cambia de sitio se añade (p. ej. "10 6").</li>
    <li><b>Cambios volantes</b>: una jugadora que sale puede volver a entrar; los minutos se suman.</li>
    <li><b>GP</b>: goles en propia puerta. <b>CAP</b>: columna nueva que se crea al guardar cada jornada.</li>
    <li>Las jugadoras de otro equipo se añaden en una fila nueva bajo la última jugadora, con el mismo formato.</li></ul></div>
    <button class="link danger" data-act="askWipe">Borrar los datos de este equipo guardados en el móvil</button></section>`}`;
}

// ===== AVISOS (notificaciones push) =====
// La app guarda en la pestaña oculta «AVISOS» del Excel la configuración y la suscripción de este móvil.
// Un proceso en GitHub (cada 10 min) lee el Excel y manda los avisos: martes de horarios y día de partido.
const AV = { loaded: false, cfg: { martes: '10:00', antes: '2', partido: '1' }, rows: [], subscribed: null, busy: false, msg: '' };
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isStandalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
const b64uEnc = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const b64uDec = s => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); };
async function avisosEnsureSheet() {
  const meta = await call('get_spreadsheet', { sid: appSid() }, { read: true });
  if (!(meta.sheets || []).some(x => x.properties.title === 'AVISOS'))
    await call('update_spreadsheet', { requests: [{ addSheet: { properties: { title: 'AVISOS', gridProperties: { rowCount: 600, columnCount: 4 } } } }], sid: appSid() });
}
async function avisosLoad() {
  try {
    const p = await call('get_values', { range: `'AVISOS'!A1:D500`, sid: appSid() }, { read: true });
    AV.rows = (p.values || []).map(r => r.slice());
    for (const r of AV.rows) if (['martes', 'antes', 'partido', 'vapid_public', 'gh_token'].includes(r[0])) AV.cfg[r[0]] = r[1] ?? '';
    if (AV.cfg.gh_token && S.ghToken !== AV.cfg.gh_token) { S.ghToken = AV.cfg.gh_token; persist(); }
  } catch (e) { AV.rows = []; }
  AV.loaded = true;
  try { const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription(); AV.subscribed = !!sub && AV.rows.some(r => r[0] === 'sub' && str(r[1]).includes(sub.endpoint)); } catch (e) { AV.subscribed = false; }
  render();
}
function avSet(key, val) { const r = AV.rows.find(x => x[0] === key); if (r) r[1] = val; else AV.rows.unshift([key, val]); }
async function avisosWrite() {
  await avisosEnsureSheet();
  const rows = AV.rows.filter(r => r && r[0]);
  await call('clear_values', { range: `'AVISOS'!A1:D600`, sid: appSid() });
  if (rows.length) await call('update_values', { range: `'AVISOS'!A1:D${rows.length}`, values: rows.map(r => [r[0] ?? '', r[1] ?? '', r[2] ?? '', r[3] ?? '']), sid: appSid() });
}
function avisosCard() {
  if (ready() && appSid() && !AV.loaded && !AV.loading) { AV.loading = true; avisosLoad(); }
  const c = AV.cfg;
  const state = !pushSupported() ? '<p class="muted small">Este navegador no admite avisos. En el iPhone hacen falta iOS 16.4 o posterior y abrir la app desde el icono de la pantalla de inicio.</p>'
    : !isStandalone() ? '<p class="muted small">Para recibir avisos, abre la app desde su icono en la pantalla de inicio (no desde Safari).</p>'
    : Notification.permission === 'denied' ? '<p class="muted small">Los avisos están bloqueados para esta app. Actívalos en Ajustes del iPhone › Notificaciones › Apolo.</p>'
    : AV.subscribed ? '<p class="ok small"><b>Avisos activados en este móvil.</b></p>' : '';
  const tSel = ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '17:00', '18:00', '19:00', '20:00'];
  return `<div class="card avisos"><h3 class="h3">Avisos</h3>
    <label class="tgl"><input type="checkbox" data-av="martesOn" ${c.martes ? 'checked' : ''}><span>Los martes, los próximos partidos de cada equipo</span></label>
    ${c.martes ? field('Hora del recordatorio', `<select data-av="martes">${tSel.map(t => `<option ${c.martes === t ? 'selected' : ''}>${t}</option>`).join('')}</select>`) : ''}
    <label class="tgl"><input type="checkbox" data-av="partido" ${c.partido !== '0' ? 'checked' : ''}><span>Día de partido: aviso antes de la citación</span></label>
    ${c.partido !== '0' ? field('Cuánto antes de la citación', `<select data-av="antes">${['1', '1.5', '2', '3', '4'].map(h => `<option value="${h}" ${String(c.antes) === h ? 'selected' : ''}>${h.replace('.5', ' h 30')}${h.includes('.') ? '' : ' h'}</option>`).join('')}</select>`) : ''}
    ${state}
    <div class="acts">${pushSupported() && isStandalone() && Notification.permission !== 'denied' && !AV.subscribed
      ? `<button class="btn primary" data-act="avEnable" ${AV.busy || !ready() ? 'disabled' : ''}>Activar avisos en este móvil</button>` : ''}
      ${AV.subscribed ? `<button class="btn" data-act="avTest">Probar</button><button class="btn ghost" data-act="avDisable">Desactivar en este móvil</button>` : ''}</div>
    ${AV.msg ? `<p class="muted small">${esc(AV.msg)}</p>` : ''}
    <p class="muted small">Los avisos llegan aunque la app esté cerrada. La fecha y la hora salen del calendario de la federación, así que si cambian, el aviso se ajusta solo. Pueden llegar con unos minutos de margen.</p></div>`;
}
async function avisosSaveCfg(msg) {
  AV.busy = true; render();
  try { avSet('martes', AV.cfg.martes || ''); avSet('antes', String(AV.cfg.antes || '2')); avSet('partido', AV.cfg.partido === '0' ? '0' : '1'); await avisosWrite(); AV.msg = msg || 'Guardado.'; }
  catch (e) { AV.msg = 'No se pudo guardar: ' + errText(e); }
  AV.busy = false; render();
}

// Datos de la federación: se actualizan solos cada 6 h (proceso de GitHub); este botón pide hacerlo ya
function ffcvAge() {
  if (!FFCV_SNAP || !FFCV_SNAP.at) return 'sin datos FFCV';
  const d = new Date(FFCV_SNAP.at), h = (Date.now() - d) / 3600e3;
  const t = d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  return `datos FFCV ${h < 20 && d.getDate() === new Date().getDate() ? 'de hoy a las ' + t : 'del ' + d.toLocaleDateString('es-ES') + ' ' + t}`;
}
async function setAvisosKeyApp(key, val, sidOv = null, match = null) {
  if (!appSid()) throw { message: 'Conecta la hoja de la app en Ajustes.' };
  await avisosEnsureSheet();
  const rows = (await call('get_values', { range: `'AVISOS'!A1:B600`, sid: appSid() }, { read: true })).values || [];
  const i = rows.findIndex(r => r[0] === key && (!match || match(r[1])));
  const r = i >= 0 ? i + 1 : rows.length + 1;
  await call('update_values', { range: `'AVISOS'!A${r}:B${r}`, values: [[key, val]], sid: appSid() });
}

function captainsCard() {
  const m = cur(); const ord = captainsOrder(); const mode = capMode();
  const names = [...new Set([...(m ? m.roster.map(p => p.name) : []), ...ord])];
  const n = Math.max(3, ord.length + 1 > 6 ? 6 : ord.length + 1);
  return `<div class="card"><h3 class="h3">Capitanas</h3>
    <div class="seg two"><button class="${mode === 'rot' ? 'on' : ''}" data-act="capModeSet" data-v="rot">Rotatorio</button><button class="${mode === 'jer' ? 'on' : ''}" data-act="capModeSet" data-v="jer">Por jerarquía</button></div>
    <p class="muted small">${mode === 'rot' ? 'En cada partido lleva el brazalete la siguiente de la lista a la última que lo llevó. Si no está convocada, pasa a la siguiente.' : 'La primera de la lista es la capitana siempre que esté convocada. Si no lo está, la siguiente, y así.'}</p>
    ${Array.from({ length: n }, (_, i) => field(`${i + 1}ª`, `<select data-capord="${i}"><option value="">—</option>${names.map(x => `<option value="${esc(up(x))}" ${nkey(ord[i] || '') === nkey(x) ? 'selected' : ''}>${esc(title(x))}</option>`).join('')}</select>`)).join('')}</div>`;
}
// Minutos por posición en la temporada (si jugó en varias en un partido, se reparten a partes iguales)
function posBars(key) {
  const o = posStats()[key] || {}; const agg = {};
  for (const [sl, x] of Object.entries(o)) { const ab = POS_NAME[+sl] || sl; const a = agg[ab] || (agg[ab] = { min: 0, games: 0 }); a.min += x.min; a.games += x.games; }
  const rows = Object.entries(agg).sort((a, b) => b[1].min - a[1].min || b[1].games - a[1].games);
  if (!rows.length) return '';
  return `<div class="eyebrow">Minutos por posición</div>${bars(rows.map(([ab, x]) => ({ l: `${ab} · ${x.games} partido${x.games > 1 ? 's' : ''}`, v: x.min })), v => v + "'")}`;
}
// Ficha de una jugadora: una fila desplegable por jornada (barra de minutos + iconos), con el detalle dentro
// Posiciones según los huecos del sistema habitual (1.4.2.3.1)
const POS_NAME = { 1: 'POR', 2: 'LD', 3: 'LI', 4: 'DFC', 5: 'DFC', 6: 'MCD', 7: 'ED', 8: 'MCD', 9: 'DC', 10: 'MCO', 11: 'EI' };
function playerGames(p, A) {
  const full = 2 * H();
  const byN = Object.fromEntries(A.games.map(g => [g.n, g]));
  const icons = g => [
    g.g ? `<span class="ico" title="${g.g} gol${g.g > 1 ? 'es' : ''}">⚽${g.g > 1 ? `<sup>${g.g}</sup>` : ''}</span>` : '',
    g.ta ? `<span class="ico" title="Amarilla">🟨${g.ta > 1 ? `<sup>${g.ta}</sup>` : ''}</span>` : '',
    g.tr ? '<span class="ico" title="Roja">🟥</span>' : '',
    g.mvp ? '<span class="ico" title="MVP">⭐</span>' : '',
    g.cap ? '<i class="cap inl" title="Capitana">C</i>' : ''].join('');
  const res = n => { const s = byN[n]; if (!s || !s.final) return ''; const [a, b] = s.final; const k = a > b ? 'w' : a === b ? 'd' : 'l'; return `<span class="gres ${k}">${a}-${b}</span>`; };
  return `<div class="jgl">${p.games.map(g => {
    const conv = g.conv || g.played;
    // iconos junto al rival; la barra va sola en su línea para que todas las jornadas midan igual
    const head = `<span class="jn">J${g.n}</span><span class="jr"><span class="jrn">${esc(title(g.rival))}</span>${conv ? `<span class="jicons">${icons(g)}</span>` : ''}</span>${res(g.n)}
      <span class="jbar">${conv && g.noMin ? '<em>Sin datos de minutos</em>' : conv ? `<span class="bt">${g.min ? `<span class="bf" style="width:${Math.min(100, g.min / full * 100)}%"></span>` : ''}</span><b>${g.min ? g.min + "'" : "0'"}</b>` : '<em>No convocada</em>'}</span>`;
    if (!conv) return `<div class="jg off">${head}</div>`;
    const pos = str(g.pos).split(/\s+/).filter(Boolean);
    const rows = [
      ['Papel', g.tit ? 'Titular' : 'Suplente'],
      ['Minutos', g.noMin ? 'Sin datos' : `${g.min || 0}'`],
      [pos.length > 1 ? 'Posiciones' : 'Posición', pos.length ? [...new Set(pos.map(x => POS_NAME[+x] || x))].map(x => `<span class="poschip">${esc(x)}</span>`).join('') : '—'],
      g.g ? ['Goles', '⚽'.repeat(Math.min(g.g, 6)) + (g.g > 6 ? ` ×${g.g}` : '')] : null,
      g.a ? ['Asistencias', String(g.a)] : null,
      g.gp ? ['Gol en propia', String(g.gp)] : null,
      g.ta || g.tr ? ['Tarjetas', '🟨'.repeat(g.ta || 0) + (g.tr ? '🟥' : '')] : null,
      g.mvp ? ['MVP', '⭐ MVP del partido'] : null,
      g.cap ? ['Capitana', 'Sí'] : null,
    ].filter(Boolean);
    return `<details class="jg"><summary>${head}</summary><dl class="jdet">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></details>`;
  }).join('')}</div>`;
}

// ===== AÑADIR EQUIPO: buscar en la federación y crear (o enlazar) su Excel =====
let CAT = null;
async function loadCatalog() {
  if (CAT) return;
  try { const r = await fetch(`data/ffcv/catalogo.json?t=${Date.now()}`, { cache: 'no-store' }); if (r.ok) CAT = await r.json(); } catch (e) {}
  if (!CAT && UI.addT) UI.addT.msg = 'Todavía no está el catálogo de la federación. Se prepara solo en unos minutos; vuelve a intentarlo luego.';
  render();
}
function catSearch(q) {
  const k = noacc(up(q)).trim(); if (!CAT || k.length < 2) return [];
  const out = [];
  for (const c of CAT.comps) for (const g of c.groups) for (const t of g.teams) {
    const hay = noacc(up(`${t[1]} ${c.n} ${c.cat} ${g.n}`));
    if (k.split(/\s+/).every(w => hay.includes(w))) out.push({ c, g, t });
  }
  return out.slice(0, 60);
}
function addTeamView() {
  const a = UI.addT;
  const head = `<div class="card"><div class="row-between"><h3 class="h3">${a.convert ? 'Conectar un Excel' : 'Añadir equipo'}</h3><button class="link" data-act="addTeamCancel">Cancelar</button></div>`;
  if (!a.sel) {
    const res = catSearch(a.q);
    return `${head}<p class="muted small">Busca el equipo tal y como sale en la federación (nombre, categoría o competición). Por ejemplo: «Apolo regional».</p>
      <input id="teamQ" value="${esc(a.q)}" placeholder="Buscar equipo…" autocomplete="off" autocapitalize="off">
      ${a.msg ? `<p class="muted small">${esc(a.msg)}</p>` : ''}
      ${!CAT ? '<p class="muted small">Cargando competiciones…</p>' : ''}
      <div class="plist teamres">${res.map(({ c, g, t }) => `<button data-act="pickTeam" data-c="${c.c}" data-g="${g.g}" data-team="${esc(t[0])}"><span class="pi"><b>${esc(t[1])}</b><small>${esc(c.n)} · ${esc(g.n)}${c.juego && !/11/.test(c.juego) ? ' · ' + esc(c.juego) : ''}</small></span></button>`).join('')}
      ${CAT && a.q.length >= 2 && !res.length ? '<p class="muted small">No encuentro ese equipo. Prueba con menos palabras.</p>' : ''}</div></div>`;
  }
  const t = a.sel;
  const modes = [['new', 'Crear uno nuevo'], ['link', 'Ya tengo uno'], ...(a.convert ? [] : [['none', 'Sin Excel']])];
  return `${head}<div class="selteam"><b>${esc(t.name)}</b><small>${esc(t.comp)} · ${esc(t.grupo)}${CAT ? ` · temporada ${esc(CAT.t)}` : ''}</small>${a.convert ? '' : '<button class="link small" data-act="addTeamUnpick">Cambiar</button>'}</div>
    <h4 class="h4">Excel del equipo</h4>
    <div class="seg ${modes.length === 3 ? 'three' : 'two'}">${modes.map(([v, l]) => `<button class="${a.mode === v ? 'on' : ''}" data-act="addTeamMode" data-v="${v}">${l}</button>`).join('')}</div>
    ${a.mode === 'new' ? `<p class="muted small">Se crea un Google Sheet en tu Drive con el mismo formato que el del juvenil: una hoja por jornada con el rival, y la plantilla de la federación con nombres y dorsales.</p>`
      : a.mode === 'none' ? `<p class="muted small">Sin Excel tendrás las jornadas, el calendario, la clasificación y las estadísticas de las actas de la federación, pero no la convocatoria, el once ni el directo. Podrás conectar un Excel cuando quieras desde Ajustes.</p>`
      : field('Enlace del Google Sheet', `<input id="addLink" value="${esc(a.link)}" placeholder="https://docs.google.com/spreadsheets/d/…" autocapitalize="off" autocorrect="off">`)}
    ${a.mode === 'none' ? '' : `${field('Duración de cada parte', `<select id="addHalf">${[25, 30, 35, 40, 45].map(n => `<option value="${n}" ${a.half === n ? 'selected' : ''}>${n} minutos</option>`).join('')}</select>`)}
    ${field('Capitanas', `<select id="addCap"><option value="jer" ${a.capMode === 'jer' ? 'selected' : ''}>Por jerarquía</option><option value="rot" ${a.capMode === 'rot' ? 'selected' : ''}>Rotatorio</option></select>`)}
    <p class="muted small">La lista de capitanas se elige luego en Ajustes, cuando ya esté la plantilla.</p>`}
    ${a.msg ? `<div class="banner ${a.err ? 'err' : ''}">${esc(a.msg)}</div>` : ''}
    <button class="btn primary wide big" data-act="addTeamGo" ${a.busy ? 'disabled' : ''}>${a.busy ? ballSpin() + (a.convert ? ' Conectando…' : ' Añadiendo…') : a.convert ? 'Conectar el Excel' : 'Añadir equipo'}</button></div>`;
}
async function addTeamGo() {
  const a = UI.addT; if (!a || !a.sel || a.busy) return;
  if (!ready()) return signIn('');
  a.half = +($('#addHalf') || {}).value || a.half || 45; a.capMode = ($('#addCap') || {}).value || a.capMode;
  if (a.mode === 'link') a.link = str(($('#addLink') || {}).value);
  a.busy = true; a.err = false; a.msg = ''; render();
  const cfg = a.sel;
  try {
    // 1) la hoja de la app es donde se apuntan los equipos (para que la tarea de GitHub prepare sus datos)
    if (!appSid()) throw { message: 'Conecta primero la hoja de la app en Ajustes › App.' };
    await setAvisosKeyApp('ffcv_sync:' + cfg.team, new Date().toISOString());
    // 2) el Excel (o ninguno)
    let newId, title0;
    if (a.mode === 'none') {
      newId = 'ffcv:' + cfg.team; title0 = `${title(cfg.name)} · ${cfg.comp}`;
      const st0 = { sid: newId, sheetTitle: title0, legacy: false, ffcv: cfg, half: a.half, capMode: a.capMode, captains: [] }; await saveTeamRow(newId, st0);
      UI.addT = null; activateProfile(newId, { settings: st0 }, false, 'Cargando el equipo…');
      return;
    }
    if (a.mode === 'link') {
      const m = a.link.match(/\/d\/([a-zA-Z0-9_-]+)/); newId = m ? m[1] : (/^[a-zA-Z0-9_-]{20,}$/.test(a.link) ? a.link : '');
      if (!newId) throw { message: 'Eso no parece un enlace de Google Sheets.' };
      const p = await call('get_spreadsheet', { sid: newId }, { read: true }); title0 = p.properties.title;
    } else {
      title0 = `${cfg.name.replace(/'/g, '')} · ${cfg.comp} · ${cfg.grupo}`.replace(/\s+/g, ' ');
      const r = await fetch('https://sheets.googleapis.com/v4/spreadsheets', { method: 'POST', headers: { Authorization: 'Bearer ' + AUTH.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ properties: { title: title0, locale: 'es_ES', timeZone: 'Europe/Madrid' } }) });
      if (!r.ok) throw { message: 'Google no ha dejado crear el Excel (' + r.status + ').' };
      newId = (await r.json()).spreadsheetId;
    }
    const tpl = await templateRef();
    const done = () => { UI.addT = null; };
    const st1 = { sid: newId, sheetTitle: title0, legacy: false, ffcv: cfg, half: a.half, capMode: a.capMode, captains: [] }; await saveTeamRow(newId, st1); if (a.convert) await removeTeamRow(a.convert).catch(() => {});
    const go = () => { done(); activateProfile(newId, { settings: { ...st1, build: a.mode === 'new' ? tpl : null } }, !!a.convert && a.convert === sid()); };
    if (a.convert) go(); else guardSwitch(go);
    a.busy = false;
  } catch (e) { a.busy = false; a.err = true; a.msg = e.message || errText(e); render(); }
}
// Hoja modelo para los Excel nuevos: la pestaña oculta «PLANTILLA» del Excel principal (vacía).
// Si no estuviera, la última jornada, que se vacía igualmente al copiarla.
async function templateRef() {
  const main = appSid(); if (!main) return null;
  try { const meta = await call('get_spreadsheet', { sid: main }, { read: true }); const p = meta.sheets.map(x => x.properties).find(x => x.title === 'PLANTILLA'); if (p) return { sid: main, sheetId: p.sheetId, title: p.title }; } catch (e) {}
  return null;
}
const shortRival = n => up(str(n).replace(/'[^']*'/g, '').replace(/^((?:[A-Z]{1,4}\.)+\s*)+/i, '').replace(/\s+/g, ' ').replace(/`/g, "'").trim()).slice(0, 26);
// Crea las hojas de jornada del Excel nuevo cuando ya están los datos de la federación
async function buildTeamExcel(manual = false) {
  const b = S.settings.build; if (!b || UI.building) return;
  if (!FFCV_SNAP || !FFCV_SNAP.cal || !FFCV_SNAP.cal.length) { await loadFfcv(); }
  if (!FFCV_SNAP || !FFCV_SNAP.cal || !FFCV_SNAP.cal.length) { UI.buildMsg = 'Esperando los datos de la federación de este equipo. Se preparan solos en unos minutos (puedes cerrar la app).'; if (manual) showToast('Todavía no están. Prueba en unos minutos.'); render(); return; }
  if (!b.sid) { UI.buildMsg = 'No encuentro el Excel del juvenil para copiar el formato.'; render(); return; }
  UI.building = true; UI.buildMsg = 'Creando las hojas del Excel…'; render();
  try {
    const me = sid(); const cfg = ffcvCfg();
    const cal = FFCV_SNAP.cal.filter(x => !/descansa/i.test(x[3] + ' ' + x[4])).sort((x, y) => x[0] - y[0]);
    const team = FFCV_SNAP.teams.find(t => t.cod === cfg.team);
    const players = (team ? team.pl : []).map(p => ({ name: up(nameFmt(p[0])), d: str(p[1]) })).sort((x, y) => (+x.d || 999) - (+y.d || 999));
    // copiar la hoja modelo al Excel nuevo
    const cp = await gfetch(`${b.sid}/sheets/${b.sheetId}:copyTo`, { method: 'POST', body: JSON.stringify({ destinationSpreadsheetId: me }) });
    const tplId = cp.sheetId, tplTitle = cp.title;
    let rows = (await call('get_values', { range: `${qs(tplTitle)}!A1:M140` }, { read: true })).values || [];
    let L = parseLayout(rows);
    const have = L.total - (L.hdr + 1), need = Math.max(players.length, 14);
    const req = [];
    if (need > have) req.push({ insertDimension: { range: { sheetId: tplId, dimension: 'ROWS', startIndex: L.total - 1, endIndex: L.total - 1 + need - have }, inheritFromBefore: true } });
    if (need < have) req.push({ deleteDimension: { range: { sheetId: tplId, dimension: 'ROWS', startIndex: L.hdr + 1 + need, endIndex: L.total } } });
    if (req.length) await call('update_spreadsheet', { requests: req });
    rows = (await call('get_values', { range: `${qs(tplTitle)}!A1:M140` }, { read: true })).values || []; L = parseLayout(rows);
    // todo en blanco (por si la hoja modelo tuviera datos) y las jugadoras de la federación
    await Promise.all(blankWrites(tplTitle, L).map(([r, v]) => writeVals(r, v)));
    await call('update_formulas', { range: `${qs(tplTitle)}!D11`, formulas: [[CIT_FORMULA]] });
    try { await call('update_spreadsheet', { requests: [...labelCells(tplId, L, {}), ...resultColorReqs(tplId, null)] }); } catch (e) {}
    const staff = ((team && team.staff) || []).slice(0, 2).map(n => up(nameFmt(n)));
    await call('update_values', { range: `${qs(tplTitle)}!A10:A11`, values: [[staff[0] || ''], [staff[1] || '']] });
    const block = Array.from({ length: L.total - (L.hdr + 1) }, (_, i) => { const p = players[i]; return [p ? p.name : '', p ? (+p.d || p.d) : '', false, false, '', '', '', '', false, '', '', '', false]; });
    await call('update_values', { range: `${qs(tplTitle)}!A${L.hdr + 2}:M${L.total}`, values: block });
    // nombre del rival en el bloque de sistemas y sistema propio vacío
    const tplRival = str((rows[4] || [])[0]);
    const rivRow = rows.findIndex((r, i) => i > L.total && str(r[7]) === tplRival && tplRival);
    const ourSys = rows.findIndex((r, i) => i > L.total && /^\d/.test(str(r[7])));
    if (ourSys >= 0) await call('update_values', { range: `${qs(tplTitle)}!H${ourSys + 1}`, values: [['']] });
    // una hoja por jornada
    const dup = cal.map((f, i) => ({ duplicateSheet: { sourceSheetId: tplId, insertSheetIndex: i, newSheetName: `${f[0]} - ${shortRival(isOurs(f[3]) ? f[4] : f[3])}` } }));
    const res = await call('update_spreadsheet', { requests: dup });
    const newSheets = (res.replies || []).map(r => r.duplicateSheet && r.duplicateSheet.properties).filter(Boolean);
    const data = [];
    newSheets.forEach((p, i) => {
      const f = cal[i]; const rival = up(isOurs(f[3]) ? f[4] : f[3]);
      data.push({ range: `${qs(p.title)}!A2`, values: [[`LIGA - JORNADA ${cal[i][0]}`]] }, { range: `${qs(p.title)}!A5`, values: [[rival]] }, { range: `${qs(p.title)}!A${L.hdr}`, values: [[up(cfg.name.replace(/'[^']*'/g, '')).trim()]] });
      if (rivRow >= 0) data.push({ range: `${qs(p.title)}!H${rivRow + 1}`, values: [[rival]] });
    });
    for (let i = 0; i < data.length; i += 80) await gfetch(`${me}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data: data.slice(i, i + 80) }) });
    // fuera la hoja modelo y la hoja en blanco del Excel nuevo
    const meta = await call('get_spreadsheet', {}, { read: true });
    const extra = meta.sheets.map(x => x.properties).filter(x => x.sheetId === tplId || (!/^\s*\d+\s*-/.test(x.title) && !['APP', 'FFCV', 'AVISOS'].includes(x.title)));
    if (extra.length) await call('update_spreadsheet', { requests: extra.map(x => ({ deleteSheet: { sheetId: x.sheetId } })) });
    // una hoja vacía «N - DESCANSO» en cada jornada sin partido, para que el salto de número se vea en el Excel
    const rests = FFCV_SNAP.cal.filter(x => /descansa/i.test(x[3] + ' ' + x[4])).map(x => x[0]);
    if (rests.length) {
      const meta2 = await call('get_spreadsheet', {}, { read: true });
      const js = meta2.sheets.map(x => x.properties).filter(x => /^\s*\d+\s*-/.test(x.title));
      const reqs = rests.map(n => ({ addSheet: { properties: { title: `${n} - DESCANSO`, index: js.filter(x => parseInt(x.title) < n).length + rests.filter(r => r < n).length, gridProperties: { rowCount: 10, columnCount: 6 } } } }));
      await call('update_spreadsheet', { requests: reqs });
      await gfetch(`${me}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data: rests.map(n => ({ range: `${qs(n + ' - DESCANSO')}!A2:A3`, values: [[`LIGA - JORNADA ${n}`], ['DESCANSO: esta jornada no jugamos']] })) }) });
    }
    S.settings.build = null; UI.buildMsg = ''; S.current = null; persist();
    showToast(`Excel creado: ${newSheets.length} jornadas y ${players.length} jugadoras de la federación.`);
    UI.building = false; withSplash(initAuth(), 'Abriendo el Excel nuevo…');
  } catch (e) { UI.building = false; UI.buildMsg = 'No se pudo crear el Excel: ' + (e.message || errText(e)); render(); }
}

// ===== VARIOS EXCEL (un equipo por Google Sheet) =====
// El equipo activo vive en S; los demás se guardan aparte en S.profiles[id] con sus jornadas, estadísticas y ajustes.
const PROFILE_KEYS = ['sheets', 'current', 'matches', 'extrasPool', 'stats'];
const PROFILE_SETTINGS = ['sid', 'sheetTitle', 'captains', 'capMode', 'half', 'legacy', 'ffcv', 'build', 'hasAvisos', 'hasFfcvTab', 'hasApp'];
function profileSnapshot() { const o = { settings: {} }; for (const k of PROFILE_KEYS) o[k] = S[k]; for (const k of PROFILE_SETTINGS) if (S.settings[k] !== undefined) o.settings[k] = S.settings[k]; return o; }
// Cómo se llama un equipo en la app: el nombre de la federación y su categoría (Juvenil, Amateur…)
function catOf(cfg) {
  const c = noacc(str(cfg && cfg.comp)).toLowerCase(); if (!c) return '';
  return /juvenil/.test(c) ? 'Juvenil' : /cadet/.test(c) ? 'Cadete' : /infantil/.test(c) ? 'Infantil' : /alevin/.test(c) ? 'Alevín' : /prebenjamin/.test(c) ? 'Prebenjamín' : /benjamin/.test(c) ? 'Benjamín' : /veteran/.test(c) ? 'Veteranas' : 'Amateur';
}
const teamName = st => (st && st.ffcv && st.ffcv.name) ? title(st.ffcv.name) : ((st && st.sheetTitle) || 'Equipo');
function teamsList() {
  const l = Object.entries(S.profiles || {}).map(([id, p]) => ({ id, title: teamName(p.settings), cat: catOf((p.settings || {}).ffcv), fed: /^ffcv:/.test(id) }));
  if (sid()) l.push({ id: sid(), title: teamName(S.settings), cat: catOf(S.settings.ffcv), active: true, fed: fedOnly() });
  return l.sort((a, b) => a.title.localeCompare(b.title, 'es'));
}
function activateProfile(id, fresh = null, dropCurrent = false, msg = null) {
  S.profiles = S.profiles || {};
  if (sid() && !dropCurrent) S.profiles[sid()] = profileSnapshot();
  const p = S.profiles[id] || fresh || { settings: { sid: id, legacy: false } };
  delete S.profiles[id];
  const d = defaultState();
  S.sheets = p.sheets || []; S.current = p.current ?? null; S.matches = p.matches || {}; S.extrasPool = p.extrasPool || []; S.stats = p.stats && p.stats.v === 3 ? p.stats : d.stats;
  for (const k of PROFILE_SETTINGS) delete S.settings[k];
  Object.assign(S.settings, { half: 45 }, p.settings || {}, { sid: id });
  Object.values(S.matches).forEach(migrateMatch);
  UI.sheet = null; UI.pickIn = null; UI.pickMove = null; UI.editSid = false; UI.err = {}; AV.loaded = false; AV.loading = false;
  FFCV_SNAP = null; loadFfcvCache();
  S.ui.tab = 'match'; S.ui.scoutCod = null; S.ui.home = S.settings.startView !== 'next';
  persist(); render(); withSplash(initAuth(), msg || (/^ffcv:/.test(id) ? 'Cargando el equipo…' : 'Cargando el Excel del equipo…'));
}
// Antes de cambiar de equipo: si hay jornadas sin guardar, pregunta
function guardSwitch(fn) {
  const dirty = Object.values(S.matches).filter(m => m.dirty);
  if (!dirty.length) return fn();
  UI.pendingSwitch = fn; openSheet({ type: 'unsaved', list: dirty.map(m => m.title) });
}
function teamsBlock() {
  const l = teamsList();
  const lock = `<svg viewBox="0 0 24 24" class="ic"><rect x="5" y="11" width="14" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>`;
  return `<div class="fld"><span>Equipo</span>
    ${l.length > 1 ? `<select class="teamsel">${l.map(t => `<option value="${esc(t.id)}" ${t.active ? 'selected' : ''}>${esc(t.title)}${t.cat ? ' · ' + esc(t.cat) : ''}${t.fed ? ' (sin Excel)' : ''}</option>`).join('')}</select>`
      : `<div class="locked">${lock}<b>${esc(teamName(S.settings))}${catOf(S.settings.ffcv) ? ' · ' + esc(catOf(S.settings.ffcv)) : ''}</b></div>`}</div>
    <div class="tlist"><div class="eyebrow">Equipos en la app</div>${l.map(t => `<div class="trow"><span><b>${esc(t.title)}${t.active ? ' <em>en uso</em>' : ''}</b><small>${[t.cat, t.fed ? 'Sin Excel · solo federación' : 'Con Excel'].filter(Boolean).join(' · ')}</small></span><button class="link danger small" data-act="askRemoveTeam" data-id="${esc(t.id)}">Quitar</button></div>`).join('')}</div>
    <div class="acts"><button class="btn" data-act="addTeam">+ Añadir otro equipo</button></div>`;
}

// ===== CAPITANAS POR TURNO Y ONCE SUGERIDO =====
// La lista de capitanas y el sistema son de cada equipo (Excel). El juvenil empieza con Inés-Claudia-Ángela rotatorio.
const captainsOrder = () => (Array.isArray(S.settings.captains) ? S.settings.captains.filter(Boolean) : []);
const capMode = () => S.settings.capMode || 'jer';
const nkey = x => noacc(up(x)).trim();
const statSums = () => S.sheets.map(x => S.stats.sums[x.id]).filter(Boolean);
// La que le toca por turno (si está convocada; si no, la siguiente). Devuelve { id, turnName, skipped }
function captainTurn(m) {
  const called = m.roster.filter(p => m.called[p.id]);
  const r = nextCaptain(statSums(), sheetShort(m.title).n, captainsOrder(), called.map(p => p.name), capMode());
  if (!r) return { id: null, turnName: captainsOrder()[0], skipped: true, none: true };
  const p = called.find(p => nkey(p.name) === r.key);
  const turnP = captainsOrder().find(x => nkey(x) === r.turn) || r.turn;
  return { id: p ? p.id : null, turnName: turnP, skipped: r.skipped };
}
// Pone sola a la capitana del turno mientras no la elijas tú a mano (solo antes de empezar el partido)
function autoCaptain(m) {
  if (!m || m.finalized || m.capManual || (m.clock && m.clock.phase !== 'pre') || !captainsOrder().length || (capMode() === 'rot' && !Object.keys(S.stats.sums).length)) return false;
  const t = captainTurn(m);
  if (t.id && m.captain !== t.id) { m.captain = t.id; return true; }
  if (!t.id && m.captain && !m.called[m.captain]) { m.captain = null; return true; }
  return false;
}
function captainLine(m) {
  const byId = rmap(m); const t = captainTurn(m); const c = m.captain && byId[m.captain] ? title(byId[m.captain].name) : '';
  if (m.capManual) return `<div class="capline"><i class="cap inl">C</i> <span>${c ? `<b>${esc(c)}</b> · elegida a mano` : 'Sin capitana'}</span> <button class="link small" data-act="capAuto">Volver al turno</button></div>`;
  if (!captainsOrder().length) return `<div class="capline"><i class="cap inl">C</i> <span>${c ? `<b>${esc(c)}</b>` : '<span class="muted">Sin capitana.</span>'}</span></div>`;
  if (!c) return `<div class="capline"><i class="cap inl">C</i> <span class="muted">Ninguna de las capitanas (${captainsOrder().map(x => esc(title(x))).join(', ')}) está convocada.</span></div>`;
  const why = capMode() === 'jer' ? (t.skipped ? 'capitana por jerarquía' : 'primera capitana') : 'le toca por turno';
  return `<div class="capline"><i class="cap inl">C</i> <span><b>${esc(c)}</b> · ${why}${t.skipped ? ` <span class="muted">(${esc(title(t.turnName))} no está convocada)</span>` : ''}</span></div>`;
}
// Estadística de posiciones de la temporada y sugerencias para cada hueco
const posStats = () => positionStats(statSums());
function slotInfo(ps, name, slot) {
  const o = ps[up(name)] || {}; const x = o[slot];
  const ab = POS_NAME[+slot] || slot;
  if (x) return `${ab}: ${x.min ? x.min + "'" : ''}${x.min ? ' · ' : ''}${x.games} partido${x.games > 1 ? 's' : ''}`;
  const eq = (SAME_POS_UI[+slot] || []).map(e => o[e]).filter(Boolean);
  if (eq.length) return `${ab} (otro lado): ${eq.reduce((a, b) => a + b.games, 0)} partido${eq.reduce((a, b) => a + b.games, 0) > 1 ? 's' : ''}`;
  const best = Object.entries(o).sort((a, b) => b[1].min - a[1].min || b[1].games - a[1].games)[0];
  return best ? `Suele jugar de ${POS_NAME[+best[0]] || best[0]}` : 'Sin datos de posición';
}
const SAME_POS_UI = { 4: [5], 5: [4], 6: [8], 8: [6] };
function slotCandidates(m, slot, ids) {
  const ps = posStats(); const byId = rmap(m);
  return ids.map(id => ({ id, sc: slotScore(ps, up(byId[id].name), +slot) })).sort((a, b) => b.sc - a.sc).map(x => x.id);
}
function plistInfo(m, ids, act, slot) {
  const byId = rmap(m); const ps = posStats();
  return `<div class="plist">${ids.map(id => byId[id]).filter(Boolean).map(p => { const sc = slotScore(ps, up(p.name), +slot);
    return `<button data-act="${act}" data-id="${esc(p.id)}" class="${sc > 0 ? 'sug' : ''}"><span class="disc">${esc(p.dorsal)}</span><span class="pi"><b>${esc(title(p.name))}</b><small>${esc(slotInfo(ps, p.name, slot))}</small></span></button>`; }).join('')}</div>`;
}

// ===== HOJA INFERIOR (diálogos) =====
function openSheet(s) { UI.sheet = s; renderSheet(); }
function closeSheet() { UI.sheet = null; renderSheet(); }
function minuteField(s) {
  return `<div class="minrow"><button class="btn ghost" data-act="minDec" aria-label="Restar minuto">−</button>
    <label class="minbox"><span>Minuto</span><input type="number" inputmode="numeric" data-sbind="min" value="${esc(s.min)}"></label>
    <button class="btn ghost" data-act="minInc" aria-label="Sumar minuto">+</button>
    <div class="seg mini">${[1, 2].map(h => `<button class="${s.half === h ? 'on' : ''}" data-act="half" data-v="${h}">${h}ª</button>`).join('')}</div></div>`;
}
function plist(m, ids, act, extra = '') {
  const byId = rmap(m);
  return `<div class="plist">${ids.map(id => byId[id]).filter(Boolean).map(p => `<button data-act="${act}" data-id="${esc(p.id)}"><span class="disc">${esc(p.dorsal)}</span>${esc(title(p.name))}</button>`).join('')}${extra}</div>`;
}
// Elegir mes del calendario: los meses de la temporada, con sus partidos
function renderCalMonths(root) {
  const it = calItems(); if (!it.length) { UI.sheet = null; return; }
  root.classList.add('open');
  const a = new Date(it[0].d.getFullYear(), it[0].d.getMonth(), 1), b = it[it.length - 1].d; const months = [];
  for (let d = new Date(a); d <= b; d.setMonth(d.getMonth() + 1)) months.push(new Date(d));
  const cur = S.ui.calMonth || calStartMonth(), now = ymKey(new Date());
  const body = `<div class="mgrid">${months.map(d => { const k = ymKey(d); const g = it.filter(x => ymKey(x.d) === k);
    const games = g.filter(x => !x.rest).length, rest = g.some(x => x.rest);
    return `<button class="mcell ${k === cur ? 'on' : ''} ${k === now ? 'now' : ''}" data-act="calSetMonth" data-v="${k}"><b>${MESES[d.getMonth()].slice(0, 3)}</b><small>${d.getFullYear()}</small><em>${games ? `${games} partido${games > 1 ? 's' : ''}` : '—'}</em>${rest ? '<em>+ descanso</em>' : ''}</button>`; }).join('')}</div>`;
  root.innerHTML = `<div class="scrim" data-act="close"></div><div class="panel" role="dialog" aria-modal="true"><div class="grab"></div><div class="ph"><h3>Elegir mes</h3><button class="x" data-act="close" aria-label="Cerrar">×</button></div><div class="pb">${body}</div></div>`;
}
// Ficha de un día con partido en el calendario
function renderCalDay(root, s) {
  const x = calItems().find(i => i.n === +s.n); if (!x) { UI.sheet = null; root.innerHTML = ''; root.classList.remove('open'); return; }
  root.classList.add('open');
  const fecha = `${['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][x.d.getDay()]} ${x.d.getDate()} de ${MESES[x.d.getMonth()]}`;
  const r = x.final ? (x.final[0] > x.final[1] ? 'w' : x.final[0] === x.final[1] ? 'd' : 'l') : '';
  const body = `<div class="cdhead">${crestHtml(x.rival, 'big')}<div><b>${esc(title(x.rival))}</b><span class="cdha"><i class="ha ${x.home ? 'h' : 'a'}">${x.home ? IC.home : IC.plane}</i>${x.home ? 'En casa' : 'Fuera'}</span></div>${x.final ? `<em class="cdres ${r}">${haScore(x.final, x.home)}</em>` : ''}</div>
    <dl class="cdinfo"><div><dt>Fecha</dt><dd>${esc(fecha)}</dd></div>${x.hora ? `<div><dt>Hora</dt><dd>${esc(x.hora)}${x.final ? '' : ` · citación ${esc(citOf(x.hora))}`}</dd></div>` : ''}${x.campo ? `<div><dt>Campo</dt><dd>${esc(title(lugarFmt(x.campo)))}</dd></div>` : ''}</dl>
    ${x.sh ? `<button class="btn primary wide" data-act="calOpenJ" data-id="${x.sh.id}">${IC.match} Abrir la jornada en Partido</button>` : fedOnly() ? '' : '<p class="muted small">Esta jornada no tiene hoja en el Excel.</p>'}
    ${(teamByName(x.rival) || [])[1] ? `<button class="btn ${x.sh ? 'ghost' : 'primary'} wide" data-act="calRival" data-v="${esc(teamByName(x.rival)[1])}">${IC.table} Ver ficha de ${esc(title(x.rival))}</button>` : ''}`;
  root.innerHTML = `<div class="scrim" data-act="close"></div><div class="panel" role="dialog" aria-modal="true"><div class="grab"></div><div class="ph"><h3>Jornada ${x.n}</h3><button class="x" data-act="close" aria-label="Cerrar">×</button></div><div class="pb">${body}</div></div>`;
}
function renderSheet() {
  const root = $('#sheet'); if (!root) return;
  const s = UI.sheet; const m = cur();
  if (s && s.type === 'calday') return renderCalDay(root, s);
  if (s && s.type === 'calmonth') return renderCalMonths(root);
  if (s && s.type === 'fplayer') return renderFPlayer(root, s);
  if (s && s.type === 'teampick') {
    root.classList.add('open');
    const body = `<div class="tpick">${teamsList().sort((a, b) => a.title.localeCompare(b.title, 'es') || (a.cat || '').localeCompare(b.cat || '', 'es')).map(t => `<button class="tprow ${t.active ? 'on' : ''}" data-act="teamPickGo" data-id="${esc(t.id)}"><span><b>${esc(t.title)}</b>${t.cat ? `<span class="tcat">${esc(t.cat)}</span>` : ''}<small>${t.fed ? 'Sin Excel · solo federación' : 'Con Excel'}</small></span>${t.active ? `<i class="tpok">${IC.check2}</i>` : ''}</button>`).join('')}</div>`;
    root.innerHTML = `<div class="scrim" data-act="close"></div><div class="panel" role="dialog" aria-modal="true"><div class="grab"></div><div class="ph"><h3>Equipo</h3><button class="x" data-act="close" aria-label="Cerrar">×</button></div><div class="pb">${body}</div></div>`;
    return;
  }
  if (!s || !m) { root.innerHTML = ''; root.classList.remove('open'); return; }
  root.classList.add('open');
  const byId = rmap(m); const comp = compute(m, H());
  const onField = Object.values(comp.field);
  let h = '', body = '';
  const n = id => (id && byId[id] ? esc(title(byId[id].name)) : '');
  switch (s.type) {
    case 'slot': {
      const id = m.lineup[s.slot]; const placed = new Set(Object.values(m.lineup));
      const free = m.roster.filter(p => m.called[p.id] && !placed.has(p.id)).map(p => p.id);
      h = id ? `${n(id)} · hueco ${s.slot}` : `Hueco ${s.slot}`;
      body = (id ? `<div class="acts"><button class="btn ${m.captain === id ? 'on' : ''}" data-act="setCap" data-id="${esc(id)}">${IC.star} ${m.captain === id ? 'Es la capitana' : 'Hacer capitana'}</button><button class="btn" data-act="unslot">Quitar del once</button></div><h4 class="h4">Cambiar por</h4>` : '<h4 class="h4">¿Quién juega aquí?</h4>')
        + (free.length ? plistInfo(m, slotCandidates(m, s.slot, free), 'pickSlot', s.slot) + '<p class="muted small">Ordenadas por lo que han jugado en esta posición esta temporada.</p>' : '<p class="muted small">No quedan convocadas libres.</p>');
      break;
    }
    case 'enter': {
      const bench = m.roster.filter(p => m.called[p.id] && !onField.includes(p.id) && !comp.P[p.id].expelled).map(p => p.id);
      h = `Hueco ${s.slot} libre · ¿quién entra?`;
      body = (m.clock.phase === 'pre' ? '' : minuteField(s)) + (bench.length ? plist(m, bench, 'enterPick') : '<p class="muted small">No hay nadie disponible en el banquillo.</p>');
      break;
    }
    case 'bench': {
      const c = comp.P[s.pid];
      h = `${n(s.pid)} <small>en el banquillo${c ? ' · ' + c.min + "' jugados" : ''}</small>`;
      body = `<div class="acts grid">
        ${c && !c.expelled ? `<button class="btn primary" data-act="benchEnter">${IC.sub} Entrar al campo</button>` : ''}
        <button class="btn" data-act="cardFrom" data-v="Y">${IC.card('Y')} Amarilla</button>
        <button class="btn" data-act="cardFrom" data-v="R">${IC.card('R')} Roja</button>
        <button class="btn ${m.captain === s.pid ? 'on' : ''}" data-act="setCap" data-id="${esc(s.pid)}">${IC.star} Capitana</button></div>
        <p class="muted small">Las tarjetas en el banquillo cuentan igual en el Excel. Con roja ya no puede entrar.</p>`;
      break;
    }
    case 'player': {
      const c = comp.P[s.pid];
      h = `${n(s.pid)} <small>${c ? c.min + "' jugados" : ''}</small>`;
      body = `<div class="acts grid">
        <button class="btn goal" data-act="goalFrom">${IC.ball} Gol</button>
        <button class="btn" data-act="cardFrom" data-v="Y">${IC.card('Y')} Amarilla</button>
        <button class="btn" data-act="cardFrom" data-v="R">${IC.card('R')} Roja</button>
        <button class="btn" data-act="subFrom">${IC.sub} Cambio</button>
        <button class="btn" data-act="outFrom">${IC.sub} Sale sin cambio</button>
        <button class="btn" data-act="moveFrom">${IC.move} Cambiar posición</button>
        <button class="btn" data-act="ogFrom">${IC.ball} Gol en propia</button>
        <button class="btn ${m.captain === s.pid ? 'on' : ''}" data-act="setCap" data-id="${esc(s.pid)}">${IC.star} Capitana</button></div>`;
      break;
    }
    case 'goal': {
      if (s.step === 'scorer') { h = '¿Quién ha marcado?'; body = plist(m, onField, 'gScorer', `<button data-act="gScorer" data-id=""><span class="disc">PP</span>Gol en propia puerta rival</button>`); }
      else if (s.step === 'assist') { h = `Gol de ${n(s.scorer) || 'propia rival'} · ¿asistencia?`; body = `<div class="plist"><button data-act="gAssist" data-id="" class="none">Sin asistencia</button></div>` + plist(m, onField.filter(i => i !== s.scorer), 'gAssist'); }
      else { h = `Gol de ${n(s.scorer) || 'propia rival'}${s.assist ? ' · asist. ' + n(s.assist) : ''}`;
        body = minuteField(s) + `<label class="fld"><span>Cómo fue (opcional)</span><input data-sbind="desc" value="${esc(s.desc || '')}" placeholder="falta lejana, córner, contra…"></label><button class="btn primary wide" data-act="gSave">Apuntar gol</button>`; }
      break;
    }
    case 'rgoalEdit': {
      h = `Gol rival apuntado · ${fmtMin(s.min, s.half, H())}'`;
      const known = m.rival.players.filter(p => str(p.dorsal));
      body = `<p class="muted small">Ya está guardado con el minuto del directo. Si quieres, añade quién lo marcó; si no, cierra.</p>
        <label class="fld"><span>Dorsal de la goleadora (opcional)</span><input data-sbind="dorsal" inputmode="numeric" value="${esc(s.dorsal || '')}" placeholder="No lo sé"></label>
        ${known.length ? `<div class="chips">${known.map(p => `<button class="chip ${str(s.dorsal) === str(p.dorsal) ? 'on' : ''}" data-act="rgDorsal" data-v="${esc(p.dorsal)}">${esc(p.dorsal)} ${esc(title(p.name))}</button>`).join('')}</div>` : ''}
        <div class="chips"><button class="chip ${s.og ? 'on' : ''}" data-act="rgOgToggle">Fue en propia nuestra</button></div>
        ${s.og !== undefined && s.og !== null ? plist(m, onField, 'rgOg') + (s.og ? `<p class="small">En propia de <b>${n(s.og)}</b></p>` : '') : ''}
        ${minuteField(s)}<label class="fld"><span>Cómo fue (opcional)</span><input data-sbind="desc" value="${esc(s.desc || '')}" placeholder="balón largo, córner…"></label>
        <div class="acts"><button class="btn primary" data-act="rgeSave">Guardar detalles</button><button class="btn danger" data-act="rgeDel">Borrar gol</button></div>`;
      break;
    }
    case 'rgoal': {
      h = 'Gol del rival';
      const known = m.rival.players.filter(p => str(p.dorsal));
      body = `<label class="fld"><span>Dorsal de la goleadora</span><input data-sbind="dorsal" inputmode="numeric" value="${esc(s.dorsal || '')}" placeholder="Nº"></label>
        ${known.length ? `<div class="chips">${known.map(p => `<button class="chip ${str(s.dorsal) === str(p.dorsal) ? 'on' : ''}" data-act="rgDorsal" data-v="${esc(p.dorsal)}">${esc(p.dorsal)} ${esc(title(p.name))}</button>`).join('')}</div>` : ''}
        <div class="chips"><button class="chip ${s.og ? 'on' : ''}" data-act="rgOgToggle">Fue en propia nuestra</button></div>
        ${s.og !== undefined && s.og !== null ? plist(m, onField, 'rgOg') + (s.og ? `<p class="small">En propia de <b>${n(s.og)}</b></p>` : '') : ''}
        ${minuteField(s)}<label class="fld"><span>Cómo fue (opcional)</span><input data-sbind="desc" value="${esc(s.desc || '')}" placeholder="balón largo, despeje…"></label>
        <button class="btn primary wide" data-act="rgSave">Apuntar gol rival</button>`;
      break;
    }
    case 'rcard': {
      h = 'Tarjeta a una rival';
      const known = m.rival.players.filter(p => str(p.dorsal));
      body = `<div class="seg">${[['Y', 'Amarilla'], ['R', 'Roja']].map(([c, l]) => `<button class="${s.color === c ? 'on' : ''}" data-act="rcColor" data-v="${c}">${IC.card(c)} ${l}</button>`).join('')}</div>
        <label class="fld"><span>Dorsal</span><input data-sbind="dorsal" inputmode="numeric" value="${esc(s.dorsal || '')}" placeholder="Nº"></label>
        ${known.length ? `<div class="chips">${known.map(p => `<button class="chip ${str(s.dorsal) === str(p.dorsal) ? 'on' : ''}" data-act="rgDorsal" data-v="${esc(p.dorsal)}">${esc(p.dorsal)} ${esc(title(p.name))}</button>`).join('')}</div>` : ''}
        ${minuteField(s)}<button class="btn primary wide" data-act="rcSave">Apuntar tarjeta</button>`;
      break;
    }
    case 'card': { h = `${s.color === 'Y' ? 'Amarilla' : 'Roja'} a ${n(s.pid)}`; body = minuteField(s) + `<button class="btn primary wide" data-act="cSave">Apuntar tarjeta</button>`; break; }
    case 'sub': {
      if (!s.in) { const bench = m.roster.filter(p => m.called[p.id] && !onField.includes(p.id) && !comp.P[p.id].expelled).map(p => p.id);
        h = `Sale ${n(s.out)} · ¿quién entra?`; body = bench.length ? plist(m, bench, 'subIn') : '<p class="muted small">No quedan suplentes disponibles.</p>'; }
      else if (!s.out) { h = `Entra ${n(s.in)} · ¿quién sale?`; body = plist(m, onField, 'subOut'); }
      else { h = `Entra ${n(s.in)} · sale ${n(s.out)}`; body = minuteField(s) + `<button class="btn primary wide" data-act="subSave">Hacer el cambio</button>`; }
      break;
    }
    case 'move': {
      const F = FORMATIONS[m.formation];
      h = `¿A qué posición pasa ${n(s.pid)}?`;
      body = `<div class="slotgrid">${Object.keys(F).sort((a, b) => a - b).map(sl => { const who = comp.field[sl];
        return `<button class="${String(s.slot) === sl ? 'on' : ''} ${who === s.pid ? 'self' : ''}" data-act="mvSlot" data-v="${sl}"><b>${sl}</b><small>${who ? esc(short(byId[who]?.name || '')) : 'libre'}</small></button>`; }).join('')}</div>
        <p class="muted small">Si el hueco está ocupado, se intercambian las dos.</p>${s.slot ? minuteField(s) + '<button class="btn primary wide" data-act="mvSave">Apuntar cambio de posición</button>' : ''}`;
      break;
    }
    case 'event': {
      const e = m.events.find(x => x.id === s.eid); if (!e) { closeSheet(); return; }
      h = eventText(e, byId); body = minuteField(s) + `<label class="fld"><span>Nota</span><input data-sbind="desc" value="${esc(s.desc || '')}"></label>
        <div class="acts"><button class="btn primary" data-act="evSave">Guardar</button><button class="btn danger" data-act="evDel">Borrar</button></div>`;
      break;
    }
    case 'adjust': { h = 'Ajustar el reloj'; body = `<p class="muted small">Si se te olvidó darle al empezar, pon el minuto por el que va el partido.</p>${minuteField(s)}<button class="btn primary wide" data-act="adjSave">Ajustar</button>`; break; }
    case 'form': { h = 'Cambiar de sistema'; body = formationChips(m) + '<p class="muted small">Las jugadoras mantienen su número de posición.</p>'; break; }
    case 'unsaved': {
      h = 'Hay cambios sin guardar';
      body = `<p>Tienes cambios sin guardar en el Excel en ${s.list.map(t => `<b>${esc(t)}</b>`).join(', ')}.</p>
        <div class="acts col"><button class="btn primary" data-act="unsavedSave">Guardar y continuar</button><button class="btn" data-act="unsavedSkip">${s.ctx === 'home' ? 'Salir sin guardar' : 'Cambiar sin guardar'}</button><button class="btn ghost" data-act="unsavedBack">Volver atrás</button></div>
        <p class="muted small">${s.ctx === 'home' ? 'Si sales sin guardar, lo apuntado se queda en el móvil y podrás guardarlo al volver a la jornada.' : 'Si cambias sin guardar, los cambios se quedan apuntados en el móvil para cuando vuelvas a este equipo.'}</p>`;
      break;
    }
    case 'confirm': { h = s.title; body = `<p>${s.text}</p><div class="acts"><button class="btn danger" data-act="${s.act}">${s.ok}</button><button class="btn" data-act="close">Cancelar</button></div>`; break; }
    case 'pdetail': {
      const A = aggregate(S.sheets.map(x => S.stats.sums[x.id]).filter(Boolean)); const p = A.players.find(x => x.key === s.key); if (!p) { closeSheet(); return; }
      h = `${esc(title(p.name))} <small>#${esc(p.dorsal)}</small>`;
      const avg = v => (p.pj ? (v / p.pj).toLocaleString('es-ES', { maximumFractionDigits: 2, minimumFractionDigits: v ? 1 : 0 }) : '—');
      body = `<div class="tiles small">${[['Min', p.min], ['Goles', p.g], ['Asist.', p.a], ['MVP', p.mvp]].map(([l, v]) => `<div class="tile"><small>${l}</small><b>${v}</b></div>`).join('')}</div>
        <div class="tiles small two">${[['Goles por partido', avg(p.g)], ['Tarjetas por partido', avg((p.ta || 0) + (p.tr || 0))]].map(([l, v]) => `<div class="tile"><small>${l}</small><b>${v}</b></div>`).join('')}</div>
        <p class="muted small">Media sobre ${p.pj === 1 ? '1 partido jugado' : p.pj + ' partidos jugados'}.</p>
        ${posBars(p.key)}
        <div class="eyebrow">Por jornada</div>${playerGames(p, A)}`;
      break;
    }
  }
  root.innerHTML = `<div class="scrim" data-act="close"></div><div class="panel" role="dialog" aria-modal="true"><div class="grab"></div><div class="ph"><h3>${h}</h3><button class="x" data-act="close" aria-label="Cerrar">×</button></div><div class="pb">${body}</div></div>`;
}

// ===== ACCIONES =====
function setPath(obj, path, val) { const ks = path.split('.'); let o = obj; for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]]; o[ks[ks.length - 1]] = val; }
const ACT = {
  noop() {},
  calToggle() { if (S.ui.tab === 'cal') S.ui.tab = S.ui.prevTab || 'match'; else { if (S.ui.tab !== 'cal') S.ui.prevTab = S.ui.tab; S.ui.tab = 'cal'; S.ui.calMonth = calStartMonth(); } persist(); render(); window.scrollTo(0, 0); },
  clasToggle() { if (S.ui.tab === 'clas') S.ui.tab = S.ui.prevTab || 'match'; else { if (!['cal', 'clas'].includes(S.ui.tab)) S.ui.prevTab = S.ui.tab; S.ui.tab = 'clas'; S.ui.clasTeam = null; } persist(); render(); window.scrollTo(0, 0); },
  actaOpen(el) { navPush(); S.ui.acta = el.dataset.v; S.ui.clasTeam = null; persist(); render(); window.scrollTo(0, 0); },
  actaBack() { ACT.navBack(); },
  teamCal() { navPush(); S.ui.clasCal = true; persist(); render(); window.scrollTo(0, 0); },
  navBack() { const st = S.ui.nav || []; const p = st.pop() || { a: null, t: null, y: 0 }; S.ui.nav = st; S.ui.acta = p.a; S.ui.clasTeam = p.t; S.ui.clasCal = !!p.k; persist(); render(); window.scrollTo(0, p.y || 0); },
  navHome() { S.ui.nav = []; S.ui.acta = null; S.ui.clasTeam = null; S.ui.clasCal = false; persist(); render(); window.scrollTo(0, 0); },
  fplayer(el) { openSheet({ type: 'fplayer', a: el.dataset.a, s: el.dataset.s, p: el.dataset.p, season: !!el.dataset.season }); },
  fplayerFull(el) { const key = el.dataset.key; closeSheet(); S.ui.tab = 'stats'; S.ui.stab = 'jugadoras'; persist(); render(); window.scrollTo(0, 0); openSheet({ type: 'pdetail', key }); },
  clasView(el) { S.ui.clasView = el.dataset.v; persist(); render(); },
  resJ(el) { S.ui.resJ = +el.dataset.v; persist(); render(); },
  clasMode(el) { S.ui.clasMode = el.dataset.v; persist(); render(); },
  clasSort(el) { const k = el.dataset.k; if (S.ui.clasSort === k) S.ui.clasDir = -(S.ui.clasDir || 1); else { S.ui.clasSort = k; S.ui.clasDir = 1; } persist(); render(); },
  clasTeam(el) { if (!el.dataset.v) return; if (S.ui.tab === 'clas') navPush(); else S.ui.nav = []; S.ui.acta = null; S.ui.clasCal = false; S.ui.clasTeam = el.dataset.v; S.ui.tab = 'clas'; persist(); render(); window.scrollTo(0, 0); },
  clasBack() { ACT.navBack(); },
  goHome() {
    const go = () => { S.ui.home = true; S.ui.stepsOpen = false; UI.sync = null; persist(); render(); window.scrollTo(0, 0); };
    const m = cur(); if (!m || !m.dirty) return go();
    UI.pendingSwitch = go; UI.pendingCtx = 'home'; openSheet({ type: 'unsaved', list: [m.title], ctx: 'home' });
  },
  setTab(el) { S.ui.setTab = el.dataset.v; persist(); render(); window.scrollTo(0, 0); },
  startView(el) { S.settings.startView = el.dataset.v; persist(); render(); },
  calPickMonth() { openSheet({ type: 'calmonth' }); },
  calSetMonth(el) { S.ui.calMonth = el.dataset.v; UI.sheet = null; persist(); renderSheet(); render(); },
  calRival(el) { UI.sheet = null; renderSheet(); S.ui.nav = []; S.ui.clasCal = false; S.ui.tab = 'clas'; S.ui.clasTeam = el.dataset.v; persist(); render(); window.scrollTo(0, 0); },
  fedSort(el) { const k = el.dataset.k; if (S.ui.fedSort === k) S.ui.fedDir = -(S.ui.fedDir || 1); else { S.ui.fedSort = k; S.ui.fedDir = 1; } persist(); render(); },
  fedConnect() { UI.addT = { q: '', sel: S.settings.ffcv, mode: 'new', link: '', busy: false, msg: '', half: 45, capMode: 'jer', convert: sid() }; render(); window.scrollTo(0, 0); },
  calDay(el) { openSheet({ type: 'calday', n: +el.dataset.n }); },
  calOpenJ(el) { UI.sheet = null; renderSheet(); S.ui.tab = 'match'; S.ui.home = false; UI.unlocked = {}; UI.editStats = {}; UI.rpEdit = null; S.ui.railOpen = false; UI.sync = null; openMatch(el.dataset.id); window.scrollTo(0, 0); },
  calRefresh() { fedRefresh(); },
  async ghSave() {
    const v = str(($('#ghInput') || {}).value).trim(); if (!v) return;
    UI.ghMsg = 'Comprobando la clave…'; UI.ghOk = false; render();
    if (!(await ghCheck(v))) { UI.ghMsg = 'GitHub no acepta esa clave. Revisa que sea del repositorio apolo_stats y tenga «Actions: Read and write».'; return render(); }
    try { await setAvisosKeyApp('gh_token', v); } catch (e) { UI.ghMsg = 'No se pudo guardar en la hoja: ' + errText(e); return render(); }
    S.ghToken = v; AV.cfg.gh_token = v; persist(); UI.ghEdit = false; UI.ghMsg = 'Guardada. Ya puedes usar ↻ para actualizar al momento.'; UI.ghOk = true; render();
  },
  async ghTest() { UI.ghMsg = 'Comprobando…'; UI.ghOk = false; render(); const ok = await ghCheck(ghTok()); UI.ghOk = ok; UI.ghMsg = ok ? 'La clave funciona.' : 'GitHub ya no acepta esta clave (puede haber caducado). Pon una nueva.'; render(); },
  ghEdit() { UI.ghEdit = true; UI.ghMsg = ''; render(); },
  ghCancel() { UI.ghEdit = false; UI.ghMsg = ''; render(); },
  calMove(el) { const [y, mo] = (S.ui.calMonth || calStartMonth()).split('-').map(Number); const d = new Date(y, mo - 1 + (+el.dataset.v), 1); S.ui.calMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; persist(); render(); },
  tab(el) { if (el.dataset.st) S.ui.setTab = el.dataset.st; if (el.dataset.v === 'clas') { S.ui.clasTeam = null; S.ui.acta = null; S.ui.nav = []; S.ui.clasCal = false; } S.ui.tab = el.dataset.v; persist(); render(); window.scrollTo(0, 0); if (S.ui.tab === 'stats' && ready() && Object.keys(S.stats.sums).length < S.sheets.length) loadStats(); },
  step(el) { S.ui.step = el.dataset.v; S.ui.stepsOpen = false; persist(); render(); window.scrollTo(0, 0); },
  stepGo(el) { const i = STEPS.findIndex(([k]) => k === S.ui.step) + +el.dataset.v; if (i < 0 || i >= STEPS.length) return; S.ui.step = STEPS[i][0]; S.ui.stepsOpen = false; persist(); render(); window.scrollTo(0, 0); },
  stepsToggle() { S.ui.stepsOpen = !S.ui.stepsOpen; persist(); render(); },
  stab(el) { S.ui.stab = el.dataset.v; persist(); render(); },
  openJ(el) { if (el.dataset.go) { S.ui.tab = "match"; } S.ui.home = false; UI.unlocked = {}; UI.editStats = {}; UI.rpEdit = null; S.ui.railOpen = false; UI.sync = null; openMatch(el.dataset.id); window.scrollTo(0, 0); },
  railToggle() { S.ui.railOpen = !S.ui.railOpen; persist(); render(); if (S.ui.railOpen) { const c = document.getElementById('j' + S.current); if (c) c.scrollIntoView({ inline: 'center', block: 'nearest' }); } },
  reloadJ() { openMatch(S.current, { reload: true }); },
  askReload() { openSheet({ type: 'confirm', title: 'Volver a cargar desde el Excel', text: 'Se perderá lo que hayas apuntado en este móvil para esta jornada y no esté guardado.', ok: 'Cargar desde el Excel', act: 'doReload' }); },
  doReload() { closeSheet(); openMatch(S.current, { reload: true }); },
  askWipe() { openSheet({ type: 'confirm', title: 'Borrar datos del móvil', text: 'Se borran los partidos de este equipo apuntados en el móvil. Lo que ya está en el Excel no se toca, ni los otros equipos.', ok: 'Borrar', act: 'doWipe' }); },
  doWipe() { const keep = S.settings, prof = S.profiles; S = defaultState(); S.settings = keep; S.profiles = prof; S.sheets = []; closeSheet(); persist(); render(); if (ready()) initAuth(); },
  save() { const m = cur(); if (m) saveToSheet(m); },
  signin() { signIn(''); },
  askResetLive() { openSheet({ type: 'confirm', title: 'Reiniciar el directo', text: 'El reloj vuelve a 00:00 y se borran los goles, tarjetas y cambios apuntados en este directo. La convocatoria y el once se mantienen.', ok: 'Reiniciar', act: 'doResetLive' }); },
  doResetLive() { const m = cur(); m.clock = { phase: 'pre' }; m.events = []; m.ov = {}; m.imp = null; m.finalized = false; closeSheet(); touch(m); },
  finalize() { const m = cur(); m.finalized = true; if (UI.editStats) delete UI.editStats[m.sheetId]; touch(m); window.scrollTo(0, 0); saveToSheet(m); },
  askWipeJ() {
    const m = cur();
    openSheet({ type: 'confirm', title: 'Borrar datos de la jornada',
      text: `Vas a borrar <b>todos los datos</b> de la hoja <b>«${esc(m.title)}»</b> del Excel: resultado, lugar, fecha y horas, convocatoria, titulares, minutos, posiciones, goles, asistencias, tarjetas, MVP, capitana, rival, sistemas, planteamiento, crónicas, goles, observaciones, positivo, a mejorar y valoraciones. Se mantienen los nombres y dorsales de la plantilla y el formato. <b>No se puede deshacer.</b>`,
      ok: 'Sí, borrar la jornada', act: 'doWipeJ' });
  },
  doWipeJ() { const m = cur(); closeSheet(); wipeJornada(m); },
  askEditStats() { openSheet({ type: 'confirm', title: 'Cambiar estadísticas', text: 'Estás a punto de cambiar las estadísticas de un partido finalizado (minutos, goles, tarjetas, MVP…). ¿Seguro?', ok: 'Sí, cambiar', act: 'editStatsOn' }); },
  editStatsOn() { const m = cur(); (UI.editStats = UI.editStats || {})[m.sheetId] = true; closeSheet(); render(); },
  editStatsOff() { const m = cur(); if (UI.editStats) delete UI.editStats[m.sheetId]; render(); },
  setCapSum(el) { const m = cur(); m.captain = m.captain === el.dataset.id ? null : el.dataset.id; m.capManual = true; touch(m); },
  capModeSet(el) { S.settings.capMode = el.dataset.v; saveAppConfig(); const m = cur(); if (m && autoCaptain(m)) m.autoFill = true; persist(); render(); },
  capAuto() { const m = cur(); m.capManual = false; touch(m); },
  suggestOnce() {
    const m = cur(); const F = FORMATIONS[m.formation] || FORMATIONS[DEFAULT_FORMATION];
    if (!Object.keys(S.stats.sums).length) { showToast('Primero tienen que cargar las estadísticas (pestaña Estadísticas).'); return; }
    const cands = m.roster.filter(p => m.called[p.id]).map(p => ({ id: p.id, key: up(p.name) }));
    const cur0 = Object.fromEntries(Object.entries(m.lineup).filter(([k, id]) => m.called[id] && F[k]));
    const res = suggestLineup(posStats(), Object.keys(F), cands, cur0);
    const added = Object.keys(res).length - Object.keys(cur0).length;
    m.lineup = res; touch(m);
    const left = Object.keys(F).length - Object.keys(res).length;
    showToast(added ? `Sugeridas ${added} jugadora${added > 1 ? 's' : ''}${left ? `. Quedan ${left} hueco${left > 1 ? 's' : ''} sin sugerencia${!res[1] ? ' (portera no convocada)' : ''}` : ''}.` : 'No tengo sugerencias para los huecos libres.');
  },
  clearOnce() { const m = cur(); m.lineup = {}; touch(m); },
  askReopen() { openSheet({ type: 'confirm', title: 'Reabrir la jornada', text: 'Volverás a tener la convocatoria, el once, el directo y el cierre como en una jornada sin terminar. Lo apuntado no se borra. Cuando acabes, vuelve a pulsar «Finalizar jornada».', ok: 'Reabrir', act: 'doReopen' }); },
  doReopen() { const m = cur(); m.finalized = false; S.ui.step = 'cierre'; closeSheet(); touch(m); },
  unlock() { UI.pendingAct = null; openSheet({ type: 'confirm', title: 'Desbloquear estadísticas', text: 'Este partido ya terminó. Al desbloquear podrás cambiar convocatoria, minutos, goles, tarjetas y MVP; los cambios se escriben en el Excel cuando guardes.', ok: 'Desbloquear', act: 'unlockGo' }); },
  unlockGo() {
    const m = cur(); (UI.unlocked = UI.unlocked || {})[m.sheetId] = true;
    const p = UI.pendingAct; UI.pendingAct = null; closeSheet();
    if (p && ACT[p.name]) ACT[p.name]({ dataset: p.data, value: '' }, { target: { closest: () => null } }); else render();
  },
  relock() { const m = cur(); if (UI.unlocked) delete UI.unlocked[m.sheetId]; render(); },
  askEditSid() { openSheet({ type: 'confirm', title: 'Cambiar el Excel', text: 'Solo hace falta si vas a usar otro Google Sheet. El actual seguirá conectado hasta que pegues uno nuevo que funcione.', ok: 'Cambiar', act: 'doEditSid' }); },
  doEditSid() { closeSheet(); UI.editSid = true; UI.err.sid = null; render(); },
  cancelSid() { UI.editSid = false; UI.err.sid = null; render(); },
  async appConnect() {
    const v = sheetIdOf(($('#appInput') || {}).value); if (!v) { UI.err.app = 'Eso no parece un enlace de Google Sheets.'; return render(); }
    if (!ready()) { S.appSid = v; persist(); return signIn(''); }
    try {
      const meta = await call('get_spreadsheet', { sid: v }, { read: true }); const titles = meta.sheets.map(x => x.properties.title);
      if (!titles.includes('EQUIPOS')) await call('update_spreadsheet', { requests: [{ addSheet: { properties: { title: 'EQUIPOS', index: 0, gridProperties: { rowCount: 50, columnCount: 8, frozenRowCount: 1 } } } }], sid: v });
      S.appSid = v; S.appTitle = (meta.properties || {}).title || 'Stats Apolo app'; UI.editApp = false; UI.err.app = null; AV.loaded = false; persist();
      withSplash(initAuth(), 'Leyendo tus equipos…');
    } catch (e) { UI.err.app = 'No he podido abrir esa hoja: ' + errText(e); render(); }
  },
  appEdit() { UI.editApp = true; render(); },
  appCancel() { UI.editApp = false; render(); },
  async saveSid() {
    const v = str($('#sidInput').value); if (!v) return;
    const prev = S.settings.sid, prevId = sid(); S.settings.sid = v; const newId = sid();
    if (!newId || newId === v && !/^[a-zA-Z0-9_-]{20,}$/.test(v)) { S.settings.sid = prev; UI.err.sid = 'Eso no parece un enlace de Google Sheets.'; return render(); }
    if (!prev) { // primer Excel
      if (!ready()) { persist(); UI.editSid = false; return signIn(''); }
      try { const p0 = await call('get_spreadsheet', {}, { read: true }); S.settings.sheetTitle = (p0.properties || {}).title || ''; saveTeamRow(sid(), S.settings).catch(() => {}); UI.editSid = false; UI.err.sid = null; UI.err.auth = null; S.ui.tab = 'match'; S.ui.home = S.settings.startView !== 'next'; persist(); withSplash(initAuth(), 'Conectando el Excel…'); }
      catch (e) { S.settings.sid = prev; UI.err.sid = 'No he podido abrir ese Excel: ' + errText(e); render(); }
      return;
    }
    if (newId === prevId || (S.profiles || {})[newId]) { S.settings.sid = prev; UI.editSid = false; UI.err.sid = null; if (newId !== prevId) guardSwitch(() => activateProfile(newId)); else render(); return; }
    if (!ready()) { S.settings.sid = prev; return signIn(''); }
    let title0 = '';
    try { const p = await call('get_spreadsheet', {}, { read: true }); title0 = (p && p.properties && p.properties.title) || ''; }
    catch (e) { S.settings.sid = prev; UI.err.sid = 'No he podido abrir ese Excel: ' + errText(e); return render(); }
    S.settings.sid = prev; UI.editSid = false; UI.err.sid = null;
    saveTeamRow(newId, { sheetTitle: title0 }).catch(() => {});
    guardSwitch(() => activateProfile(newId, { settings: { sid: newId, sheetTitle: title0, legacy: false } }));
  },
  teamPicker() { openSheet({ type: 'teampick' }); },
  teamPickGo(el) { const id = el.dataset.id; closeSheet(); if (!id || id === sid()) return; guardSwitch(() => activateProfile(id)); },
  teamPick(el) { const id = el.value; if (!id || id === sid()) return; guardSwitch(() => activateProfile(id)); },
  addTeam() { UI.addT = { q: '', sel: null, mode: 'new', link: '', busy: false, msg: '', half: 45, capMode: 'jer' }; loadCatalog(); render(); window.scrollTo(0, 0); },
  addTeamCancel() { UI.addT = null; render(); },
  pickTeam(el) { const a = UI.addT; const c = CAT && CAT.comps.find(x => x.c === el.dataset.c); const g = c && c.groups.find(x => x.g === el.dataset.g); const t = g && g.teams.find(x => x[0] === el.dataset.team); if (!t) return; a.sel = { t: CAT.t, c: c.c, g: g.g, team: t[0], name: t[1], comp: c.n, grupo: g.n }; a.half = c.min && c.partes ? Math.round(c.min / c.partes) : 45; a.capMode = 'jer'; render(); },
  addTeamMode(el) { UI.addT.mode = el.dataset.v; render(); },
  addTeamUnpick() { UI.addT.sel = null; render(); },
  addTeamGo() { addTeamGo(); },
  buildCheck() { buildTeamExcel(true); },
  askRemoveTeam(el) {
    const id = el.dataset.id || sid(); const active = id === sid();
    const p = active ? { settings: S.settings, matches: S.matches } : (S.profiles || {})[id]; if (!p) return;
    const name = teamName(p.settings) + (catOf((p.settings || {}).ffcv) ? ' · ' + catOf(p.settings.ffcv) : '');
    const dirty = Object.values(p.matches || {}).filter(m => m.dirty).length;
    const last = teamsList().length === 1;
    UI.removeId = id;
    openSheet({ type: 'confirm', title: 'Quitar equipo de la app', ok: 'Quitar', act: 'doRemoveTeam',
      text: `Se quita «${esc(name)}» de la app en este móvil.${dirty ? ` <b>Tiene ${dirty} jornada${dirty > 1 ? 's' : ''} con cambios sin guardar en el Excel, que se perderán.</b>` : ''} El Google Sheet no se borra: puedes volver a añadirlo cuando quieras.${last ? ' Como es el único equipo, la app se quedará vacía hasta que conectes otro.' : ''}` });
  },
  async doRemoveTeam() {
    const id = UI.removeId; UI.removeId = null; closeSheet(); if (!id) return;
    const active = id === sid();
    const p = active ? { settings: S.settings } : (S.profiles || {})[id];
    // se quita de la hoja de la app (y la tarea de GitHub deja de preparar sus datos)
    try { await removeTeamRow(id); } catch (e) {}
    try { localStorage.removeItem(FFCV_KEY + ':' + id); } catch (e) {}
    if (!active) { delete S.profiles[id]; persist(); render(); showToast('Equipo quitado de la app.'); return; }
    const other = teamsList().find(t => !t.active);
    if (other) { activateProfile(other.id, null, true); delete S.profiles[id]; persist(); showToast('Equipo quitado de la app.'); return; }
    // era el único: la app se queda vacía (se mantienen los ajustes de la app)
    const keep = { startView: S.settings.startView, clientId: S.settings.clientId };
    S = defaultState(); Object.assign(S.settings, keep); S.settings.sid = ''; S.ui.tab = 'settings'; S.ui.setTab = 'team';
    FFCV_SNAP = null; UI.editSid = false; UI.err = {}; persist(); render(); showToast('Equipo quitado. Conecta otro Excel cuando quieras.');
  },
  async unsavedSave() {
    const fn = UI.pendingSwitch; const ctx = UI.sheet && UI.sheet.ctx; closeSheet();
    for (const m of Object.values(S.matches).filter(x => x.dirty)) { await saveToSheet(m); if (m.dirty) { showToast('No se pudo guardar ' + m.title + '. ' + (ctx === 'home' ? 'Sigues en la jornada.' : 'No he cambiado de equipo.')); return; } }
    UI.pendingSwitch = null; if (fn) fn();
  },
  unsavedSkip() { const fn = UI.pendingSwitch; UI.pendingSwitch = null; closeSheet(); if (fn) fn(); },
  unsavedBack() { UI.pendingSwitch = null; closeSheet(); render(); },
  signout() { signOut(); },
  reconnect() { refreshSheets(); },
  statsReload() { loadStats(true); },
  fedToggle() { UI.fedClosed = !UI.fedClosed; render(); },
  scoutTeam(el) { S.ui.scoutCod = el.dataset.v; persist(); render(); },
  sort(el) { const v = el.dataset.v; if (S.ui.sort === v) S.ui.dir *= -1; else { S.ui.sort = v; S.ui.dir = v === 'name' ? 1 : -1; } persist(); render(); },
  pdetail(el) { openSheet({ type: 'pdetail', key: el.dataset.key }); },
  close() { closeSheet(); },
  ffcvFill() { const m = cur(); applyFfcv(m, true); touch(m); },
  // convocatoria
  toggleCall(el, ev) { if (ev.target.closest('[data-act="rmExtra"]')) return; const m = cur(); const id = el.dataset.id; m.called[id] = !m.called[id]; if (!m.called[id]) { for (const k in m.lineup) if (m.lineup[k] === id) delete m.lineup[k]; if (m.captain === id) { m.captain = null; m.capManual = false; } } touch(m); },
  callAll() { const m = cur(); m.roster.forEach(p => (m.called[p.id] = true)); touch(m); },
  callNone() { const m = cur(); m.called = {}; m.lineup = {}; m.captain = null; touch(m); },
  addExtra() { const m = cur(); const name = up($('#xName').value), dorsal = str($('#xDorsal').value); if (!name) { $('#xName').focus(); return; }
    const id = pkey(name, dorsal); if (!m.roster.some(p => p.id === id)) m.roster.push({ id, name, dorsal, extra: true }); m.called[id] = true; touch(m); },
  addPool(el) { const m = cur(); const x = S.extrasPool[+el.dataset.i]; if (!x) return; const id = pkey(x.name, x.dorsal); if (!m.roster.some(p => p.id === id)) m.roster.push({ id, name: x.name, dorsal: x.dorsal, extra: true }); m.called[id] = true; touch(m); },
  rmExtra(el) { const m = cur(); const id = el.dataset.id; m.roster = m.roster.filter(p => p.id !== id); delete m.called[id]; for (const k in m.lineup) if (m.lineup[k] === id) delete m.lineup[k]; touch(m); },
  // once
  fieldSize(el) {
    const m = cur(); const k = +el.dataset.v; if (fSize(m.formation) === k) return;
    const f = Object.keys(FORMATIONS).find(x => fSize(x) === k); if (!f) return;
    m.formation = f; { const g = guessFormation(m.formationText); if (!m.formationText || Object.keys(FORMATIONS).includes(m.formationText) || (g && fSize(g) !== k)) m.formationText = ''; }
    for (const sl of Object.keys(m.lineup)) if (!FORMATIONS[f][sl]) delete m.lineup[sl];
    touch(m);
  },
  formation(el) { const m = cur(); m.formation = el.dataset.v; if (!m.formationText || Object.keys(FORMATIONS).includes(m.formationText)) m.formationText = ''; touch(m); if (UI.sheet && UI.sheet.type === 'form') closeSheet(); },
  formSheet() { openSheet({ type: 'form' }); },
  slot(el) { if (lpFired()) return; openSheet({ type: 'slot', slot: el.dataset.slot }); },
  lookReset() { const m = cur(); if (S.look) delete S.look[lookKey(m)]; persist(); render(); },
  pickSlot(el) { const m = cur(); const sl = UI.sheet.slot; for (const k in m.lineup) if (m.lineup[k] === el.dataset.id) delete m.lineup[k]; m.lineup[sl] = el.dataset.id; closeSheet(); touch(m); },
  unslot() { const m = cur(); const id = m.lineup[UI.sheet.slot]; delete m.lineup[UI.sheet.slot]; if (m.captain === id) m.captain = null; closeSheet(); touch(m); },
  setCap(el) { const m = cur(); m.captain = m.captain === el.dataset.id ? null : el.dataset.id; m.capManual = true; closeSheet(); touch(m); },
  // rival
  rivalForm(el) {
    const m = cur(); const f = el.dataset.v; const cur0 = rivalForms(m);
    const next = cur0.some(x => normF(x) === normF(f)) ? cur0.filter(x => normF(x) !== normF(f)) : [...cur0, f];
    m.rival.formation = next.join(' - '); touch(m);
  },
  rpEdit(el) { UI.rpEdit = +el.dataset.i; render(); },
  rpDone() { UI.rpEdit = null; render(); },
  avEnable() {
    if (!ready()) return signIn('');
    const perm = Notification.requestPermission(); // tiene que ir lo primero, en el mismo toque
    AV.busy = true; AV.msg = 'Activando…'; render();
    (async () => {
      try {
        if (await perm !== 'granted') { AV.msg = 'No has dado permiso para los avisos.'; return; }
        await avisosLoad();
        let pub = AV.cfg.vapid_public, priv = (AV.rows.find(r => r[0] === 'vapid_private') || [])[1];
        if (!pub || !priv) { // claves propias de los avisos, generadas en el móvil y guardadas en tu Excel
          const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
          pub = b64uEnc(await crypto.subtle.exportKey('raw', kp.publicKey)); priv = (await crypto.subtle.exportKey('jwk', kp.privateKey)).d;
          avSet('vapid_public', pub); avSet('vapid_private', priv); AV.cfg.vapid_public = pub;
        }
        const reg = await navigator.serviceWorker.ready;
        let sub = await reg.pushManager.getSubscription();
        if (sub) { try { await sub.unsubscribe(); } catch (e) {} }
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uDec(pub) });
        const json = JSON.stringify(sub.toJSON());
        AV.rows = AV.rows.filter(r => !(r[0] === 'sub' && str(r[1]).includes(sub.endpoint)));
        AV.rows.push(['sub', json, /iphone|ipad/i.test(navigator.userAgent) ? 'iPhone' : 'Móvil', new Date().toISOString()]);
        await avisosSaveCfg('Listo. En unos minutos te llegará un aviso de «Avisos activados».');
        AV.subscribed = true;
      } catch (e) { AV.msg = 'No se pudieron activar: ' + (e.code ? errText(e) : (e.message || e)); }
      finally { AV.busy = false; render(); }
    })();
  },
  async avDisable() {
    try { const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription();
      if (sub) { AV.rows = AV.rows.filter(r => !(r[0] === 'sub' && str(r[1]).includes(sub.endpoint))); await sub.unsubscribe(); }
      AV.subscribed = false; await avisosSaveCfg('Avisos desactivados en este móvil.'); } catch (e) { AV.msg = errText(e); render(); }
  },
  async avTest() { try { const reg = await navigator.serviceWorker.ready; await reg.showNotification('Apolo', { body: 'Así se verán los avisos.', icon: 'icons/icon-192.png', tag: 'test' }); } catch (e) { AV.msg = String(e.message || e); render(); } },
  ffcvSync() { fedRefresh(); },
  rpTag(el) { const m = cur(); const p = m.rival.players[+el.dataset.i]; p.tag = p.tag ? '' : 'Goleadora'; p.fed = false; touch(m); },
  rpPos(el) { const m = cur(); const p = m.rival.players[+el.dataset.i]; p.pos = p.pos === el.dataset.v ? '' : el.dataset.v; p.fed = false; touch(m); },
  rpAdd() { const m = cur(); m.rival.players.push({ name: '', dorsal: '', pos: '', goals: 0, y: 0, r: 0, tag: '', info: '', note: '', fed: false }); UI.rpEdit = m.rival.players.length - 1; touch(m); },
  rpDel(el) { const m = cur(); const p = m.rival.players[+el.dataset.i]; if (p && p.fed) { S.rivalHide = S.rivalHide || {}; const h = S.rivalHide[m.sheetId] = S.rivalHide[m.sheetId] || []; if (!h.includes(rpKey(p))) h.push(rpKey(p)); } m.rival.players.splice(+el.dataset.i, 1); UI.rpEdit = null; touch(m); },
  // directo
  phase() { const m = cur(); const c = m.clock, now = Date.now();
    if (c.phase === 'pre') { c.phase = 'h1'; c.h1Start = now; if (m.imp && !m.events.length) { m.imp = null; m.ov = {}; }
      if (!str(m.info.fecha)) m.info.fecha = todayISO();
      if (!str(m.info.hora)) { const d = new Date(now); m.info.hora = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; } }
    else if (c.phase === 'h1') { c.phase = 'ht'; c.h1End = now; }
    else if (c.phase === 'ht') { c.phase = 'h2'; c.h2Start = now; }
    else if (c.phase === 'h2') { c.phase = 'end'; c.h2End = now; S.ui.step = 'cierre'; }
    keepAwake(c.phase === 'h1' || c.phase === 'h2');
    touch(m); },
  phaseBack() { const m = cur(); const c = m.clock; const prev = { h1: 'pre', ht: 'h1', h2: 'ht', end: 'h2' }[c.phase]; if (!prev) return;
    if (prev === 'h2' && !c.h2Start) c.h2Start = Date.now() - H() * 60000;
    if (prev === 'h1' && !c.h1Start) c.h1Start = Date.now() - H() * 60000;
    c.phase = prev; touch(m); },
  markEnd() { const m = cur(); m.clock.phase = 'end'; touch(m); },
  adjust() { const m = cur(); openSheet({ type: 'adjust', ...nowMinute(m) }); },
  adjSave() { const m = cur(); const s = UI.sheet; const mins = Math.max(1, +s.min || 1); const now = Date.now();
    if (s.half === 1) { m.clock.phase = 'h1'; m.clock.h1Start = now - mins * 60000; } else { m.clock.phase = 'h2'; m.clock.h2Start = now - Math.max(0, mins - H()) * 60000; }
    closeSheet(); touch(m); },
  livePlayer(el) {
    if (lpFired()) return;
    const m = cur(); const out = el.dataset.id;
    if (UI.pickMove) return doMove(m, +el.dataset.slot);
    if (UI.pickIn) {
      const inn = UI.pickIn; UI.pickIn = null;
      if (m.clock.phase === 'pre') { // antes de empezar: cambia el once
        for (const k in m.lineup) if (m.lineup[k] === out) m.lineup[k] = inn;
        return touch(m);
      }
      const nm = rmap(m);
      addEvent(m, { t: 'sub', out, in: inn, ...nowMinute(m) });
      const ev = m.events[m.events.length - 1];
      showToast(`Entra ${title(nm[inn].name)} · sale ${title(nm[out].name)} (${fmtMin(ev.min, ev.half, H())}')`, ev.id);
      return;
    }
    openSheet({ type: 'player', pid: out });
  },
  liveSide(el) { S.ui.liveSide = el.dataset.v; persist(); render(); },
  outFrom() {
    const m = cur(); const pid = UI.sheet.pid; closeSheet();
    addEvent(m, { t: 'out', pid, ...nowMinute(m) });
    const ev = m.events[m.events.length - 1];
    showToast(`Sale ${title(rmap(m)[pid].name)} sin cambio (${fmtMin(ev.min, ev.half, H())}'). Quedáis ${Object.keys(compute(m, H()).field).length}.`, ev.id);
  },
  liveSlot(el) {
    const m = cur(); const slot = +el.dataset.slot;
    if (UI.pickMove) return doMove(m, slot);
    if (UI.pickIn) {
      const pid = UI.pickIn; UI.pickIn = null;
      if (m.clock.phase === 'pre') { m.lineup[slot] = pid; return touch(m); }
      addEvent(m, { t: 'in', pid, slot, ...nowMinute(m) });
      const ev = m.events[m.events.length - 1];
      return showToast(`Entra ${title(rmap(m)[pid].name)} al hueco ${slot} (${fmtMin(ev.min, ev.half, H())}')`, ev.id);
    }
    openSheet({ type: 'enter', slot, ...nowMinute(m) });
  },
  enterPick(el) { const m = cur(); const s = UI.sheet; closeSheet(); if (m.clock.phase === 'pre') { m.lineup[s.slot] = el.dataset.id; return touch(m); } addEvent(m, { t: 'in', pid: el.dataset.id, slot: s.slot, min: +s.min || 1, half: s.half }); },
  pickCancel() { UI.pickIn = null; UI.pickMove = null; render(); },
  undoToast() { const m = cur(); const t = UI.toast; UI.toast = null; if (t && t.undo) removeEvent(m, t.undo); else render(); },
  goalStart() { const m = cur(); openSheet({ type: 'goal', step: 'scorer', ...nowMinute(m) }); },
  goalFrom() { const m = cur(); openSheet({ type: 'goal', step: 'assist', scorer: UI.sheet.pid, ...nowMinute(m) }); },
  gScorer(el) { UI.sheet.scorer = el.dataset.id || null; UI.sheet.step = 'assist'; renderSheet(); },
  gAssist(el) { UI.sheet.assist = el.dataset.id || null; UI.sheet.step = 'confirm'; renderSheet(); },
  gSave() { const m = cur(), s = UI.sheet; closeSheet(); addEvent(m, { t: 'goal', scorer: s.scorer || null, assist: s.assist || null, min: +s.min || 1, half: s.half, desc: str(s.desc) }); },
  // Gol rival: se apunta al momento con el minuto del directo; dorsal y detalles son opcionales
  rgoalStart() {
    const m = cur(); addEvent(m, { t: 'rgoal', dorsal: '', og: null, desc: '', ...nowMinute(m) });
    const e = m.events[m.events.length - 1];
    openSheet({ type: 'rgoalEdit', eid: e.id, dorsal: '', og: null, desc: '', min: e.min, half: e.half });
  },
  ogFrom() {
    const m = cur(); const pid = UI.sheet.pid; addEvent(m, { t: 'rgoal', dorsal: '', og: pid, desc: '', ...nowMinute(m) });
    const e = m.events[m.events.length - 1];
    openSheet({ type: 'rgoalEdit', eid: e.id, dorsal: '', og: pid, desc: '', min: e.min, half: e.half });
  },
  rgeSave() {
    const m = cur(), s = UI.sheet; const e = m.events.find(x => x.id === s.eid); closeSheet(); if (!e) return;
    const oldD = !e.og ? str(e.dorsal) : '', newD = !s.og ? str(s.dorsal) : '';
    if (oldD !== newD) {
      if (oldD) { const p = rivalPlayer(m, oldD, false); if (p) p.goals = Math.max(0, (+p.goals || 0) - 1); }
      if (newD) { const p = rivalPlayer(m, newD); if (p) p.goals = (+p.goals || 0) + 1; }
    }
    if (e.og) delete m.ov[e.og]; if (s.og) delete m.ov[s.og];
    Object.assign(e, { dorsal: newD, og: s.og || null, desc: str(s.desc), min: +s.min || e.min, half: s.half });
    touch(m); showToast(`Gol rival apuntado (${fmtMin(e.min, e.half, H())}')`);
  },
  rgeDel() { const m = cur(), s = UI.sheet; closeSheet(); removeEvent(m, s.eid); showToast('Gol rival borrado'); },
  rgDorsal(el) { UI.sheet.dorsal = el.dataset.v; renderSheet(); },
  rgOgToggle() { const s = UI.sheet; s.og = (s.og === null || s.og === undefined) ? '' : null; renderSheet(); },
  rgOg(el) { UI.sheet.og = el.dataset.id; renderSheet(); },
  rgSave() { const m = cur(), s = UI.sheet; closeSheet(); addEvent(m, { t: 'rgoal', dorsal: s.og ? '' : str(s.dorsal), og: s.og || null, min: +s.min || 1, half: s.half, desc: str(s.desc) }); },
  rcardStart() { const m = cur(); openSheet({ type: 'rcard', color: 'Y', ...nowMinute(m) }); },
  rcColor(el) { UI.sheet.color = el.dataset.v; renderSheet(); },
  rcSave() { const m = cur(), s = UI.sheet; if (!str(s.dorsal)) return; closeSheet(); addEvent(m, { t: 'rcard', dorsal: str(s.dorsal), color: s.color, min: +s.min || 1, half: s.half }); },
  cardFrom(el) { const m = cur(); openSheet({ type: 'card', pid: UI.sheet.pid, color: el.dataset.v, ...nowMinute(m) }); },
  cSave() { const m = cur(), s = UI.sheet; closeSheet(); addEvent(m, { t: 'card', pid: s.pid, color: s.color, min: +s.min || 1, half: s.half }); },
  subFrom() { const m = cur(); openSheet({ type: 'sub', out: UI.sheet.pid, ...nowMinute(m) }); },
  benchIn(el) { if (lpFired()) return; UI.pickMove = null; UI.pickIn = UI.pickIn === el.dataset.id ? null : el.dataset.id; render(); },
  benchEnter() { const pid = UI.sheet.pid; closeSheet(); UI.pickMove = null; UI.pickIn = pid; render(); },
  subIn(el) { UI.sheet.in = el.dataset.id; renderSheet(); },
  subOut(el) { UI.sheet.out = el.dataset.id; renderSheet(); },
  subSave() { const m = cur(), s = UI.sheet; closeSheet(); addEvent(m, { t: 'sub', out: s.out, in: s.in, min: +s.min || 1, half: s.half }); },
  moveFrom() { const pid = UI.sheet.pid; closeSheet(); UI.pickIn = null; UI.pickMove = pid; render(); },
  mvSlot(el) { UI.sheet.slot = el.dataset.v; renderSheet(); },
  mvSave() { const m = cur(), s = UI.sheet; closeSheet(); addEvent(m, { t: 'move', pid: s.pid, slot: +s.slot, min: +s.min || 1, half: s.half }); },
  evEdit(el) { const m = cur(); const e = m.events.find(x => x.id === el.dataset.id); if (e) openSheet({ type: 'event', eid: e.id, min: e.min, half: e.half, desc: e.desc || '' }); },
  evSave() { const m = cur(), s = UI.sheet; const e = m.events.find(x => x.id === s.eid); if (e) { if (e.min !== (+s.min || 1) || e.half !== s.half) delete e.ts; e.min = +s.min || 1; e.half = s.half; e.desc = str(s.desc); } closeSheet(); touch(m); },
  evDel() { const m = cur(), s = UI.sheet; closeSheet(); removeEvent(m, s.eid); },
  minDec() { const s = UI.sheet; s.min = Math.max(1, (+s.min || 1) - 1); renderSheet(); },
  minInc() { const s = UI.sheet; s.min = (+s.min || 0) + 1; renderSheet(); },
  half(el) { const s = UI.sheet; s.half = +el.dataset.v; if (s.half === 2 && +s.min <= H()) s.min = H() + 1; if (s.half === 1 && +s.min > H() + 10) s.min = H(); renderSheet(); },
  // cierre
  setVal(el) { const m = cur(); if (!m.vals) m.vals = {}; const k = el.dataset.k, n = el.dataset.n; if (str(m.vals[k]) === n) m.vals[k] = ''; else m.vals[k] = n; touch(m); },
  mvp(el) { const m = cur(); const id = el.dataset.id; if (m.mvp[id]) delete m.mvp[id]; else m.mvp[id] = true; touch(m); },
  clearOv() { openSheet({ type: 'confirm', title: 'Recalcular todo', text: 'Se quitan las correcciones a mano y los datos importados del Excel de esta jornada; todo se calcula con los eventos del directo.', ok: 'Recalcular', act: 'doClearOv' }); },
  doClearOv() { const m = cur(); m.ov = {}; m.imp = null; closeSheet(); touch(m); },
};

// acciones que cambian estadísticas: en un partido terminado piden confirmación
const GUARDED = new Set(['toggleCall', 'callAll', 'callNone', 'addExtra', 'addPool', 'rmExtra', 'formation', 'formSheet', 'slot', 'rpDel', 'phaseBack', 'adjust',
  'livePlayer', 'goalStart', 'rgoalStart', 'rcardStart', 'benchIn', 'evEdit', 'mvp', 'clearOv']);
document.addEventListener('click', ev => {
  const el = ev.target.closest('[data-act]'); if (!el) return;
  const name = el.dataset.act; const f = ACT[name]; if (!f) return;
  ev.preventDefault();
  if (GUARDED.has(name) && isLocked(cur())) {
    UI.pendingAct = { name, data: { ...el.dataset } };
    openSheet({ type: 'confirm', title: 'Partido terminado', text: 'Este partido ya terminó y sus estadísticas están protegidas. Si cambias convocatoria, minutos, goles, tarjetas o MVP, cambiarán al guardar en el Excel. Los textos se pueden editar sin desbloquear.', ok: 'Desbloquear y cambiar', act: 'unlockGo' });
    return;
  }
  f(el, ev);
});
document.addEventListener('focusin', ev => { if (ev.target.dataset && ev.target.dataset.locked) { ev.target.blur(); ACT.unlock(); } });
document.addEventListener('change', ev => {
  if (ev.target.dataset && ev.target.dataset.actChange === 'resJ') { S.ui.resJ = +ev.target.value; persist(); render(); return; }
  if (ev.target.dataset && ev.target.dataset.actChange === 'clasJ') { const j = +ev.target.value; S.ui.clasJ = j >= lastPlayedJ() ? null : j; persist(); render(); return; }
  if (ev.target.dataset && ev.target.dataset.bind === 'formationText') { const m = cur(); if (m) applyFormationText(m); }
  const el = ev.target;
  if (el.classList && el.classList.contains('teamsel')) { ACT.teamPick(el); return; }
  if (el.dataset && el.dataset.capord) { const o = [...captainsOrder()]; o[+el.dataset.capord] = el.value ? up(el.value) : ''; S.settings.captains = o.filter(Boolean); saveAppConfig(); const m = cur(); if (m && autoCaptain(m)) m.autoFill = true; persist(); render(); return; }
  const k = el.dataset && el.dataset.av; if (!k) return;
  if (k === 'martesOn') AV.cfg.martes = el.checked ? (AV.cfg.martes || '10:00') : '';
  else if (k === 'partido') AV.cfg.partido = el.checked ? '1' : '0';
  else AV.cfg[k] = el.value;
  if (k === 'martesOn' && el.checked && !AV.cfg.martes) AV.cfg.martes = '10:00';
  avisosSaveCfg();
});
document.addEventListener('input', ev => {
  if (ev.target.id === 'teamQ' && UI.addT) { UI.addT.q = ev.target.value; const pos = ev.target.selectionStart; render(); const el = $('#teamQ'); if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch (e) {} } return; }
  const el = ev.target;
  if (el.dataset.bind) {
    let v = el.value; const path = el.dataset.bind;
    if (path.startsWith('@')) { setPath(S, path.slice(1), path.endsWith('half') ? +v : v); persist(); return; }
    const m = cur(); if (!m) return;
    if (/\.(goals|y|r)$/.test(path)) v = toInt(v);
    if (path === 'rival.name') m.info.rival = m.info.rival || v;
    setPath(m, path, v);
    { const mm = path.match(/^rival\.players\.(\d+)\./); if (mm && m.rival.players[+mm[1]]) m.rival.players[+mm[1]].fed = false; }
    if (path === 'info.hora') { m.info.cit = citOf(v); const o = document.getElementById('citOut'); if (o) o.textContent = m.info.cit || '—'; }
    m.dirty = true; persist();
    const chip = document.querySelector('.top .sync'); if (chip && mcpState !== 'none' && !chip.classList.contains('dirty') && UI.sync !== 'saving') chip.outerHTML = `<button class="sync dirty ico" data-act="save" aria-label="Guardar en Excel" title="Guardar en Excel">${IC.upload}</button>`;
  } else if (el.dataset.sbind && UI.sheet) {
    UI.sheet[el.dataset.sbind] = el.value;
  } else if (el.dataset.ov) {
    const m = cur(); const [id, f] = el.dataset.ov.split('|');
    (m.ov[id] = m.ov[id] || {})[f] = el.value; el.classList.add('ovr'); m.dirty = true; persist();
  }
});
document.addEventListener('change', ev => { const el = ev.target; if (el.dataset.bind === '@settings.half') saveAppConfig(); if (el.dataset.bind && (el.dataset.bind === '@settings.half' || el.dataset.bind === '@settings.sid' || el.dataset.bind === '@settings.clientId')) { UI.err.auth = null; render(); if (el.dataset.bind === '@settings.sid' && ready()) { S.ui.tab = 'match'; initAuth(); } } });

setInterval(() => {
  const m = cur(); if (!m || S.ui.tab !== 'match' || S.ui.step !== 'directo') return;
  const el = document.querySelector('[data-clock]'); if (el) el.textContent = clockText(m);
}, 1000);
setInterval(() => {
  const m = cur(); if (!m || S.ui.tab !== 'match' || S.ui.step !== 'directo' || UI.sheet) return;
  if (m.clock.phase === 'h1' || m.clock.phase === 'h2') { const mn = clockMinute(m.clock, H()); if (mn !== UI.lastMin) { UI.lastMin = mn; render(); } }
}, 5000);

// ===== PANTALLA DE CARGA =====
// Balón de «cargando» (el mismo de la pantalla de inicio, en pequeño)
const BALL_SVG = `<svg viewBox="0 0 100 100" aria-hidden="true"><defs><radialGradient id="bgX" cx="38%" cy="32%" r="75%"><stop offset="0" stop-color="#fff"/><stop offset=".7" stop-color="#eef1ea"/><stop offset="1" stop-color="#b9c2bb"/></radialGradient></defs><circle cx="50" cy="50" r="47" fill="url(#bgX)" stroke="#142019" stroke-width="3"/><path d="M50 30 l17 12 -6.5 20 h-21 L33 42z" fill="#142019"/><path d="M50 30V12M67 42l17-6M60.5 62l10 15M39.5 62l-10 15M33 42l-17-6" stroke="#142019" stroke-width="3" fill="none"/><path d="M41 6l9 6 9-6M88 30l-4 6 6 9M80 82l-9-5 -3 11M20 82l9-5 3 11M12 30l4 6 -6 9" fill="#142019" stroke="#142019" stroke-width="2" stroke-linejoin="round"/></svg>`;
const ballSpin = (cls = '') => `<span class="ballspin ${cls}" aria-hidden="true">${BALL_SVG}</span>`;
// Mientras gira el balón se lee todo del Excel y de la federación; al terminar, disparo a la escuadra del logo y fundido.
const splashMsg = t => { const e = document.querySelector('#splash .sp-msg'); if (e) e.textContent = t; };
// Pantalla de carga otra vez (al conectar o cambiar de Excel): se crea de nuevo y entra con un fundido
// Color de la franja de arriba del iPhone (meta theme-color): verde mientras se ve la pantalla de carga
const THEME0 = [...document.querySelectorAll('meta[name="theme-color"]')].map(m => m.getAttribute('content'));
function splashTheme(on) {
  // 1) etiqueta theme-color: se sustituye entera (algunas versiones de iOS no ven el cambio del atributo)
  document.querySelectorAll('meta[name="theme-color"]').forEach((m, i) => {
    const n = document.createElement('meta'); n.name = 'theme-color'; if (m.media) n.media = m.media;
    n.content = on ? '#22603b' : (THEME0[i] || '#eef1ea'); m.replaceWith(n);
  });
  // 2) fondo de la página: el iPhone pinta la franja de arriba (y la de abajo) con el color de fondo
  for (const el of [document.documentElement, document.body]) if (el) el.style.backgroundColor = on ? '#22603b' : '';
  // 3) un desplazamiento mínimo para que el iPhone vuelva a mirar el color de arriba
  try { const y = window.scrollY; window.scrollTo(0, y + 1); requestAnimationFrame(() => window.scrollTo(0, y)); } catch (e) {}
}
if (document.getElementById('splash')) splashTheme(true); // arranque en frío
// Abrir lo que dice un aviso: el equipo (cambiando si hace falta) y su jornada
function deepLink() {
  let tn = null; try { tn = JSON.parse(sessionStorage.getItem('apolo-tn') || 'null'); } catch (e) {}
  if (!tn) return false;
  const [t, n] = tn;
  if (t && t !== ourCod()) {
    const id = Object.entries(S.profiles || {}).find(([, p]) => p.settings && p.settings.ffcv && p.settings.ffcv.team === t);
    if (id) { activateProfile(id[0]); return true; } // se vuelve a llamar al terminar de cargar ese equipo
  }
  try { sessionStorage.removeItem('apolo-tn'); } catch (e) {}
  if (location.search) history.replaceState(null, '', location.pathname);
  const sh = n && S.sheets.find(x => sheetShort(x.title).n === n);
  S.ui.tab = 'match';
  if (sh) { S.current = sh.id; S.ui.home = false; } else S.ui.home = true;
  persist(); render(); return false;
}
function splashShow(msg = 'Cargando…') {
  let sp = $('#splash');
  if (sp && sp.classList.contains('out')) { sp.id = ''; sp = null; } // la anterior aún se está yendo: se deja ir y se pone una nueva
  if (!sp) {
    sp = document.createElement('div'); sp.id = 'splash';
    sp.innerHTML = `<div class="sp-ball">${BALL_SVG}</div><p class="sp-msg"></p>`;
    document.body.prepend(sp);
    splashTheme(true);
    try { sp.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' }); } catch (e) {}
  }
  splashMsg(msg);
}
const withSplash = (work, msg) => { splashShow(msg); return splashRun(work); };
async function splashRun(work) {
  const t0 = Date.now();
  await Promise.race([Promise.resolve(work).catch(() => {}), new Promise(r => setTimeout(r, 9000))]);
  const wait = 700 - (Date.now() - t0); if (wait > 0) await new Promise(r => setTimeout(r, wait));
  const sp = $('#splash'); if (!sp) return;
  const ball = sp.querySelector('.sp-ball');
  splashMsg('');
  try { ball.style.animation = 'none'; await ball.animate([{ transform: 'translateY(0) scale(1)' }, { transform: 'translateY(-26px) scale(1.06)', offset: .45 }, { transform: 'translateY(0) scale(.9)' }], { duration: 420, easing: 'ease-out' }).finished; } catch (e) {}
  sp.classList.add('out'); splashTheme(false);
  setTimeout(() => sp.remove(), 550);
}
// si la app vuelve después de un buen rato en segundo plano (y no hay directo), se recarga entera, como recién abierta
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  const m = cur(); const live = m && ['h1', 'ht', 'h2'].includes(m.clock.phase);
  if (hiddenAt && Date.now() - hiddenAt > 20 * 60000 && !live && !UI.sheet && !UI.addT) { try { localStorage.setItem(LS_KEY, JSON.stringify(S)); } catch (e) {} location.reload(); }
});
function start() {
  try { const raw = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); if (raw && raw.settings) S = Object.assign(defaultState(), raw, { settings: Object.assign(defaultState().settings, raw.settings), ui: Object.assign(defaultState().ui, raw.ui || {}) }); } catch (e) {}
  if (S.stats.v !== 3) S.stats = { v: 3, at: 0, sums: {} }; // v3: sin Ainhoa y minutos por jornada
  Object.values(S.matches).forEach(migrateMatch);
  if (S.current == null && S.sheets[0]) S.current = S.sheets[0].id;
  pickStartJornada(); S.ui.railOpen = false;
  if (S.current != null && !S.matches[S.current] && (sheetById(S.current) || S.sheets[0])) S.matches[S.current] = seedMatch(sheetById(S.current) || S.sheets[0]);
  // al abrir la app se empieza de cero: pestaña Partido, en la jornada que toca (salvo un directo en marcha)
  S.ui.tab = 'match'; S.ui.stepsOpen = false;
  { const m0 = cur(); S.ui.home = !(m0 && ['h1', 'ht', 'h2'].includes(m0.clock.phase)) && S.settings.startView !== 'next'; }
  render();
  const chip = document.getElementById('j' + S.current); if (chip) chip.scrollIntoView({ inline: 'center', block: 'nearest' });
  splashRun(initAuth());
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
start();

// iPhone: al cerrar el teclado (o tras un desplazamiento rápido) Safari a veces deja la pantalla visible desplazada
// respecto a la página y la barra de abajo se queda flotando a media pantalla. Se recoloca la barra de abajo y la de
// arriba siguiendo la parte visible, y se obliga a Safari a recolocarse al salir de un campo de texto.
(() => {
  const vv = window.visualViewport; if (!vv) return;
  const root = document.documentElement;
  const typing = () => { const a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable); };
  const fix = () => {
    let dy = 0, top = 0;
    if (Math.abs(vv.scale - 1) < 0.01 && !typing()) { top = Math.max(0, Math.round(vv.offsetTop)); dy = Math.round(vv.offsetTop + vv.height - window.innerHeight); if (Math.abs(dy) < 2) dy = 0; if (top < 2) top = 0; }
    root.style.setProperty('--vvdy', dy + 'px'); root.style.setProperty('--vvtop', top + 'px');
  };
  vv.addEventListener('resize', fix); vv.addEventListener('scroll', fix); window.addEventListener('scroll', fix, { passive: true });
  document.addEventListener('focusout', () => setTimeout(() => { window.scrollTo(window.scrollX, window.scrollY); fix(); }, 60));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(fix, 50); });
  fix();
})();
