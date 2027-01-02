// Turnos completos de Mabel, de la clienta que escribe a la respuesta que sale, corriendo app.ts de verdad con todo falso alrededor.
// Nada sale a internet ni toca la base real; números y nombres inventados. Hace falta Postgres en esta computadora y Deno 2:
//   psql "$BASE_LOCAL" -f herramientas/turnos-locales/base.sql
//   deno run -A herramientas/turnos-locales/correr.ts [carpeta supabase/functions de la versión a probar] [solo este caso]
// El Claude falso contesta lo que dice cada caso: prueba el código (que no falle, qué guarda, qué manda), no cómo habla Mabel.
import * as E from './entorno.ts';
import assert from 'node:assert/strict';
const carpeta = await Deno.realPath(Deno.args[0] || new URL('../../supabase/functions', import.meta.url).pathname), solo = Deno.args[1] || '';
const { q, escribe, equipoEscribe, repaso, mundo, mandados, ponerHora, pasar } = E;
await E.cargar(carpeta);
const conAviso = await Deno.stat(carpeta + '/whatsapp-webhook/pausa.ts').then(() => true, () => false);

const YOAN = '91000001', YANA = '91000002', C = ['92000001', '92000002', '92000003', '92000004', '92000005'];
const cfg = (clave: string, valor: unknown) => q(`insert into config (clave, valor) values ($1, $2::jsonb) on conflict (clave) do update set valor = excluded.valor`, [clave, JSON.stringify(valor)]);
const ver = async (clave: string) => (await q('select valor from config where clave = $1', [clave])).rows[0]?.valor;
const conv = async (tel: string) => (await q('select datos from conversaciones where id = $1', [tel])).rows[0]?.datos;
const HOY = '2027-01-05'; // martes
async function limpiar(hora = HOY + 'T11:00:00-03:00') {
  await q(`truncate candados, mabel_ajustes, mabel_historial, mabel_mensajes, mabel_registro, mabel_turnos, mabel_webhook_raw, miembros, config, envios_casos, envios_correos, clientas, cobros, conversaciones, derivados, promos, lives, modelos, pagos, paquetes, pedidos, stock, movimientos`);
  await ponerHora(hora); mandados.length = E.fallas.length = E.errores.length = mundo.pedidosClaude.length = 0; mundo.waFalla = () => false; mundo.claude = () => 'Hola bella! Sí, hacemos envíos a todo el país 💛'; mundo.lectura = { es_comprobante: false };
  await q(`insert into mabel_ajustes (clave, valor) values ('AVISO_TEL', $1), ('MABEL_EQUIPO', '')`, [YOAN]);
  for (const [k, v] of Object.entries({ mabelActiva: true, mabelSolo: [], mabelIgnorar: [], cuentasPago: ['BROU', 'OCA Blue', 'Prex'], cuentasSoloMarcar: ['Mi Dinero'], msgPago: 'Formas de pago:\nBROU 000-000 a nombre de Prueba', tarifaEnvio: 250, linkVivo: 'https://www.tiktok.com/@prueba/live', linkCambios: 'https://ejemplo.invalid/cambios.html', equipoNumeros: [{ nombre: 'Yoan', tel: '0' + YOAN }, { nombre: 'Yanaina', tel: '0' + YANA }], proximosVivos: [{ fecha: HOY, desde: '18:00', hasta: '22:00' }], horariosRetiro: [], diasSinSalida: [], modoLimpieza: false, negocio: { whatsapp: '59890000000' } })) await cfg(k, v);
}
async function conPedido(tel: string, o: any = {}) {
  const f = o.fecha || '2027-01-04', lid = 'lv' + f, cid = 'c' + tel, pid = 'p' + tel;
  const lv = { id: lid, fecha: f, nombre: 'Vivo ' + f, descuento: 0, fechaPagoISO: o.pago || '2027-01-06', fechaPago: 'el miércoles 6/1' };
  await q(`insert into lives (id, nombre, fecha, datos) values ($1, $2, $3, $4::jsonb) on conflict do nothing`, [lid, lv.nombre, f, JSON.stringify(lv)]);
  const cd = { id: cid, tel: '0' + tel, telKey: tel, nombre: o.nombre || 'Prueba ' + tel.slice(-1), alias: [], creado: f, saldoFavor: 0, historialViejo: [], ...(o.ficha || {}) };
  await q(`insert into clientas (id, nombre, tel_key, datos) values ($1, $2, $3, $4::jsonb)`, [cid, cd.nombre, tel, JSON.stringify(cd)]);
  const num = o.num || +tel.slice(-2), pd = { id: pid, num, codigo: 'T' + tel.slice(-4), estado: 'pendiente', entrega: o.entrega || 'sin_definir', liveId: lid, clienteId: cid, notas: '', avisos: [], descuento: null, saldoAplicado: 0, prendas: [{ qty: 1, codigo: null, nombre: 'REMERA', precio: 990, stockId: null, precioLista: 990 }], fechas: { creado: f }, promoCalc: { fecha: f, promos: [], vipPct: 0 }, ...(o.datos || {}) };
  await q(`insert into pedidos (id, live_id, clienta_id, num, codigo, estado, entrega, datos) values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`, [pid, lid, cid, num, pd.codigo, pd.estado, pd.entrega, JSON.stringify(pd)]);
  return pid;
}
const a = (tel: string) => mandados.filter((m) => m.a === tel && m.ok), equipo = () => mandados.filter((m) => [YOAN, YANA].includes(m.a) && m.ok);
const sinFallas = () => { assert.deepEqual(E.fallas, []); };
const pedido = async (tel: string) => (await q('select estado, entrega, datos from pedidos where id = $1', ['p' + tel])).rows[0];
const SIN_CREDITO = { status: 400, j: { type: 'error', error: { type: 'invalid_request_error', message: 'You have reached your specified API usage limits.' } } };

