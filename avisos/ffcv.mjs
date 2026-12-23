// Datos de la federación (FFCV) para la app: clasificación, resultados, calendario del equipo,
// goleadoras/tarjetas/sistemas de cada equipo y sanciones.
//  · Juvenil (el Excel principal): en la pestaña oculta «FFCV» de su Excel.
//  · Otros equipos añadidos desde la app (filas «equipo» de la pestaña AVISOS): en data/ffcv/<equipo>.json (lo sirve GitHub Pages).
// Se actualiza solo cada 6 horas, o antes si la app lo pide (filas «ffcv_sync» / «ffcv_sync:<equipo>» en AVISOS).
import fs from 'node:fs';
import { configured, readRange, setAvisosKey, appTeams } from './lib.mjs';

import { get, pool, HEADERS } from './ffcvhttp.mjs';
// Escudo de cada equipo: se descarga una vez a data/escudos/<cod>.<ext> (lo sirve GitHub Pages junto a la app)
// Colores de las equipaciones: los del diseño de la federación (hex) o, si no hay, a partir del texto («AZUL Y NEGRO»)
const COLW = [['azul marino', '#1b2a55'], ['marino', '#1b2a55'], ['azul cielo', '#62b5e5'], ['celeste', '#62b5e5'], ['azulgrana', '#1f4fbf'], ['azul', '#1f4fbf'],
  ['blanc', '#ffffff'], ['blanqu', '#ffffff'], ['negr', '#16181a'], ['amarill', '#f2c230'], ['roj', '#d4352c'], ['granate', '#7a1f2e'], ['burdeos', '#6e1a2b'], ['grana', '#8b1e2d'],
  ['verde', '#2d8a4e'], ['naranja', '#ff7a00'], ['morad', '#6b3fa0'], ['violeta', '#6b3fa0'], ['lila', '#a487d3'], ['rosa', '#e86aa6'], ['fucsia', '#d61f83'],
  ['gris', '#8a8f93'], ['plat', '#c0c4c8'], ['dorad', '#d4a72c'], ['oro', '#d4a72c'], ['marr', '#7b4a2a'], ['turquesa', '#1fb5b0'], ['beige', '#d8c7a0']];
