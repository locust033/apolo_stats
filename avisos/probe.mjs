// Diagnóstico temporal: endpoints de la web de la federación (colores de equipación de los clubes)
import { HEADERS } from './ffcvhttp.mjs';
const H = { ...HEADERS, Accept: 'text/html,*/*', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate' };
const page = await (await fetch('https://ffcv.es/competiciones/?view=clasificacion', { headers: H })).text();
const eps = new Set([...page.matchAll(/api\/[a-zA-Z0-9_\/]+\.php/g)].map(m => m[0]));
console.log('EPS', [...eps].join(' '));
for (const m of page.matchAll(/.{0,100}(equipaci|camiseta|uniforme|colores?_).{0,140}/gi)) console.log('KIT', m[0].replace(/\s+/g, ' '));