const casos: [string, () => Promise<unknown>, boolean?][] = [];
const caso = (n: string, f: () => Promise<unknown>, soloConAviso = false) => casos.push([n, f, soloConAviso]);

// ─── 1. Mabel de siempre: turnos completos (tienen que dar igual en la versión en vivo y en la nueva) ───
for (const h of ['2027-01-05T08:30', '2027-01-05T11:00', '2027-01-05T15:30', '2027-01-05T20:30', '2027-01-06T01:30', '2027-01-08T21:00', '2027-01-09T10:00', '2027-01-10T12:00'])
  caso('Consulta suelta ' + h, async () => { await limpiar(h + ':00-03:00'); await escribe(C[0], 'Hola! hacen envíos?'); assert.equal(a(C[0]).length, 1); assert.match(a(C[0])[0].texto, /todo el país/); assert.equal(mundo.pedidosClaude.length, 1); return [a(C[0]), huella()]; });
caso('Con viaje cargado (días sin salida)', async () => { await limpiar(); await cfg('diasSinSalida', [{ fecha: '2027-01-06', motivo: 'viaje' }, { fecha: '2027-01-07', motivo: 'viaje', solo: ['dac'] }]); await escribe(C[0], 'cuando sale la cadetería?'); assert.equal(a(C[0]).length, 1); return huella(); });
caso('Dos mensajes seguidos: una sola respuesta', async () => { await limpiar(); await escribe(C[0], 'Hola', 'quería saber el precio de la remera'); assert.equal(a(C[0]).length, 1); });
caso('Escribe mientras Mabel contesta: no se pierde', async () => { await limpiar(); mundo.alPedir = () => q(`insert into mabel_mensajes (id, tel_key, wa_id, direccion, tipo, texto) values ('wamid.medio', $1, $2, 'in', 'text', 'y el talle M?')`, [C[0], '598' + C[0]]) as any; await escribe(C[0], 'Hola, tienen la remera?'); assert.equal(Number((await q(`select count(*) n from mabel_mensajes where direccion = 'in' and not procesado`)).rows[0].n), 0); assert.equal(mundo.pedidosClaude.length, 2); });
caso('Elige cadetería: se guarda la entrega', async () => { await limpiar(); await conPedido(C[0]); let n = 0; mundo.claude = () => n++ ? 'Listo bella, te lo mandamos 💛' : [{ name: 'guardar_entrega', input: { tipo: 'cadeteria', direccion: 'Calle Falsa 123', barrio: 'Cordón', nombre: 'Prueba' } }]; await escribe(C[0], 'mandamelo por cadetería a Calle Falsa 123, Cordón'); assert.equal(a(C[0]).length, 1); return [await pedido(C[0]), mundo.pedidosClaude[1].messages.at(-1)]; });
caso('Manda comprobante: se lee y se registra el pago', async () => { await limpiar(); await conPedido(C[0], { entrega: 'retiro' }); mundo.lectura = { es_comprobante: true, monto: 990, cuenta_destino: 'BROU', titular_destino: 'Prueba', fecha: HOY, hora: '10:55', operacion: '778899' }; let n = 0; mundo.claude = () => n++ ? 'Recibido bella, quedó pago 💛' : [{ name: 'marcar_pagado', input: { monto: 990, cuenta: 'BROU' } }]; await escribe(C[0], { foto: 'ahí te mando' }); assert.equal(a(C[0]).length, 1); const p = (await q('select pedido_id, cuenta, monto from pagos')).rows; return [p, (await pedido(C[0])).estado, mundo.pedidosClaude[1].messages.at(-1)]; });
caso('Pase a Yanaina y silencio hasta el punto', async () => { await limpiar(); await conPedido(C[0]); let n = 0; mundo.claude = () => n++ ? 'Ya lo responde alguien del equipo bella' : [{ name: 'pasar_a_yanaina', input: { motivo: 'Quiere hablar con una persona', categoria: 'otros' } }]; await escribe(C[0], 'quiero hablar con una persona'); const c1 = await conv(C[0]); assert.equal(c1.estado, 'yanaina'); const antes = a(C[0]).length; await pasar(5); await escribe(C[0], 'hola?'); assert.equal(a(C[0]).length, antes); await equipoEscribe(C[0], 'Hola! ya quedó resuelto.'); await pasar(5); mundo.claude = () => 'Genial bella 💛'; await escribe(C[0], 'hacen envíos al interior?'); assert.equal(a(C[0]).length, antes + 1); return antes; });
caso('Escribe el equipo: Mabel se calla 2 h', async () => { await limpiar(); await escribe(C[0], 'hola'); await equipoEscribe(C[0], 'Hola, soy Yanaina'); await pasar(3); await escribe(C[0], 'dale, tienen talle M?'); assert.equal(a(C[0]).length, 1); });
caso('Repaso sin nada para hacer', async () => { await limpiar(); const r = await repaso(); assert.equal(mandados.length, 0); return r; });
caso('Mabel pausada sin el aviso configurado: nadie recibe nada', async () => { await limpiar(); await cfg('mabelActiva', false); await escribe(C[0], 'hola, hacen envíos?'); assert.equal(mandados.length, 0); for (let i = 0; i < 30; i++) { await pasar(5); await repaso(); } assert.equal(mandados.length, 0); });
caso('Sin crédito con un solo número: igual que hoy', async () => { await limpiar(); await conPedido(C[0]); mundo.claude = () => SIN_CREDITO; await escribe(C[0], 'hola, hacen envíos?'); assert.equal(equipo().length, 1); assert.equal(equipo()[0].a, YOAN); assert.equal((await conv(C[0])).estado, 'espera_tecnica'); mundo.claude = () => 'Perdón bella! Sí, hacemos envíos 💛'; for (let i = 0; i < 12; i++) { await pasar(1); await repaso(); } assert.equal(equipo().length, 2); assert.match(equipo()[1].texto, /volvió a responder/); return [[...mandados], (await ver('mabelApi')).avisoCanal]; });

