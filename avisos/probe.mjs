import { get } from './ffcvhttp.mjs';
const f = await get('api/partidos/ficha_partido_ajax.php?cod_partido=26528241');
const t = v => Array.isArray(v) ? `array(${v.length})` : typeof v;
for (const [k, v] of Object.entries(f)) if (typeof v === 'object') console.log('KEY', k, t(v));
const strip = o => Object.fromEntries(Object.entries(o).filter(([k]) => !/foto/.test(k)));
for (const k of ['jugadores_equipo_local', 'jugadores_equipo_visitante']) for (const p of (f[k] || []).slice(0, 14)) console.log('PL', k.slice(-5), JSON.stringify(strip(p)));
for (const [k, v] of Object.entries(f)) if (Array.isArray(v) && v.length && !/jugadores_equipo|arbitro/.test(k)) console.log('ARR', k, JSON.stringify(v.map(strip)).slice(0, 900));