function textColors(t) {
  const s = String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); const out = [];
  let rest = s; for (const [w, c] of COLW) { const i = rest.indexOf(w); if (i >= 0) { out.push([i, c]); rest = rest.slice(0, i) + ' '.repeat(w.length) + rest.slice(i + w.length); } }
  return out.sort((a, b) => a[0] - b[0]).map(x => x[1]).slice(0, 2);
}
function kitColors(r) {
  return [1, 2].map(n => {
    const d = (r[`equipacion${n}_diseno`] || [])[0] || {}; const hex = [d.color_camiseta1, d.color_camiseta2].filter(x => /^#[0-9a-f]{6}$/i.test(String(x || '')));
    if (hex.length) return [hex[0], hex[1] && hex[1].toLowerCase() !== hex[0].toLowerCase() ? hex[1] : ''];
    const t = textColors((r.equipaciones || [])[n - 1]?.camiseta); return [t[0] || '', t[1] || ''];
  });
}
// Acta resumida (sin fotos) para la ficha de partido
function writeActa(p, f) {
  if (!f || !p.codacta) return;
  const side = s => {
    const L = s === 'local';
    const pl = (f[`jugadores_equipo_${s}`] || []).map(j => [String(j.dorsal || ''), String(j.nombre_jugador || '').trim(), String(j.titular) === '1' ? 1 : 0, String(j.capitan) === '1' ? 1 : 0, String(j.portero) === '1' ? 1 : 0, String(j.posicion_jugador_abreviatura || ''), String(j.codjugador || '')]);
    const staff = [];
    const add = (rol, v) => { const list = Array.isArray(v) ? v.map(x => x && (x.nombre || x.nombre_tecnico || x.nombre_visible || '')) : [v]; for (const n of list) { const nm = String(n || '').trim(); if (nm && !staff.some(x => x[1] === nm && x[0] === rol)) staff.push([rol, nm]); } };
    add('Entrenador/a', f[L ? 'entrenador_local' : 'entrenador_visitante']); add('2º entrenador/a', f[L ? 'entrenador2_local' : 'entrenador2_visitante']);
    add('Delegado/a', f[L ? 'delegadolocal' : 'delegado_visitante']); add('Técnico/a', f[`otros_tecnicos_${s}`]);
    const goals = (f[`goles_equipo_${s}`] || []).map(g => [+g.minuto || 0, String(g.nombre_jugador || '').trim(), String(g.tipo_gol || '100'), String(g.codjugador || '')]);
    const yc = {};
    const cards = (f[`tarjetas_equipo_${s}`] || []).map(c => { const cod = String(c.codjugador || ''); const y = String(c.codigo_tipo_amonestacion) === '100';
      const t = y ? ((String(c.segunda_amarilla) === '1' || (yc[cod] = (yc[cod] || 0) + 1) > 1) ? 'YY' : 'Y') : 'R';
      return [+c.minuto || 0, String(c.nombre_jugador || '').trim(), t, cod]; });
    const subs = (f[`sustituciones_equipo_${s}`] || []).map(x => Object.fromEntries(Object.entries(x).filter(([k, v]) => !/foto/.test(k) && !String(v).startsWith('data:'))));
    return { cod: String(f[`codigo_equipo_${s}`] || (L ? p.cod_equipo_local : p.cod_equipo_visitante)), name: String(f[`equipo_${s}`] || (L ? p.local : p.visitante)).trim(), esq: String(f[`esquema_${s}`] || ''), g: f[`goles_${s}`], pl, staff, goals, cards, subs };
  };
  const a = { c: String(p.codacta), j: p.j, fecha: f.fecha || p.fecha, hora: f.hora || '', campo: String(f.campo || '').trim(), cc: String(f.codigo_campo || ''),
    st: String(p.estado || ''), susp: String(f.suspendido) === '1' || String(p.estado) === '3' ? 1 : 0, motivo: String(p.motivo_estado || '').trim(), jugado: played(p) ? 1 : 0,
    arb: (f.arbitros_partido || []).map(x => [String(x.tipo_arbitro || ''), String(x.nombre_arbitro || '').trim()]), l: side('local'), v: side('visitante') };
  const file = `data/ffcv/actas/${a.c}.json`, txt = JSON.stringify(a);
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === txt) return;
  fs.mkdirSync('data/ffcv/actas', { recursive: true }); fs.writeFileSync(file, txt);
}
async function crest(cod, url) {
  if (!url) return '';
  const path = String(url).split('?')[0]; const ext = (path.match(/\.(png|jpe?g|gif|webp|svg)$/i) || [, 'png'])[1].toLowerCase();
  const rel = `escudos/${cod}.${ext}`; const file = `data/${rel}`;
  if (fs.existsSync(file)) return rel;
  const tried = [];
  for (const host of ['https://appwebffcv.novanet.es', 'https://ffcv.es']) {
    try {
      const u = /^https?:/.test(url) ? url : host + url;
      const r = await fetch(u, { headers: { ...HEADERS, Accept: 'image/avif,image/webp,image/*,*/*;q=0.8', 'Sec-Fetch-Dest': 'image', 'Sec-Fetch-Mode': 'no-cors' } });
      const buf = Buffer.from(await r.arrayBuffer());
      const img = buf.length > 100 && (buf[0] === 0x89 || (buf[0] === 0xff && buf[1] === 0xd8) || buf.slice(0, 3).toString() === 'GIF' || buf.slice(8, 12).toString() === 'WEBP' || /<svg/i.test(buf.slice(0, 300).toString()));
      tried.push(`${host} ${r.status} ${r.headers.get('content-type')} ${buf.length}`);
      if (!r.ok || !img) continue;
      fs.mkdirSync('data/escudos', { recursive: true }); fs.writeFileSync(file, buf);
      return rel;
    } catch (e) { tried.push(`${host} ${e.message}`); }
  }
  if (!crest.logged) { crest.logged = 1; console.log('Escudo, intentos:', tried.join(' | ')); }
  console.log('Sin escudo:', cod, url); return '';
}
const MAX_AGE_H = 6;
const FORCE = process.env.FORCE === '1';
const FORCE_TEAM = String(process.env.FORCE_TEAM || '').trim();
const played = p => /\d+\s*-\s*\d+/.test(p.resultado || '') && String(p.estado) !== '0';
const ddmmyyyy = s => String(s || '').replace(/-/g, '/');

