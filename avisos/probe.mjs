// Diagnóstico temporal: ¿deja la federación leer sus datos desde la web de la app (CORS)?
import { HEADERS } from './ffcvhttp.mjs';
const url = 'https://ffcv.es/competiciones/api/clasificaciones/clasificaciones_ajax.php?cod_grupo=905431654&cod_jornada=7';
const pre = await fetch(url, { method: 'OPTIONS', headers: { Origin: 'https://locust033.github.io', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-requested-with' } });
console.log('PRE', pre.status, 'acao=', pre.headers.get('access-control-allow-origin'), 'acah=', pre.headers.get('access-control-allow-headers'));
const g = await fetch(url, { headers: { ...HEADERS, Origin: 'https://locust033.github.io', Referer: 'https://locust033.github.io/', 'Sec-Fetch-Site': 'cross-site' } });
console.log('GET', g.status, 'acao=', g.headers.get('access-control-allow-origin'), (await g.text()).slice(0, 120));
const g2 = await fetch(url, { headers: { Origin: 'https://locust033.github.io' } });
console.log('PLAIN', g2.status, 'acao=', g2.headers.get('access-control-allow-origin'), (await g2.text()).slice(0, 120));