caso('Al reactivar: qué pasa con quien escribió en la pausa', async () => { await limpiar(); await cfg('mabelActiva', false); await escribe(C[0], 'hola, hacen envíos?'); await pasar(90); await cfg('mabelActiva', true); const h: any[] = []; for (let i = 0; i < 90; i++) { await pasar(1); h.push(...(await repaso()).filter((x: any) => x.tel)); } const antes = a(C[0]).length; await escribe(C[0], 'hola?'); return [h, antes, a(C[0]).length, (await q('select datos->>\'motivo\' m from derivados')).rows, (await q('select texto, procesado from mabel_mensajes order by creado')).rows]; });

// ─── 2. El aviso nuevo ───
const conNumeros = async () => { await cfg('avisoMabelTels', ['0' + YANA]); await cfg('avisoPausaMin', 60); };
caso('Aviso · sin crédito: les llega a los dos, una vez, y también cuando vuelve', async () => { await limpiar(); await conNumeros(); mundo.claude = () => SIN_CREDITO; await escribe(C[0], 'hola, hacen envíos?'); await pasar(2); await escribe(C[1], 'hola'); await pasar(10); await repaso(); assert.deepEqual(equipo().map((m) => [m.a, m.que]).sort(), [[YOAN, 'plantilla emma_aviso_sistema'], [YANA, 'plantilla emma_aviso_sistema']]); mundo.claude = () => 'Perdón bella! Sí, hacemos envíos 💛'; for (let i = 0; i < 15; i++) { await pasar(1); await repaso(); } assert.equal(equipo().filter((m) => /volvió a responder/.test(m.texto)).length, 2); assert.equal(equipo().length, 4); assert.ok(a(C[0]).some((m) => /hacemos envíos/.test(m.texto))); return [[...mandados], (await ver('mabelApi')).avisoCanal]; }, true);
caso('Aviso · falla un número: al otro le llega igual', async () => { await limpiar(); await conNumeros(); mundo.waFalla = (b) => String(b.to).endsWith(YANA); mundo.claude = () => SIN_CREDITO; await escribe(C[0], 'hola'); assert.deepEqual(equipo().map((m) => m.a), [YOAN]); return (await ver('mabelApi')).avisoCanal; }, true);
caso('Aviso · pausa a mano: a la hora, una vez a cada uno; repite a las 3 h; al activarla para', async () => {
  await limpiar(); await conNumeros(); await escribe(C[2], 'hola'); await pasar(2); mandados.length = 0;
  await cfg('mabelActiva', false); await pasar(10); await escribe(C[0], 'hola, hacen envíos?'); await escribe(C[1], 'cuánto sale la remera?'); await escribe(YANA, 'probando');
  const horas: string[] = []; const correr = async (min: number) => { for (let i = 0; i < min; i++) { await pasar(1); const n = equipo().length; await repaso(); if (equipo().length > n) horas.push(new Date(Date.now() - 3 * 3600e3).toISOString().slice(11, 16)); } };
  await correr(48); assert.equal(mandados.length, 0, 'no avisa antes de la hora');
  await correr(20); assert.deepEqual(equipo().map((m) => m.a).sort(), [YOAN, YANA]); assert.match(equipo()[0].texto, /Mabel sigue en pausa desde las 11:0\d, hay 2 clientas esperando \| 2/);
  await correr(150); assert.equal(equipo().length, 2, 'no repite antes de 3 h'); await correr(40); assert.equal(equipo().length, 4);
  assert.equal(a(C[0]).length + a(C[1]).length, 0, 'a las clientas no les sale nada');
  const texto = equipo()[0].texto; await cfg('mabelActiva', true); mundo.claude = () => 'Hola bella! Sí 💛'; await correr(200); assert.equal(equipo().length, 4, 'activada no avisa más'); return [horas, texto, a(C[0]).length, a(C[1]).length];
}, true);
caso('Aviso · pausa sin nadie esperando: no avisa', async () => { await limpiar(); await conNumeros(); await cfg('mabelActiva', false); await pasar(5); await escribe(C[0], 'hola'); await equipoEscribe(C[0], 'Hola bella, decime'); await escribe(C[1], 'gracias'); for (let i = 0; i < 40; i++) { await pasar(5); await repaso(); } assert.equal(mandados.length, 0); }, true);
caso('Aviso · pausa de noche: recién a las 8', async () => { await limpiar('2027-01-05T22:45:00-03:00'); await conNumeros(); await cfg('mabelActiva', false); await pasar(5); await escribe(C[0], 'hola, hacen envíos?'); let h = ''; for (let i = 0; i < 620 && !h; i++) { await pasar(1); await repaso(); if (equipo().length) h = new Date(Date.now() - 3 * 3600e3).toISOString().slice(11, 16); } assert.match(h, /^08:0/); return [h, equipo()[0].texto]; }, true);
caso('Aviso · pausa a propósito (avisoPausaHasta): callado hasta ese día', async () => { await limpiar(); await conNumeros(); await cfg('avisoPausaHasta', HOY); await cfg('mabelActiva', false); await pasar(5); await escribe(C[0], 'hola, hacen envíos?'); for (let i = 0; i < 100; i++) { await pasar(5); await repaso(); } assert.equal(mandados.length, 0); }, true);

