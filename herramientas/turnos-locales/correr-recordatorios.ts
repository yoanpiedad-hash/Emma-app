// El recordatorio del día de pago (R1) completo, con recordatorios.ts de verdad contra la base local (ver correr.ts). Todo inventado.
//   deno run -A herramientas/turnos-locales/correr-recordatorios.ts [carpeta supabase/functions]
import * as E from './entorno.ts';
import assert from 'node:assert/strict';
const carpeta = await Deno.realPath(Deno.args[0] || new URL('../../supabase/functions', import.meta.url).pathname);
const { q, mandados, ponerHora, pasar } = E; await E.cargar(carpeta, 'whatsapp-recordatorios/recordatorios.ts');
const hayNuevas = await Deno.stat(carpeta + '/whatsapp-recordatorios/nuevas.ts').then(() => true, () => false);
const HOY = '2027-01-05', T = (h: string, d = HOY) => `${d}T${h}:00-03:00`, V = '92000001', S = '92000002', F = '92000003', H = '92000004', G = '92000005', P = '92000006';
const cfg = (k: string, v: unknown) => q(`insert into config (clave, valor) values ($1, $2::jsonb) on conflict (clave) do update set valor = excluded.valor`, [k, JSON.stringify(v)]);
const vivo = (id: string, fecha: string, pago: string) => q(`insert into lives (id, nombre, fecha, datos) values ($1, $1, $2, $3::jsonb)`, [id, fecha, JSON.stringify({ id, fecha, nombre: id, descuento: 0, fechaPagoISO: pago })]);
const ficha = (tel: string) => q(`insert into clientas (id, nombre, tel_key, datos) values ($1, $2, $3, $4::jsonb)`, ['c' + tel, 'Prueba ' + tel.slice(-1), tel, JSON.stringify({ id: 'c' + tel, tel: '0' + tel, telKey: tel, nombre: 'Prueba ' + tel.slice(-1), historialViejo: [] })]);
const pedido = (tel: string, live: string, n: number, mas: any = {}) => q(`insert into pedidos (id, live_id, clienta_id, num, codigo, estado, datos) values ($1, $2, $3, $4, $1, $5, $6::jsonb)`, [`p${n}${tel}`, live, 'c' + tel, n, mas.estado || 'pendiente', JSON.stringify({ id: `p${n}${tel}`, num: n, estado: 'pendiente', entrega: 'sin_definir', liveId: live, clienteId: 'c' + tel, prendas: [{ qty: 1, nombre: 'REMERA', precio: 990, precioLista: 990 }], fechas: {}, promoCalc: { fecha: '2027-01-04', promos: [], vipPct: 0 }, totalAPI: new Date(T('22:30', '2027-01-04')).toISOString(), ...mas })]);
let nm = 0; const msg = (tel: string, dir: string, cuando: string, texto: string) => q(`insert into mabel_mensajes (id, tel_key, wa_id, direccion, tipo, texto, procesado, creado) values ($1, $2, $3, $4, 'text', $5, true, $6)`, ['m' + ++nm, tel, '598' + tel, dir, texto, cuando]);
async function dia(activo: unknown) {
  await q(`truncate candados, mabel_ajustes, mabel_mensajes, config, clientas, conversaciones, derivados, lives, modelos, pagos, pedidos, promos, stock`); await ponerHora(T('16:25')); mandados.length = E.fallas.length = E.errores.length = 0;
  await q(`insert into mabel_ajustes (clave, valor) values ('WHATSAPP_API_BASE', 'https://wa.local/v1'), ('WHATSAPP_PHONE_NUMBER_ID', '111')`);
  await cfg('recordatorios', { r1: { aviso: '17:00', auto: '17:30' }, r2: { aviso: '10:00', auto: '10:30' }, activo: true }); await cfg('modoLimpieza', false); await cfg('equipoNumeros', []); if (activo !== undefined) await cfg('nuevasCalladas', activo);
  await vivo('lvA', '2026-12-20', '2026-12-22'); await vivo('lvB', '2027-01-04', HOY);
  for (const t of [V, S, F, H, G, P]) { await ficha(t); await pedido(t, 'lvB', +t.slice(-1)); }
  await q(`update pedidos set datos = datos || '{"pago":{"id":"g1","cuenta":"BROU"}}' where clienta_id = $1`, ['c' + P]); // pagó
  await pedido(F, 'lvA', 30, { pago: { id: 'x', cuenta: 'BROU' } }); // ya compró antes
  await msg(V, 'echo', T('16:45'), 'Hola bella! pudiste ver el total de tu pedido #1?'); // nueva callada, le escribió Yanaina
  await msg(F, 'echo', T('16:45'), 'Hola bella! pudiste ver el total?'); // de antes, le escribió Yanaina
  await msg(H, 'in', T('10:00'), 'hola, pago hoy de tarde'); await msg(H, 'echo', T('16:45'), 'dale bella! lo ves hoy?'); // nueva que sí contestó
  await msg(G, 'echo', T('16:50'), 'Arrancó el vivo! vienen?'); // difusión
  const antes = await E.recordatorios(); await pasar(66); const r = await E.recordatorios(); await pasar(5); const otra = await E.recordatorios();
  assert.deepEqual(E.fallas, []); assert.deepEqual(E.errores, []); return { antes: antes.hechos[0], r: r.hechos[0], otra: otra.hechos[0], a: mandados.map((m) => m.a).sort(), textos: mandados.map((m) => m.que + ': ' + m.texto), log: (await q(`select valor from config where clave = 'recordatoriosLog'`)).rows[0]?.valor };
}
const TODAS = [V, S, F, H, G];
for (const [n, v] of [['sin la clave', undefined], ['apagada', { activo: false }]] as [string, unknown][]) { const x = await dia(v); assert.deepEqual(x.a, TODAS); assert.match(x.antes.motivo, /todavía no es la hora/); assert.equal(x.otra.motivo, 'nadie para avisar'); assert.equal(x.log.length, 1); console.log(`✓ ${n}: el R1 sale a las 5 que deben, una vez, y a la que pagó no`); }
if (hayNuevas) { const x = await dia({ activo: true }); assert.deepEqual(x.a, [S, F, H, G]); assert.equal(x.r.enviados, 4); const s = x.log.flatMap((l: any) => l.salteadas || []); assert.equal(s.length, 1); assert.deepEqual(s[0].nums, [1]); console.log('✓ prendida: no le sale solo a la nueva callada a la que ya le escribió Yanaina, y queda anotado una vez'); }
Deno.exit(0);