async function build({ t: T, c: C, g: G, team: APOLO }) {
  const qs = `cod_temporada=${T}&cod_competicion=${C}&cod_grupo=${G}`;
  const jf = await get(`api/filtros/jornadas_fetch.php?cod_grupo=${G}`);
  const jornadas = (jf.jornadas || []).map(j => +j.codjornada).filter(Boolean).sort((a, b) => a - b);
  const res = await pool(jornadas, 4, async j => ({ j, d: await get(`api/partidos/resultados_por_grupo_jornada_data.php?${qs}&cod_jornada=${j}`) }));
  const all = res.flatMap(({ j, d }) => (d.partidos || []).map(p => ({ ...p, j })));
  const done = all.filter(played);
  const lastJ = done.length ? Math.max(...done.map(p => p.j)) : jornadas[0];
  const clas = await get(`api/clasificaciones/clasificaciones_ajax.php?cod_grupo=${G}&cod_jornada=${lastJ}`);

  const rows = [['at', new Date().toISOString()]];
  const imgs = new Map(); for (const p of all) { imgs.set(String(p.cod_equipo_local), imgs.get(String(p.cod_equipo_local)) || p.escudo_local); imgs.set(String(p.cod_equipo_visitante), imgs.get(String(p.cod_equipo_visitante)) || p.escudo_visitante); }
  for (const c of clas.clasificacion || []) {
    const esc = await crest(String(c.codequipo), c.url_img || imgs.get(String(c.codequipo)));
    rows.push(['C', +c.posicion, String(c.codequipo), c.nombre, +c.jugados || 0, +c.ganados || 0, +c.empatados || 0, +c.perdidos || 0, +c.goles_a_favor || 0, +c.goles_en_contra || 0, +c.puntos || 0, (c.racha_partidos || []).map(r => r.tipo).join(''), esc]);
  }
  for (const p of done) rows.push(['M', p.j, p.fecha, String(p.cod_equipo_local), String(p.cod_equipo_visitante), p.local, p.visitante, p.resultado.replace(/\s*-\s*/, ' - '), String(p.codacta || '')]);
  // calendario del Apolo (todas las jornadas, jugadas o no)
  for (const p of all.filter(p => String(p.cod_equipo_local) === APOLO || String(p.cod_equipo_visitante) === APOLO).sort((a, b) => a.j - b.j))
    rows.push(['K', p.j, p.fecha, p.hora || '', p.local, p.visitante, (p.campo || '').trim(), String(p.codacta || ''), String(p.estado || '')]);

  // partidos por jugar de todos los equipos (para el calendario de cada equipo en la clasificación)
  for (const p of all.filter(p => !played(p)).sort((a, b) => a.j - b.j))
    rows.push(['F', p.j, p.fecha || '', p.hora || '', String(p.cod_equipo_local || ''), String(p.cod_equipo_visitante || ''), p.local || '', p.visitante || '', (p.campo || '').trim(), String(p.codacta || ''), String(p.estado || ''), String(p.motivo_estado || '').trim()]);
  // fichas de los partidos jugados: jugadoras, goles, tarjetas y sistema
  const fichas = await pool(done.sort((a, b) => a.j - b.j), 4, async p => ({ p, f: await get(`api/partidos/ficha_partido_ajax.php?cod_partido=${p.codacta}`) }));
  const nextJ = Math.min(...all.filter(p => !played(p) && String(p.estado) !== '3').map(p => p.j), 99);
  const extra = all.filter(p => !played(p) && p.codacta && (String(p.estado) === '3' || p.j <= nextJ + 1));
  const fichas2 = await pool(extra, 4, async p => ({ p, f: await get(`api/partidos/ficha_partido_ajax.php?cod_partido=${p.codacta}`).catch(() => null) }));
  const teams = new Map(); // cod -> {name, es:[], pl: Map}
  const team = (cod, name) => { cod = String(cod); if (!teams.has(cod)) teams.set(cod, { name, es: [], pl: new Map(), staff: [] }); return teams.get(cod); };
  for (const { p, f } of fichas) {
    for (const side of ['local', 'visitante']) {
      const cod = String(side === 'local' ? (f.codigo_equipo_local || p.cod_equipo_local) : (f.codigo_equipo_visitante || p.cod_equipo_visitante));
      const t = team(cod, side === 'local' ? p.local : p.visitante);
      const es = side === 'local' ? f.esquema_local : f.esquema_visitante; if (es) t.es.push(es);
      // cuerpo técnico (en el orden del acta: entrenador/a, 2º entrenador/a, otros)
      t.staff = t.staff || [];
      const sfx = side === 'local' ? ['entrenador_local', 'entrenador2_local', 'otros_tecnicos_local'] : ['entrenador_visitante', 'entrenador2_visitante', 'otros_tecnicos_visitante'];
      for (const k of sfx) { const v = f[k]; const list = Array.isArray(v) ? v.map(x => x && (x.nombre || x.nombre_tecnico || x.nombre_visible || '')) : [v];
        for (const n of list) { const nm = String(n || '').trim(); if (nm && !t.staff.includes(nm)) t.staff.push(nm); } }
      for (const j of f[`jugadores_equipo_${side}`] || []) {
        const k = String(j.codjugador); const x = t.pl.get(k) || { name: j.nombre_jugador, d: '', pos: '', pj: 0, ti: 0, g: 0, pen: 0, og: 0, y: 0, r: 0, c: 0, dy: 0 };
        x.name = j.nombre_jugador || x.name; x.d = String(j.dorsal || x.d); x.pos = j.posicion_jugador_abreviatura || x.pos;
        x.pj++; if (String(j.titular) === '1') x.ti++; if (String(j.capitan) === '1') x.c++;
        t.pl.set(k, x);
      }
    }
    const find = cod => { for (const t of teams.values()) if (t.pl.has(String(cod))) return t.pl.get(String(cod)); return null; };
    for (const side of ['local', 'visitante']) {
      for (const g of f[`goles_equipo_${side}`] || []) { const x = find(g.codjugador); if (!x) continue; const tg = String(g.tipo_gol);
        if (tg === '102') x.og++; else { x.g++; if (tg === '101') x.pen++; } }
      // amarillas: si en el partido ve dos (doble amarilla) no cuentan para el ciclo; cuenta la expulsión
      const tc = f[`tarjetas_equipo_${side}`] || []; const yc = {}, dbl = new Set();
      for (const c of tc) if (String(c.codigo_tipo_amonestacion) === '100') { yc[c.codjugador] = (yc[c.codjugador] || 0) + 1; if (String(c.segunda_amarilla) === '1' || yc[c.codjugador] > 1) dbl.add(String(c.codjugador)); }
      for (const [cj, n] of Object.entries(yc)) { const x = find(cj); if (!x) continue; if (dbl.has(String(cj))) { x.r++; x.dy++; } else x.y += n; }
      for (const c of tc) if (String(c.codigo_tipo_amonestacion) !== '100') { const x = find(c.codjugador); if (x) x.r++; }
    }
  }
  // actas de los partidos jugados (para la ficha de partido de la app): data/ffcv/actas/<codacta>.json
  for (const { p, f } of [...fichas, ...fichas2]) { if (f) try { writeActa(p, f); } catch (e) { console.log('Acta', p.codacta, e.message); } }
  // campos (dirección y coordenadas para «Cómo llegar»): data/ffcv/campos.json, se piden una vez al mes
  const byName = new Map(); for (const { p, f } of [...fichas, ...fichas2]) if (f && f.codigo_campo) { byName.set(String(f.campo || '').trim(), String(f.codigo_campo)); byName.set(String(p.campo || '').trim(), String(f.codigo_campo)); }
  const CF = 'data/ffcv/campos.json'; let campos = {}; try { campos = JSON.parse(fs.readFileSync(CF, 'utf8')); } catch (e) {}
  const want = [...new Set(byName.values())].filter(cc => !campos[cc] || Date.now() - Date.parse(campos[cc].at || 0) > 30 * 864e5);
  await pool(want, 3, async cc => { try { const d = await get(`api/instalaciones/datos_campo.php?codcampo=${cc}`);
    campos[cc] = { n: String(d.nombre_campo || '').trim(), dir: String(d.direccion || '').trim(), loc: String(d.localidad || '').trim(), cp: String(d.codigo_postal || '').trim(), lat: String(d.latitud || ''), lng: String(d.longitud || ''), at: new Date().toISOString() }; } catch (e) { console.log('Campo', cc, e.message); } });
  if (want.length) fs.writeFileSync(CF, JSON.stringify(campos));
  for (const [name, cc] of byName) { const c = campos[cc]; if (name && c) rows.push(['G', name, c.dir, c.loc, c.cp, c.lat, c.lng]); }
  // equipaciones de cada equipo (colores de camiseta: 1ª y 2ª)
  const kits = await pool((clas.clasificacion || []).map(c => String(c.codequipo)), 3, async cod => ({ cod, r: await get(`api/equipos/ver_equipo.php?codequipo=${cod}`).catch(() => null) }));
  for (const { cod, r } of kits) if (r) { const k = kitColors(r); rows.push(['Q', cod, k[0][0] || '', k[0][1] || '', k[1][0] || '', k[1][1] || '', String((r.equipaciones || [])[0]?.camiseta || '').trim(), String((r.equipaciones || [])[1]?.camiseta || '').trim()]); }
  for (const c of clas.clasificacion || []) team(c.codequipo, c.nombre).name = c.nombre;
  for (const [cod, t] of teams) {
    rows.push(['T', cod, t.name, t.es.join(',')]);
    for (const n of t.staff || []) rows.push(['E', cod, n]);
    for (const x of t.pl.values()) rows.push(['P', cod, x.name, x.d, x.pos, x.pj, x.ti, x.g, x.pen, x.og, x.y, x.r, x.c, x.dy]);
  }
  // sanciones del comité
  const sf = await get(`api/filtros/sanciones_fechas_fetch.php?${qs}`);
  for (const fecha of sf.fechas || []) {
    const sd = await get(`api/sancionesv2/sanciones_comite.php?${qs}&fecha_comite=${fecha}`);
    for (const d of sd.data || []) for (const g of d.grupos || []) for (const s of g.jugadores_sancionados || [])
      rows.push(['S', fecha, String(g.jornada || ''), String(s.codigo_equipo), String(s.nombre || '').trim(), String(s.tipo_motivo || '').trim(), String(s.motivo_sancion || '').trim(), +s.partidos_sancion || 0, String(s.cod_licencia || '')]);
  }
  return { rows, summary: `${(clas.clasificacion || []).length} equipos, ${done.length} partidos jugados, jornada ${lastJ}` };
}

