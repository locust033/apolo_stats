import { HEADERS, get } from './ffcvhttp.mjs';
const H = { ...HEADERS, Accept: 'text/html,*/*', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate' };
const page = await (await fetch('https://ffcv.es/competiciones/?view=clasificacion', { headers: H })).text();
for (const k of ['ver_equipo.php', 'ficha_club_ajax.php', 'club.php', 'ajax_club_equipos.php']) for (const m of page.matchAll(new RegExp('.{0,160}' + k.replace('.', '\\.') + '.{0,220}', 'g'))) console.log('CTX', k, '::', m[0].replace(/\s+/g, ' '));
const strip = o => JSON.stringify(o, (k, v) => (typeof v === 'string' && v.startsWith('data:image')) ? '[img]' : v);
for (const q of ['api/equipos/ver_equipo.php?cod_equipo=905446426', 'api/equipos/ver_equipo.php?codequipo=905446426', 'api/equipos/ver_equipo.php?cod_equipo=905446426&cod_temporada=22']) {
  try { const r = await get(q); console.log('RES', q, strip(r).slice(0, 1500)); } catch (e) { console.log('ERR', q, e.message); }
}
