// Prueba del aviso de Mabel caída a varios números y del aviso de pausa (caida.ts y pausa.ts), con una base y un WhatsApp falsos.
// No toca la base real ni manda nada; todos los números son inventados. Correr (Node 22.18 o más): node herramientas/prueba-aviso-mabel.mjs
import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';

// ─── Base y WhatsApp falsos ───
const B = { config: {}, ajustes: [], mensajes: [], candados: {}, derivados: 0, falla: {} };
const W = { mandados: [], falla: () => false, tira: () => false };
let AHORA = 0;
const consulta = (tabla) => {
  const f = {}; let op = 'sel', val, rango = null, desc = false;
  const res = () => {
    if (B.falla[tabla]) return { data: null, error: { message: 'falla simulada' } };
    if (tabla === 'config') { if (op === 'up') { B.config[val.clave] = { clave: val.clave, valor: structuredClone(val.valor), actualizado: new Date(AHORA).toISOString() }; return { error: null }; } return { data: B.config[f.clave] ?? null, error: null }; }
    if (tabla === 'mabel_ajustes') return { data: B.ajustes, error: null };
    if (tabla === 'mabel_mensajes') {
      let l = B.mensajes.filter((m) => (!f.tel_key || m.tel_key === f.tel_key) && (!f.direccion || m.direccion === f.direccion) && (!f._gte || m.creado >= f._gte));
      if (desc) l = [...l].sort((a, b) => b.creado.localeCompare(a.creado));
      return { data: rango ? l.slice(rango[0], rango[1] + 1) : l, count: l.length, error: null };
    }
    return { data: [], count: 0, error: null };
  };
  const q = { select: () => q, eq: (k, v) => (f[k] = v, q), gte: (k, v) => (f._gte = v, q), order: (k, o) => (desc ||= o?.ascending === false, q), range: (a, b) => (rango = [a, b], q), maybeSingle: () => q, upsert: (v) => (op = 'up', val = v, q), update: () => q, then: (ok, mal) => Promise.resolve(res()).then(ok, mal) };
  return q;
};
globalThis.__sb = { from: consulta, rpc: async (n, a) => {
  if (n === 'tomar_candado') { if ((B.candados[a.p_nombre] ?? -1) >= AHORA) return { data: false }; B.candados[a.p_nombre] = AHORA + a.p_segundos * 1000; return { data: true }; }
  if (n === 'soltar_candado') B.candados[a.p_nombre] = AHORA - 1000;
  return { data: null };
} };
globalThis.__derivado = () => { B.derivados++; };
globalThis.Deno = { env: { get: () => undefined } };
globalThis.fetch = async (url, o) => {
  const b = JSON.parse(o.body);
  if (W.tira(b)) throw new Error('sin red');
  const mal = W.falla(b); W.mandados.push({ a: b.to, tipo: b.type, plantilla: b.template?.name, vars: b.template?.components[0].parameters.map((p) => p.text), ok: !mal });
  return { ok: !mal, json: async () => mal ? { error: { message: 'no' } } : { messages: [{ id: 'x' }] } };
};
registerHooks({
  resolve: (s, c, n) => s === './tools.ts' ? { url: 'falso:tools', shortCircuit: true } : n(s, c),
  load: (u, c, n) => u === 'falso:tools' ? { format: 'module', shortCircuit: true, source: 'export const sb = globalThis.__sb; export const registrarDerivado = async () => globalThis.__derivado();' } : n(u, c),
});
const RealDate = Date; globalThis.Date = class extends RealDate { constructor(...a) { a.length ? super(...a) : super(AHORA); } static now() { return AHORA; } };
const caida = await import('../supabase/functions/whatsapp-webhook/caida.ts');
const pausa = await import('../supabase/functions/whatsapp-webhook/pausa.ts');

