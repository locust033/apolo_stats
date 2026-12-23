// Diagnóstico temporal: buscar la dirección del campo
import { get, HEADERS } from './ffcvhttp.mjs';
const H = { ...HEADERS, Accept: 'text/html,*/*' };
const page = await (await fetch('https://ffcv.es/competiciones/?view=partido&cod_partido=26527347', { headers: H })).text();
console.log('PAGE', page.length);
const srcs = [...page.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => m[1]);
console.log('SCRIPTS', srcs.join(' '));
const apis = new Set();
for (const s of srcs) {
  const u = s.startsWith('http') ? s : new URL(s, 'https://ffcv.es/competiciones/').href;
  if (!/ffcv\.es/.test(u)) continue;
  try { const t = await (await fetch(u, { headers: H })).text(); for (const m of t.matchAll(/[\w\/.-]*api\/[\w\/.-]+\.php[^'"`\s]*/g)) apis.add(m[0]); for (const m of t.matchAll(/.{0,120}(maps|direcci|latitud|lat\b|coord).{0,120}/gi)) console.log('HINT', u.split('/').pop(), m[0].replace(/\s+/g, ' ')); } catch (e) { console.log('ERR', u, e.message); }
}
for (const m of page.matchAll(/[\w\/.-]*api\/[\w\/.-]+\.php[^'"`\s]*/g)) apis.add(m[0]);
for (const m of page.matchAll(/.{0,120}(maps|direcci|latitud|coord).{0,120}/gi)) console.log('HINTP', m[0].replace(/\s+/g, ' '));
console.log('APIS', [...apis].join('\n'));
for (const p of ['api/campos/ver_campo.php?codigo_campo=4985', 'api/campos/campo.php?codigo_campo=4985', 'api/partidos/campo_partido.php?cod_partido=26527347', 'api/campos/ficha_campo.php?cod_campo=4985', 'api/campos/ver_campo.php?cod_campo=4985']) {
  try { const r = await get(p, 1); console.log('TRY', p, JSON.stringify(r).slice(0, 800)); } catch (e) { console.log('TRY', p, e.message); }
}
