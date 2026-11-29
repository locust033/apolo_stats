// Datos de la federación (FFCV) para la app: clasificación, resultados, calendario del equipo,
// goleadoras/tarjetas/sistemas de cada equipo y sanciones.
//  · Juvenil (el Excel principal): en la pestaña oculta «FFCV» de su Excel.
//  · Otros equipos añadidos desde la app (filas «equipo» de la pestaña AVISOS): en data/ffcv/<equipo>.json (lo sirve GitHub Pages).
// Se actualiza solo cada 6 horas, o antes si la app lo pide (filas «ffcv_sync» / «ffcv_sync:<equipo>» en AVISOS).
import fs from 'node:fs';
import { configured, sheetsMeta, readRange, writeRange, clearRange, batchUpdate, setAvisosKey } from './lib.mjs';

const JUVENIL = { t: '22', c: '905431657', g: '905431660', team: '905446426' };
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
    const cards = (f[`tarjetas_equipo_${s}`] || []).map(c => [+c.minuto || 0, String(c.nombre_jugador || '').trim(), String(c.codigo_tipo_amonestacion) === '100' ? (String(c.segunda_amarilla) === '1' ? 'YY' : 'Y') : 'R', String(c.codjugador || '')]);
    const subs = (f[`sustituciones_equipo_${s}`] || []).map(x => Object.fromEntries(Object.entries(x).filter(([k, v]) => !/foto/.test(k) && !String(v).startsWith('data:'))));
    return { cod: String(f[`codigo_equipo_${s}`] || (L ? p.cod_equipo_local : p.cod_equipo_visitante)), name: String(f[`equipo_${s}`] || (L ? p.local : p.visitante)).trim(), esq: String(f[`esquema_${s}`] || ''), g: f[`goles_${s}`], pl, staff, goals, cards, subs };
  };
  const a = { c: String(p.codacta), j: p.j, fecha: f.fecha || p.fecha, hora: f.hora || '', campo: String(f.campo || '').trim(),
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
    rows.push(['K', p.j, p.fecha, p.hora || '', p.local, p.visitante, (p.campo || '').trim(), String(p.codacta || '')]);

  // partidos por jugar de todos los equipos (para el calendario de cada equipo en la clasificación)
  for (const p of all.filter(p => !played(p)).sort((a, b) => a.j - b.j))
    rows.push(['F', p.j, p.fecha || '', p.hora || '', String(p.cod_equipo_local || ''), String(p.cod_equipo_visitante || ''), p.local || '', p.visitante || '', (p.campo || '').trim()]);
  // fichas de los partidos jugados: jugadoras, goles, tarjetas y sistema
  const fichas = await pool(done.sort((a, b) => a.j - b.j), 4, async p => ({ p, f: await get(`api/partidos/ficha_partido_ajax.php?cod_partido=${p.codacta}`) }));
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
        const k = String(j.codjugador); const x = t.pl.get(k) || { name: j.nombre_jugador, d: '', pos: '', pj: 0, ti: 0, g: 0, pen: 0, og: 0, y: 0, r: 0, c: 0 };
        x.name = j.nombre_jugador || x.name; x.d = String(j.dorsal || x.d); x.pos = j.posicion_jugador_abreviatura || x.pos;
        x.pj++; if (String(j.titular) === '1') x.ti++; if (String(j.capitan) === '1') x.c++;
        t.pl.set(k, x);
      }
    }
    const find = cod => { for (const t of teams.values()) if (t.pl.has(String(cod))) return t.pl.get(String(cod)); return null; };
    for (const side of ['local', 'visitante']) {
      for (const g of f[`goles_equipo_${side}`] || []) { const x = find(g.codjugador); if (!x) continue; const tg = String(g.tipo_gol);
        if (tg === '102') x.og++; else { x.g++; if (tg === '101') x.pen++; } }
      for (const c of f[`tarjetas_equipo_${side}`] || []) { const x = find(c.codjugador); if (!x) continue;
        if (String(c.codigo_tipo_amonestacion) === '100') { x.y++; if (String(c.segunda_amarilla) === '1') x.r++; } else x.r++; }
    }
  }
  // actas de los partidos jugados (para la ficha de partido de la app): data/ffcv/actas/<codacta>.json
  for (const { p, f } of fichas) { try { writeActa(p, f); } catch (e) { console.log('Acta', p.codacta, e.message); } }
  // equipaciones de cada equipo (colores de camiseta: 1ª y 2ª)
  const kits = await pool((clas.clasificacion || []).map(c => String(c.codequipo)), 3, async cod => ({ cod, r: await get(`api/equipos/ver_equipo.php?codequipo=${cod}`).catch(() => null) }));
  for (const { cod, r } of kits) if (r) { const k = kitColors(r); rows.push(['Q', cod, k[0][0] || '', k[0][1] || '', k[1][0] || '', k[1][1] || '', String((r.equipaciones || [])[0]?.camiseta || '').trim(), String((r.equipaciones || [])[1]?.camiseta || '').trim()]); }
  for (const c of clas.clasificacion || []) team(c.codequipo, c.nombre).name = c.nombre;
  for (const [cod, t] of teams) {
    rows.push(['T', cod, t.name, t.es.join(',')]);
    for (const n of t.staff || []) rows.push(['E', cod, n]);
    for (const x of t.pl.values()) rows.push(['P', cod, x.name, x.d, x.pos, x.pj, x.ti, x.g, x.pen, x.og, x.y, x.r, x.c]);
  }
  // sanciones del comité
  const sf = await get(`api/filtros/sanciones_fechas_fetch.php?${qs}`);
  for (const fecha of sf.fechas || []) {
    const sd = await get(`api/sancionesv2/sanciones_comite.php?${qs}&fecha_comite=${fecha}`);
    for (const d of sd.data || []) for (const g of d.grupos || []) for (const s of g.jugadores_sancionados || [])
      rows.push(['S', fecha, String(g.jornada || ''), String(s.codigo_equipo), String(s.nombre || '').trim(), String(s.tipo_motivo || '').trim(), String(s.motivo_sancion || '').trim(), +s.partidos_sancion || 0]);
  }
  return { rows, summary: `${(clas.clasificacion || []).length} equipos, ${done.length} partidos jugados, jornada ${lastJ}` };
}