const A1 = '91000001', A2 = '91000002', C1 = '92000001', C2 = '92000002', C3 = '92000003', EQ = '93000001';
const uy = (s) => RealDate.parse(s.replace(' ', 'T') + ':00-03:00');
const limpiar = (tel = A1) => { B.config = {}; B.ajustes = tel ? [{ clave: 'AVISO_TEL', valor: tel }, { clave: 'WHATSAPP_PHONE_NUMBER_ID', valor: '1' }] : []; B.mensajes = []; B.candados = {}; B.derivados = 0; B.falla = {}; W.mandados = []; W.falla = () => false; W.tira = () => false; };
const msg = (tel_key, direccion, cuando, texto = 'Hola, ¿cuánto sale?', tipo = 'text') => B.mensajes.push({ tel_key, direccion, tipo, texto, creado: new RealDate(uy(cuando)).toISOString() });
const pausar = (cuando) => { B.config.mabelActiva = { clave: 'mabelActiva', valor: false, actualizado: new RealDate(uy(cuando)).toISOString() }; };
const AUTO = /Formas de pago/i;
const corrida = async (cuando, cfg = {}, o = {}) => { AHORA = uy(cuando); const c = { mabelActiva: false, avisoPausaMin: 60, avisoPausa: B.config.avisoPausa?.valor, ...cfg }; return await pausa.avisarPausa(c, { ausente: false, solo: [], noClientas: async () => [EQ], automatico: AUTO, ...o }); };
const buenos = () => W.mandados.filter((m) => m.ok);
let n = 0; const prueba = async (nombre, f, tel) => { limpiar(tel); await f(); n++; console.log('✓ ' + nombre); };

// ─── Aviso a varios números ───
await prueba('Un solo número: igual que antes (plantilla, mismo texto de canal)', async () => {
  assert.equal(await caida.avisarYoan('Mabel no puede responder: x', 4), 'plantilla');
  assert.deepEqual(W.mandados, [{ a: '598' + A1, tipo: 'template', plantilla: 'emma_aviso_sistema', vars: ['Mabel no puede responder: x', '4'], ok: true }]);
});
await prueba('Sin número: solo cartel', async () => { assert.equal(await caida.avisarYoan('x', 1), 'solo cartel (falta AVISO_TEL)'); assert.equal(W.mandados.length, 0); }, '');
await prueba('AVISO_TEL con comas, en cualquier formato y sin repetir', async () => {
  await caida.avisarYoan('x', 1); assert.deepEqual(W.mandados.map((m) => m.a).sort(), ['598' + A1, '598' + A2]);
}, '0' + A1 + ', +598 ' + A2 + ',' + A1);
await prueba('config.avisoMabelTels suma números', async () => {
  B.config.avisoMabelTels = { valor: [A2, { tel: '0' + A1 }] }; await caida.avisarYoan('x', 1);
  assert.deepEqual(W.mandados.map((m) => m.a).sort(), ['598' + A1, '598' + A2]);
});
await prueba('Falla un número (rechazo o sin red): el otro sale igual', async () => {
  W.falla = (b) => b.to.endsWith(A1); let c = await caida.avisarYoan('x', 1);
  assert.match(c, /…001: solo cartel .* · …002: plantilla/); assert.equal(buenos().length, 1);
  W.falla = () => false; W.tira = (b) => b.to.endsWith(A1); c = await caida.avisarYoan('x', 1);
  assert.match(c, /…001: solo cartel \(error: sin red\) · …002: plantilla/);
}, A1 + ',' + A2);
await prueba('Sin plantilla aprobada: texto solo al que escribió en 24 h', async () => {
  AHORA = uy('2026-12-10 12:00'); msg(A2, 'in', '2026-12-10 09:00'); W.falla = (b) => b.type === 'template';
  assert.match(await caida.avisarYoan('x', 1), /…001: solo cartel .* · …002: texto/); assert.deepEqual(buenos().map((m) => m.a), ['598' + A2]);
}, A1 + ',' + A2);
await prueba('Caída: un aviso por hora a cada número y un solo derivado', async () => {
  AHORA = uy('2026-12-10 12:00'); for (let i = 0; i < 4; i++) { await caida.apiError('credito', 'x'); AHORA += 10 * 60e3; }
  assert.equal(W.mandados.length, 2); assert.equal(B.derivados, 1);
  AHORA = uy('2026-12-10 13:01'); await caida.apiError('credito', 'x'); assert.equal(W.mandados.length, 4);
}, A1 + ',' + A2);

