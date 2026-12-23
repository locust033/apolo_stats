import { get, HEADERS } from './ffcvhttp.mjs';
for (const c of ['4985', '4996']) { try { console.log('CAMPO', c, JSON.stringify(await get(`api/instalaciones/datos_campo.php?codcampo=${c}`, 1)).slice(0, 1500)); } catch (e) { console.log('CAMPO', c, e.message); } }
const js = await (await fetch('https://ffcv.es/competiciones/assets/js/custom.js?v=20261111f', { headers: HEADERS })).text();
const i = js.indexOf('datos_campo'); console.log('JS', js.slice(Math.max(0, i - 600), i + 2500).replace(/\s+/g, ' '));
const k = js.indexOf('google.com/maps'); console.log('MAPS', k, js.slice(Math.max(0, k - 800), k + 400).replace(/\s+/g, ' '));
const e = js.indexOf('estado'); for (const m of js.matchAll(/.{0,200}(SUSPENDIDO|APLAZADO|suspendido).{0,200}/g)) console.log('EST', m[0].replace(/\s+/g, ' '));
