// Diagnóstico temporal: estructura del acta de un partido
import { get } from './ffcvhttp.mjs';
const f = await get('api/partidos/ficha_partido_ajax.php?cod_partido=26528241');
const t = v => Array.isArray(v) ? `array(${v.length})` : typeof v;
console.log('KEYS', Object.entries(f).map(([k, v]) => `${k}:${t(v)}`).join(' | '));
for (const [k, v] of Object.entries(f)) if (typeof v !== 'object' || v === null) console.log('VAL', k, '=', String(v).slice(0, 80));
for (const [k, v] of Object.entries(f)) if (Array.isArray(v) && v.length) console.log('ARR', k, JSON.stringify(v[0]).slice(0, 700));
for (const [k, v] of Object.entries(f)) if (v && typeof v === 'object' && !Array.isArray(v)) console.log('OBJ', k, JSON.stringify(v).slice(0, 700));