// ─── Aviso de pausa ───
await prueba('Apagado por defecto (sin avisoPausaMin) o con Mabel activa', async () => {
  pausar('2026-12-20 10:00'); msg(C1, 'in', '2026-12-20 10:30');
  for (const v of [undefined, 0, null, '']) assert.equal(await corrida('2026-12-20 15:00', { avisoPausaMin: v }), null);
  assert.equal(await corrida('2026-12-20 15:00', { mabelActiva: true }), null); assert.equal(W.mandados.length, 0);
});
await prueba('Espera los 60 minutos y cuenta solo las que quedaron sin respuesta', async () => {
  pausar('2026-12-20 10:00');
  msg(C1, 'in', '2026-12-20 10:10'); msg(C1, 'in', '2026-12-20 10:11', 'gracias bella 🫶');                 // espera: el "gracias" no tapa la pregunta
  msg(C2, 'in', '2026-12-20 10:12'); msg(C2, 'echo', '2026-12-20 10:20', 'Sale $790'); msg(C2, 'in', '2026-12-20 10:21', 'Gracias!!'); // contestada
  msg(C3, 'in', '2026-12-20 10:13', '[imagen]', 'image'); msg(C3, 'out', '2026-12-20 10:30', 'Recordatorio', 'plantilla'); msg(C3, 'echo', '2026-12-20 10:31', 'Formas de pago: …'); // espera: lo automático no es respuesta
  msg(EQ, 'in', '2026-12-20 10:14'); msg('99000123', 'in', '2026-12-20 10:14'); msg('92000009', 'in', '2026-12-20 09:00'); // equipo, prueba, anterior a la pausa
  assert.equal(await corrida('2026-12-20 10:55'), null);
  assert.equal(await corrida('2026-12-20 11:00'), '2 esperando · plantilla');
  assert.deepEqual(W.mandados[0].vars, ['Mabel sigue en pausa desde las 10:00, hay 2 clientas esperando', '2']);
});
await prueba('Nadie esperando: no avisa; cuando alguien escribe, sí (1 clienta)', async () => {
  pausar('2026-12-20 10:00'); assert.equal(await corrida('2026-12-20 12:00'), null);
  msg(C1, 'in', '2026-12-20 12:01'); await corrida('2026-12-20 12:05'); assert.match(W.mandados[0].vars[0], /hay 1 clienta esperando$/);
});
await prueba('mabelSolo: solo cuentan esos números', async () => {
  pausar('2026-12-20 10:00'); msg(C1, 'in', '2026-12-20 10:10'); msg(C2, 'in', '2026-12-20 10:10');
  assert.match(await corrida('2026-12-20 12:00', {}, { solo: [C2] }), /^1 esperando/);
});
await prueba('Como la del 20 al 21/12: corriendo cada minuto sale cada 3 h, nada de noche, y a las 8', async () => {
  pausar('2026-12-20 16:54'); msg(C1, 'in', '2026-12-20 17:00'); const horas = [];
  for (let t = uy('2026-12-20 16:54'); t <= uy('2026-12-21 15:38'); t += 60e3) { const h = new RealDate(t - 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' '); if (await corrida(h)) horas.push(h.slice(8)); }
  assert.deepEqual(horas, ['20 17:55', '20 20:55', '21 08:00', '21 11:00', '21 14:00']);
  assert.equal(W.mandados.length, 5); assert.match(W.mandados[2].vars[0], /desde el 20\/12 a las 16:54, hay 1 clienta/);
});
await prueba('Dos corridas a la vez: un solo aviso', async () => {
  pausar('2026-12-20 10:00'); msg(C1, 'in', '2026-12-20 10:10'); await Promise.all([corrida('2026-12-20 12:00'), corrida('2026-12-20 12:00'), corrida('2026-12-20 12:00')]);
  assert.equal(W.mandados.length, 1);
});
await prueba('Pausar de nuevo enseguida no salta el tope de 3 h', async () => {
  pausar('2026-12-20 10:00'); msg(C1, 'in', '2026-12-20 10:10'); await corrida('2026-12-20 11:00');
  pausar('2026-12-20 11:30'); msg(C1, 'in', '2026-12-20 11:40'); assert.equal(await corrida('2026-12-20 13:00'), null); assert.ok(await corrida('2026-12-20 14:00'));
});
await prueba('No salió por ningún lado: reintenta a los 15 min, no cada minuto; si sale uno, espera 3 h', async () => {
  pausar('2026-12-20 10:00'); msg(C1, 'in', '2026-12-20 10:10'); W.falla = () => true;
  await corrida('2026-12-20 11:00'); const k = W.mandados.length; await corrida('2026-12-20 11:05'); await corrida('2026-12-20 11:10'); assert.equal(W.mandados.length, k);
  W.falla = (b) => b.to.endsWith(A1); assert.ok(await corrida('2026-12-20 11:15')); assert.equal(buenos().length, 1);
  assert.equal(await corrida('2026-12-20 11:30'), null); assert.equal(await corrida('2026-12-20 14:10'), null); assert.ok(await corrida('2026-12-20 14:15'));
}, A1 + ',' + A2);
await prueba('Pausa a propósito: avisoPausaHasta (día, hora de Uruguay, ISO) y modo ausente', async () => {
  pausar('2026-12-20 10:00'); msg(C1, 'in', '2026-12-20 10:10');
  for (const h of ['2026-12-20', '2026-12-20 15:00', '2026-12-20T18:00:00Z', '2026-12-25']) assert.equal(await corrida('2026-12-20 14:55', { avisoPausaHasta: h }), null, h);
  assert.equal(await corrida('2026-12-20 14:55', {}, { ausente: true }), null); assert.equal(W.mandados.length, 0);
  assert.ok(await corrida('2026-12-20 15:00', { avisoPausaHasta: '2026-12-20 15:00' }));
});
await prueba('Más de 1000 mensajes: los lee todos', async () => {
  pausar('2026-12-20 10:00'); msg(C1, 'in', '2026-12-20 10:01'); for (let i = 0; i < 1500; i++) msg(C2, i % 2 ? 'in' : 'echo', '2026-12-20 10:30');
  msg(C2, 'echo', '2026-12-20 10:40'); assert.match(await corrida('2026-12-20 12:00'), /^1 esperando/);
});
await prueba('Falla la base: error, sin aviso y sin gastar el candado', async () => {
  pausar('2026-12-20 10:00'); msg(C1, 'in', '2026-12-20 10:10'); B.falla.mabel_mensajes = true; await assert.rejects(corrida('2026-12-20 12:00')); assert.equal(W.mandados.length, 0);
  B.falla = {}; assert.ok(await corrida('2026-12-20 12:05'));
});
await prueba('Quien recibe el aviso y contesta no cuenta como clienta esperando', async () => {
  pausar('2026-12-20 10:00'); msg(A1, 'in', '2026-12-20 11:10', 'ok, ya lo miro'); assert.equal(await corrida('2026-12-20 14:00'), null); assert.equal(W.mandados.length, 0);
});
await prueba('config.avisoMabelTels con números mal escritos o vacíos: no se manda a otro número', async () => {
  B.config.avisoMabelTels = { valor: ['0910000', '5491100000000', '', null, {}, 'hola', '0' + A2] }; await caida.avisarYoan('x', 1); assert.deepEqual(W.mandados.map((m) => m.a).sort(), ['598' + A1, '598' + A2]);
});
console.log(`\n${n} pruebas bien`);