function fileAge(team) { try { const j = JSON.parse(fs.readFileSync(`data/ffcv/${team}.json`, 'utf8')); return j.at || ''; } catch (e) { return ''; } }
const needs = (at, req, team) => FORCE || (FORCE_TEAM && (FORCE_TEAM === team || FORCE_TEAM === 'all')) || !at || (Date.now() - Date.parse(at)) / 3600e3 >= MAX_AGE_H || (req && Date.parse(req) > Date.parse(at));

async function main() {
  if (!configured()) { console.log('Falta el secreto GOOGLE_SA.'); return; }
  const av = await readRange("'AVISOS'!A1:B600").catch(() => []);
  const key = k => (av.find(r => r[0] === k) || [])[1] || '';
  const teams = await appTeams();
  if (!teams.length) console.log('Sin equipos en EQUIPOS.');
  for (const cfg of teams) {
    const fat = fileAge(cfg.team);
    const req = [key('ffcv_sync:' + cfg.team), key('ffcv_sync')].filter(Boolean).sort().pop();
    if (!needs(fat, req, cfg.team)) { console.log(`${cfg.name || cfg.team} al día.`); continue; }
    try {
      const { rows, summary } = await build({ t: cfg.t || '22', c: cfg.c, g: cfg.g, team: cfg.team });
      fs.mkdirSync('data/ffcv', { recursive: true });
      fs.writeFileSync(`data/ffcv/${cfg.team}.json`, JSON.stringify({ at: new Date().toISOString(), cfg, rows }));
      await setAvisosKey('ffcv_estado:' + cfg.team, `ok · ${summary} · ${new Date().toISOString()}`);
      console.log(`${cfg.name || cfg.team} (${cfg.comp || ''}):`, summary);
    } catch (e) {
      console.error(e); process.exitCode = 1;
      await setAvisosKey('ffcv_estado:' + cfg.team, `error · ${String(e.message || e).slice(0, 200)} · ${new Date().toISOString()}`).catch(() => {});
    }
  }
}
main();