/** Lo que Mabel le pasa a Claude, sin ids ni segundos: para comparar dos versiones. */
function huella() { let h = 0; for (const c of JSON.stringify(mundo.pedidosClaude.map((b) => [b.model, b.system, b.tools, b.messages])).replace(/\d\d:\d\d(:\d\d)?/g, 'hh:mm')) h = (h * 31 + c.charCodeAt(0)) | 0; return h; }
let mal = 0, bien = 0; const salida: Record<string, unknown> = {};
for (const [n, f, nuevo] of casos) {
  if ((solo && !n.includes(solo)) || (nuevo && !conAviso)) continue;
  try { const r = await f(); sinFallas(); salida[n] = r ?? 'ok'; bien++; console.log('✓ ' + n); }
  catch (e) { mal++; console.log('✗ ' + n + '\n   ' + String((e as Error).message).slice(0, 900) + '\n   fallas: ' + E.fallas.join('\n   ') + '\n   avisos: ' + E.errores.slice(0, 6).join('\n   ').slice(0, 900) + '\n   mandados: ' + JSON.stringify(mandados).slice(0, 700)); }
}
const destino = Deno.env.toObject().SALIDA; if (destino) await Deno.writeTextFile(destino, JSON.stringify(salida, null, 1)); // para comparar dos versiones
console.log(`\n${bien} bien, ${mal} mal`); Deno.exit(mal ? 1 : 0);
