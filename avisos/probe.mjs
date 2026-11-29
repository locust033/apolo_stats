import { get } from './ffcvhttp.mjs';
for (const cod of ['905446426', '297841', '906691433']) {
  const r = await get(`api/equipos/ver_equipo.php?codequipo=${cod}`);
  const s = o => JSON.stringify(o, (k, v) => (typeof v === 'string' && v.startsWith('data:')) ? '[img]' : v);
  console.log('KITS', cod, s(r.equipaciones).slice(0, 900));
  console.log('D1', cod, s(r.equipacion1_diseno).slice(0, 600));
  console.log('D2', cod, s(r.equipacion2_diseno).slice(0, 600));
}
