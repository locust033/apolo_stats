import { get } from './ffcvhttp.mjs';
const r = await get('api/equipos/ver_equipo.php?codequipo=905446426');
const flat = (o, p = '') => Object.entries(o || {}).flatMap(([k, v]) => v && typeof v === 'object' && !Array.isArray(v) ? flat(v, p + k + '.') : [[p + k, Array.isArray(v) ? `array(${v.length})` : String(v).slice(0, 60)]]);
for (const [k, v] of flat(r)) if (!/foto|jugador|base64/.test(k) && !String(v).startsWith('data:')) console.log('EQ', k, '=', v.replace(/\n/g, ' '));
const club = r.cod_club || r.codigo_club || (r.equipo && (r.equipo.cod_club || r.equipo.codigo_club));
console.log('CLUBCOD', club);
if (club) { const c = await get(`api/clubes/ficha_club_ajax.php?cod_club=${club}`);
  for (const [k, v] of flat(c)) if (!String(v).startsWith('data:')) console.log('CL', k, '=', v.replace(/\n/g, ' ')); }