function fileAge(team) { try { const j = JSON.parse(fs.readFileSync(`data/ffcv/${team}.json`, 'utf8')); return j.at || ''; } catch (e) { return ''; } }
const needs = (at, req) => FORCE || !at || (Date.now() - Date.parse(at)) / 3600e3 >= MAX_AGE_H || (req && Date.parse(req) > Date.parse(at));

async function main() {
  if (!configured()) { console.log('Falta el secreto GOOGLE_SA.'); return; }
  const sheets = await sheetsMeta();
  const ffcv = sheets.find(s => s.title === 'FFCV');
  const hasAv = sheets.some(s => s.title === 'AVISOS');
  const av = hasAv ? await readRange("'AVISOS'!A1:B600") : [];
  const key = k => (av.find(r => r[0] === k) || [])[1] || '';
  // 1) Juvenil → pestaña FFCV de su Excel
  const at = ffcv ? ((await readRange("'FFCV'!A1:B1"))[0] || [])[1] : '';
  if (!needs(at, key('ffcv_sync'))) console.log('Juvenil al día.');
  else {
    console.log('Actualizando juvenil…');
    try {
      const { rows, summary } = await build(JUVENIL);
      const width = 13; const data = rows.map(r => { const o = r.slice(0, width); while (o.length < width) o.push(''); return o; });
      if (!ffcv) await batchUpdate([{ addSheet: { properties: { title: 'FFCV', hidden: true, gridProperties: { rowCount: data.length + 200, columnCount: 14 } } } }]);
      else if (ffcv.gridProperties.rowCount < data.length + 50) await batchUpdate([{ updateSheetProperties: { properties: { sheetId: ffcv.sheetId, gridProperties: { rowCount: data.length + 200, columnCount: 14 } }, fields: 'gridProperties.rowCount,gridProperties.columnCount' } }]);
      await clearRange("'FFCV'!A1:N5000");
      await writeRange(`'FFCV'!A1:M${data.length}`, data);
      await writeRange("'FFCV'!N1", [[`ok · ${summary} · ${new Date().toISOString()}`]]);
      if (hasAv) await setAvisosKey('ffcv_estado', `ok · ${summary} · ${new Date().toISOString()}`);
      console.log('Juvenil:', summary);
    } catch (e) {
      console.error(e); process.exitCode = 1;
      const msg = `error · ${String(e.message || e).slice(0, 200)} · ${new Date().toISOString()}`;
      try { if (ffcv) await writeRange("'FFCV'!N1", [[msg]]); if (hasAv) await setAvisosKey('ffcv_estado', msg); } catch (e2) { console.error(e2); }
    }
  }
  // 2) Otros equipos → data/ffcv/<equipo>.json
  const teams = av.filter(r => r[0] === 'equipo' && r[1]).map(r => { try { return JSON.parse(r[1]); } catch (e) { return null; } }).filter(x => x && x.team && x.g && x.c);
  for (const cfg of teams) {
    const fat = fileAge(cfg.team);
    if (!needs(fat, key('ffcv_sync:' + cfg.team) || key('ffcv_sync'))) { console.log(`${cfg.name || cfg.team} al día.`); continue; }
    try {
      const { rows, summary } = await build({ t: cfg.t || '22', c: cfg.c, g: cfg.g, team: cfg.team });
      fs.mkdirSync('data/ffcv', { recursive: true });
      fs.writeFileSync(`data/ffcv/${cfg.team}.json`, JSON.stringify({ at: new Date().toISOString(), cfg, rows }));
      if (hasAv) await setAvisosKey('ffcv_estado:' + cfg.team, `ok · ${summary} · ${new Date().toISOString()}`);
      console.log(`${cfg.name || cfg.team}:`, summary);
    } catch (e) {
      console.error(e); process.exitCode = 1;
      if (hasAv) await setAvisosKey('ffcv_estado:' + cfg.team, `error · ${String(e.message || e).slice(0, 200)} · ${new Date().toISOString()}`);
    }
  }
}
main();
