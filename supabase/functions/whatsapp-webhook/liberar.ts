// Liberaciones de pedidos (10/12/2026, v135). Lo usa Mabel (app.ts): herramienta liberar_pedido, el contexto de cada charla
// (pago pendiente primero, tono serio después de una liberación, marca 💳) y el repaso de cada minuto (aviso a la clienta cuando el
// equipo libera un pedido sin pagar).
//
// · Ficha de la clienta: datos.liberaciones = [{ pid, num, fecha, ts, motivo, detalle?, por }] (solo desde LIB_DESDE).
//   motivo: 'pidio' | 'vencio_pago' | 'vencio_sin_respuesta' | 'error' (lo marca el equipo: no cuenta).
//   datos.pagoMomentoQuitado = { ts, por }: el equipo sacó la marca; cuentan solo las liberaciones posteriores.
// · Marca "💳 Pago en el momento" (marcaPago, la misma cuenta en la app, index.html): 2 puntos. Cada día con liberaciones suma 1;
//   "venció sin responder" suma 2. Se va sola a los 3 meses de la última liberación que cuenta.
// · Aviso a la clienta: un mensaje por clienta y por día. Lo de la charla (pidió liberar) sale como respuesta de Mabel; lo que libera
//   el equipo lo manda el repaso 10 minutos después (si sigue liberado), nunca entre las 23 y las 8. Fuera de las 24 h de WhatsApp,
//   con plantilla (emma_liberado_1 / _2 / _sin_respuesta). Si no sale, queda en Derivados con el texto para mandarlo a mano.
// · Registro de avisos (solo el servidor): config 'liberacionesAvisos' (en prueba 'liberacionesAvisosPrueba') = { pid: { visto, avisado, via, tipo, motivo, tk } }.
import { ultimoVivoDe, esViejo } from './retiros.ts';
import { alertarEquipo } from './alertas.ts';
import { recalcCobraTodo } from './tools.ts';
import { sb, hoyUY, leerConfig, registrarDerivado, pagado, parcialDe, calcTotal, cargarModelos, cargarClienta, guardarPedido, guardarClienta, conReintento, antesDelTotal, moverUno, horaPlazoTxt, pruebaDe, RE_PLAZO, type Ctx } from './tools.ts';
import { leerAjustes, mandar } from './envios.ts';
import { proximoVivoTxt } from './vivo.ts';
import { PLANTILLAS_ENVIOS as PL } from '../whatsapp-plantillas.ts';

export const LIB_DESDE = '2026-12-10';
const TZ = 'America/Montevideo';
const ESPERA_MS = 10 * 60e3;               // lo que libera el equipo se avisa a los 10 min (por si fue sin querer y lo vuelve atrás)
const esPrueba = (tk: string) => /^99000\d{3}$/.test(tk);
const esIdPrueba = (id: string) => /^(cb|pb|pw)99000\d{3}/.test(id);
const hhmm = (ms = Date.now()) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
const fechaMs = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(ms));
const restarDias = (f: string, n: number) => new Date(Date.parse(f + 'T12:00:00Z') - n * 864e5).toISOString().slice(0, 10);
const sumarDias = (f: string, n: number) => new Date(Date.parse(f + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const sumarMeses = (f: string, n: number) => { const d = new Date(f + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
const ddmm = (f: string) => { const d = new Date(String(f).slice(0, 10) + 'T12:00:00Z'); return d.getUTCDate() + '/' + (d.getUTCMonth() + 1); };
const pesos = (n: number) => '$' + Math.round(n).toLocaleString('es-UY').replace(/,/g, '.');
const ahoraMs = () => { const v = pruebaDe('ahoraPrueba'); const t = v ? Date.parse(String(v)) : NaN; return Number.isFinite(t) ? t : Date.now(); };

export const MOTIVOS_LIB: Record<string, string> = { pidio: 'Pidió liberar', vencio_pago: 'Venció sin pagar', vencio_sin_respuesta: 'Venció sin responder', error: 'Error del equipo' };

// ─── Marca 💳 (misma cuenta que marcaPago de la app) ────────────────
export function marcaPago(d: any, hoy = hoyUY()): { activa: boolean; desde: string; motivo: string; vence: string; puntos: number } {
  const q = String(d?.pagoMomentoQuitado?.ts || '');
  const ev = (Array.isArray(d?.liberaciones) ? d.liberaciones : []).filter((x: any) => x && x.motivo !== 'error' && String(x.fecha || '') >= LIB_DESDE && (!q || String(x.ts || x.fecha) > q));
  const dias = new Map<string, number>();
  for (const x of ev) dias.set(x.fecha, Math.max(dias.get(x.fecha) || 0, x.motivo === 'vencio_sin_respuesta' ? 2 : 1));
  let puntos = 0, desde = '', motivo = '', ultima = '';
  for (const [f, w] of [...dias.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const antes = puntos; puntos += w; ultima = f;
    if (!desde && puntos >= 2) { desde = f; motivo = w === 2 && antes === 0 ? 'liberó sin responder' : 'liberó 2 veces'; }
  }
  const vence = ultima ? sumarMeses(ultima, 3) : '';
  return { activa: !!desde && hoy < vence, desde, motivo, vence, puntos };
}
/** Qué mensaje le toca por una liberación nueva de hoy: primera, segunda (o más) o sin respuesta. */
function tipoPara(d: any, motivo: string, fecha: string): 'primera' | 'segunda' | 'sin_respuesta' {
  if (motivo === 'vencio_sin_respuesta') return 'sin_respuesta';
  const antes = marcaPago({ ...d, liberaciones: (d?.liberaciones || []).filter((x: any) => x && String(x.fecha || '') < fecha) }, fecha);
  return antes.puntos >= 1 ? 'segunda' : 'primera';
}
const RESP_AUTOMATICA = /(mensaje autom[aá]tico|respuesta autom[aá]tica|gracias por (comunicarte|contactarte|tu mensaje)|en breve te (respondemos|contestamos)|nuestro horario de atenci[oó]n)/i;
const elPedido = (nums: number[]) => nums.length > 1 ? 'los pedidos ' + nums.slice(0, -1).map((n) => '#' + n).join(', ') + ' y #' + nums[nums.length - 1] : 'el pedido #' + nums[0];
const CARINO = 'Te cuento, con cariño: cada prenda que se aparta en el vivo es una prenda que otra clienta no pudo comprar, y para nosotras es trabajo. Te pedimos que para la próxima pidas solo lo que vas a poder abonar 🙏';
const EN_EL_MOMENTO = 'A partir de ahora, para apartarte prendas en el vivo vamos a necesitar que las abones en el momento.';
/** Texto de la charla (cuando lo pide ella). */
export function textoLiberacion(tipo: string, nums: number[], pidio: boolean): string {
  if (tipo === 'sin_respuesta') return `Te liberamos ${elPedido(nums)} porque no recibimos respuesta ni pago. ${EN_EL_MOMENTO}`;
  if (tipo === 'segunda') return `Te liberamos ${elPedido(nums)}. Como no es la primera vez, a partir de ahora, para apartarte prendas en el vivo vamos a necesitar que las abones en el momento.`;
  return pidio ? `Listo, ${nums.length > 1 ? 'los' : 'lo'} liberamos. ${CARINO}` : `Te liberamos ${elPedido(nums)} porque venció el plazo de pago. ${CARINO}`;
}
const PLANTILLA_DE: Record<string, string> = { primera: 'emma_liberado_1', segunda: 'emma_liberado_2', sin_respuesta: 'emma_liberado_sin_respuesta' };

// ─── Registro de avisos (config, solo servidor) ─────────────────────
const claveReg = (prueba: boolean) => prueba ? 'liberacionesAvisosPrueba' : 'liberacionesAvisos';
async function leerReg(prueba: boolean): Promise<Record<string, any>> {
  const { data } = await sb.from('config').select('valor').eq('clave', claveReg(prueba)).maybeSingle();
  return data?.valor && typeof data.valor === 'object' ? { ...data.valor } : {};
}
async function guardarReg(prueba: boolean, reg: Record<string, any>) {
  const corte = new Date(Date.now() - 45 * 864e5).toISOString();
  for (const [k, v] of Object.entries(reg)) if (String((v as any)?.visto || '') < corte) delete reg[k];
  await sb.from('config').upsert({ clave: claveReg(prueba), valor: reg, actualizado: new Date().toISOString() }, { onConflict: 'clave' });
}
/** Modo prueba: borra del registro lo de ese número. */
export async function limpiarRegPrueba(telKey: string) {
  const reg = await leerReg(true); let cambio = false;
  for (const k of Object.keys(reg)) if (k.startsWith('pb' + telKey) || reg[k]?.tk === telKey) { delete reg[k]; cambio = true; }
  if (cambio) await guardarReg(true, reg);
}

/** Suma las liberaciones a la ficha (una por pedido) y devuelve el tipo de mensaje que le toca. */
async function anotarEnFicha(cid: string, items: { pid: string; num: number; fecha: string; motivo: string; detalle?: string; por: string }[]): Promise<{ tipo: 'primera' | 'segunda' | 'sin_respuesta'; ficha: any }> {
  let tipo: any = 'primera', ficha: any = null;
  await conReintento(async () => {
    const { data: row } = await sb.from('clientas').select('*').eq('id', cid).single();
    const d = JSON.parse(JSON.stringify(row!.datos || {}));
    const motivo = items.some((x) => x.motivo === 'vencio_sin_respuesta') ? 'vencio_sin_respuesta' : items[0].motivo;
    tipo = tipoPara(d, motivo, items[0].fecha);
    const l: any[] = Array.isArray(d.liberaciones) ? d.liberaciones : [];
    const ts = new Date().toISOString();
    for (const x of items) if (!l.some((y) => y && y.pid === x.pid)) l.push({ pid: x.pid, num: x.num, fecha: x.fecha, ts, motivo: x.motivo, ...(x.detalle ? { detalle: String(x.detalle).slice(0, 200) } : {}), por: x.por });
    d.liberaciones = l.slice(-50);
    await guardarClienta(row, d);
    ficha = d;
  });
  return { tipo, ficha };
}

// ─── Herramienta liberar_pedido (la clienta lo pide) ────────────────
export const HERR_LIBERAR = {
  name: 'liberar_pedido',
  description: 'La clienta pide liberar o cancelar su pedido (no lo quiere o no lo va a pagar). Primero sin confirmado: si se puede, devuelve la pregunta de confirmación para mandarle tal cual. Recién con un sí claro a esa pregunta, de nuevo con confirmado=true: libera (las prendas vuelven a la venta) y devuelve el mensaje para ella. Si no se puede, dice que la pases a Yanaina.',
  input_schema: { type: 'object', properties: {
    confirmado: { type: 'boolean', description: 'true solo si la clienta contestó que sí a la pregunta "¿Confirmás que lo liberamos?" que le mandaste' },
    numero: { type: 'number', description: 'Número del pedido, si tiene más de uno y dijo cuál' },
    motivo: { type: 'string', description: 'Lo que dijo como motivo, si dio uno (corto, con sus palabras)' },
  } },
};
const RE_SI = /^\s*(s[ií]+|dale|confirmo|ok(ey|a)?|okk*|de una|claro|s[ií],? (dale|confirmo|por favor|liberalo|libéralo|gracias)|confirmado|bueno|perfecto|liberalo|libéralo)(?![\p{L}\d])/iu; // sin \b: con tilde ("sí") \b no corta
// 10/12: "voy a buscar", "paso mañana", "llevo efectivo", "te transfiero"…: ya dice que viene, retira o paga
const RE_VIENE = /(?<![\p{L}\d])(voy|vengo|paso|pasar[eé]|ir[eé]|retiro|retirar[eé]?|lo busco|la busco|a buscar|buscarlo|buscarla|llevo|pago|pagar[eé]|abono|abonar[eé]|transfiero|transferir[eé]|te transfiero|efectivo|ya pagu[eé]|ya transfer[ií]|estoy afuera|estoy en la puerta|ya llegu[eé]|estoy llegando)(?![\p{L}\d])/iu; // 30/12: "estoy afuera" también es que viene
const RE_PIDE_LIBERAR = /(?<![\p{L}\d])(liber[aá](lo|la|r)?|cancel[aá](lo|la|r)?|no lo (quiero|voy a (pagar|poder))|no la (quiero|voy a (pagar|poder))|no (voy|puedo) (a )?pagar(lo|la)?|sac[aá](lo|la)|ya no lo quiero)(?![\p{L}\d])/iu; // 30/12 (prueba: sin "déjalo" ni "sacame", que salían en "dejalo en la puerta" y "sacame una duda")
const RE_NO = /(?<![\p{L}\d])(no|nop|espera|esperá|mejor no|todav[ií]a no|pens[aá]ndolo|ma[nñ]ana te)(?![\p{L}\d])/iu;

export async function liberarPedido(ctx: Ctx, a: any = {}) {
  await cargarClienta(ctx);
  const aYanaina = (por: string) => ({ ok: false, no_se_puede: true, por, que_hacer: 'No lo liberes vos: pasá a Yanaina (pedido) con "Pide liberar el pedido: ' + por + '".' });
  if (!ctx.clientas.length) return aYanaina('no tiene ficha');
  const ids = ctx.clientas.map((c) => c.id);
  const { data } = await sb.from('pedidos').select('*').in('clienta_id', ids).eq('borrado', false).in('estado', ['pendiente', 'listo', 'guardado']);
  const abiertos = (data || []).filter((r: any) => !r.datos?.cambio);
  if (!abiertos.length) return aYanaina('no tiene pedidos abiertos');
  let objetivo = abiertos;
  if (a.numero) { objetivo = abiertos.filter((r: any) => +r.datos?.num === +a.numero); if (!objetivo.length) return aYanaina('el pedido #' + a.numero + ' no figura abierto'); }
  else if (abiertos.length > 1) return { ok: false, elegir: true, pedidos: abiertos.map((r: any) => r.datos?.num), que_hacer: 'Tiene más de un pedido abierto: preguntale cuál quiere liberar (nombrándolos), sin liberar nada todavía.' };
  await cargarModelos(objetivo);
  const lids = [...new Set(objetivo.map((r: any) => r.live_id))];
  const lives = new Map<string, any>(); if (lids.length) { const { data: ls } = await sb.from('lives').select('id,nombre,fecha,datos').in('id', lids); (ls || []).forEach((l: any) => lives.set(l.id, l)); }
  const { data: pg } = await sb.from('pagos').select('pedido_id').in('pedido_id', objetivo.map((r: any) => r.id)).eq('borrado', false);
  const conPago = new Set((pg || []).map((x: any) => x.pedido_id));
  for (const r of objetivo) {
    const p = r.datos || {};
    if (r.estado !== 'pendiente') return aYanaina('#' + p.num + ' está ' + r.estado);
    if (pagado(p) || parcialDe(p) > 0 || conPago.has(r.id)) return aYanaina('#' + p.num + ' tiene un pago');
    if (+p.saldoAplicado > 0) return aYanaina('#' + p.num + ' usa saldo a favor');
    if (p.guardadoSinPagar || p.plazoLibre) return aYanaina('#' + p.num + ' está guardado o con plazo libre');
    if (await antesDelTotal(ctx, [r], lives)) return aYanaina('todavía no se le mandó el total de #' + p.num);
  }
  const nums = objetivo.map((r: any) => +r.datos.num).sort((x, y) => x - y);
  const { data: cv } = await sb.from('conversaciones').select('datos').eq('id', ctx.telKey).maybeSingle();
  const cd = cv?.datos || {};
  const pregunta = nums.length > 1 ? `¿Confirmás que liberamos ${elPedido(nums)}? Las prendas vuelven a la venta.` : '¿Confirmás que lo liberamos? Las prendas vuelven a la venta.';
  if (!a.confirmado) {
    await sb.from('conversaciones').upsert({ id: ctx.telKey, datos: { ...cd, liberarPend: { nums, ts: new Date().toISOString() } }, borrado: false });
    return { ok: true, falta_confirmar: true, pregunta, que_hacer: 'Mandale exactamente la pregunta y esperá su respuesta. No liberes todavía. Liberá recién con un sí claro (liberar_pedido con confirmado=true). No intentes convencerla.' };
  }
  const pend = cd.liberarPend, ult = String((ctx.textos || []).filter((t) => String(t || '').trim()).slice(-1)[0] || '');
  const vigente = pend && Date.now() - Date.parse(pend.ts) < 30 * 60e3 && JSON.stringify(pend.nums) === JSON.stringify(nums);
  if (!vigente) return { ok: false, sin_pregunta: true, pregunta, que_hacer: 'No liberaste nada: antes hay que preguntarle. Mandale exactamente la pregunta y esperá.' };
  if (!RE_SI.test(ult) || RE_NO.test(ult)) return { ok: false, no_es_si_claro: true, que_hacer: 'Su respuesta no es un sí claro: no liberaste nada. Si quiere seguir con el pedido, seguí normal; si no queda claro, repetí la pregunta: "' + pregunta + '".' };
  // Liberar: las prendas vuelven al stock (un movimiento por unidad, igual que la app) y el pedido queda ❌ liberado.
  const hoy = hoyUY(), ts = new Date().toISOString(), hechos: number[] = [];
  for (const r of objetivo) {
    await conReintento(async () => {
      const { data: f } = await sb.from('pedidos').select('*').eq('id', r.id).single();
      const p = JSON.parse(JSON.stringify(f!.datos || {}));
      if (f!.estado !== 'pendiente' || pagado(p)) return;
      for (const pr of p.prendas || []) if (pr?.stockId) for (let k = 0; k < Math.max(1, +pr.qty || 1); k++) await moverUno(pr.stockId, 1, 'liberado', r.id);
      p.estado = 'liberado'; p.fechas = p.fechas || {}; p.fechas.liberado = hoy; p.deudaSaldada = false;
      p.libInfo = { motivo: 'pidio', ...(a.motivo ? { detalle: String(a.motivo).slice(0, 200) } : {}), ts, por: 'Mabel' };
      const linea = '❌ Liberado por Mabel: la clienta lo pidió' + (a.motivo ? ' (' + String(a.motivo).slice(0, 120) + ')' : '');
      p.notas = p.notas ? String(p.notas) + '\n' + linea : linea;
      await guardarPedido(f, p);
      hechos.push(+p.num);
    });
  }
  if (!hechos.length) return aYanaina('el pedido cambió mientras se liberaba');
  for (const cid of new Set(objetivo.map((r: any) => r.clienta_id).filter(Boolean))) await recalcCobraTodo(cid as string).catch(() => null); // 30/12
  const cid = objetivo[0].clienta_id;
  const { tipo } = await anotarEnFicha(cid, objetivo.filter((r: any) => hechos.includes(+r.datos.num)).map((r: any) => ({ pid: r.id, num: +r.datos.num, fecha: hoy, motivo: 'pidio', detalle: a.motivo || '', por: 'Mabel' })));
  const prueba = esPrueba(ctx.telKey), reg = await leerReg(prueba);
  for (const r of objetivo) if (hechos.includes(+r.datos.num)) reg[r.id] = { visto: ts, avisado: ts, via: 'charla', tipo, motivo: 'pidio', tk: ctx.telKey };
  await guardarReg(prueba, reg);
  const nd = { ...cd }; delete nd.liberarPend;
  await sb.from('conversaciones').upsert({ id: ctx.telKey, datos: nd, borrado: false });
  const texto = textoLiberacion(tipo, hechos.sort((x, y) => x - y), true);
  return { ok: true, liberados: hechos, mensaje_para_la_clienta: texto, que_hacer: 'Mandale exactamente mensaje_para_la_clienta, sin agregar nada (ni "bella" ni otro emoji).' };
}

// ─── Repaso: avisar lo que liberó el equipo ─────────────────────────
// 10/12 · Modo limpieza (Mabel → Ajustes, config.modoLimpieza; prendido salvo que valga false): mientras el equipo limpia
// los pedidos viejos, Mabel no recuerda pagos, no avisa 📋 los viejos, y lo liberado de vivos anteriores al 10/12 no se avisa ni cuenta.
export const LIMPIEZA_CORTE = '2026-12-10';
export async function modoLimpieza(cfg?: Record<string, any>): Promise<boolean> {
  if (cfg && 'modoLimpieza' in cfg) return cfg.modoLimpieza !== false;
  return (await leerConfig()).modoLimpieza !== false;
}

export async function revisarLiberados(opt: { soloClienta?: string; simular?: boolean; sinEspera?: boolean } = {}): Promise<any[]> {
  const prueba = !!opt.soloClienta && esIdPrueba(opt.soloClienta);
  const ahora = ahoraMs(), hoy = fechaMs(ahora), hechos: any[] = [];
  const desde = [LIB_DESDE, restarDias(hoy, 3)].sort().pop()!;
  let q = sb.from('pedidos').select('id,clienta_id,live_id,num,estado,datos,actualizado').eq('borrado', false).eq('estado', 'liberado').gte('datos->fechas->>liberado', desde).limit(200);
  if (opt.soloClienta) q = q.eq('clienta_id', opt.soloClienta);
  const { data, error } = await q;
  if (error) return [{ liberados: 'error ' + error.message }];
  const filas = (data || []).filter((r: any) => (prueba || !esIdPrueba(r.id)) && !r.datos?.cambio && !pagado(r.datos || {}) && parcialDe(r.datos) === 0);
  if (!filas.length) return hechos;
  const reg = await leerReg(prueba); let cambio = false;
  const nowIso = new Date(ahora).toISOString();
  for (const r of filas) if (!reg[r.id]) { reg[r.id] = { visto: nowIso }; cambio = true; }
  const h = hhmm(ahora), deNoche = h >= '23:00' || h < '08:00';
  const listos = filas.filter((r: any) => !reg[r.id].avisado && (opt.sinEspera || ahora - Date.parse(reg[r.id].visto) >= ESPERA_MS));
  // 30/12: pedido que pagaba todo al cadete liberado a mano: no sale el aviso de 'venció el pago' (no debía nada antes); avisa al equipo.
  for (const r of listos.filter((r: any) => r.datos?.cadeteCobraTodo && !r.datos?.libError)) {
    reg[r.id] = { ...reg[r.id], avisado: nowIso, via: 'no (pagaba todo al cadete)' }; cambio = true; r.datos = { ...r.datos, libError: true, _cobraTodo: true };
    try { const { data: cl } = await sb.from('clientas').select('*').eq('id', r.clienta_id).maybeSingle(); const tk = String(cl?.tel_key || ''); if (tk && !opt.simular) await registrarDerivado(tk, cl, `Liberaron el pedido #${r.datos.num}, que iba a pagarle todo al cadete. No le mandé el aviso de pago vencido: avisale vos qué pasó`, 'pago', true, 'regla'); } catch (_) { /* sigue */ }
  }
  // Error del equipo (marcado en la app antes del aviso): no se avisa ni cuenta.
  for (const r of listos.filter((r: any) => r.datos?.libError)) { reg[r.id] = { ...reg[r.id], avisado: nowIso, via: 'no (error del equipo)' }; cambio = true; }
  // Modo limpieza: lo de vivos anteriores al 10/12 no se avisa ni cuenta para la marca (no se anota en la ficha).
  if (listos.length && await modoLimpieza()) {
    const lids = [...new Set(listos.map((r: any) => r.live_id))];
    const { data: ls } = await sb.from('lives').select('id,fecha').in('id', lids);
    const fl = new Map((ls || []).map((l: any) => [l.id, String(l.fecha || '').slice(0, 10)]));
    for (const r of listos.filter((r: any) => !r.datos?.libError && (fl.get(r.live_id) || '') < LIMPIEZA_CORTE)) { reg[r.id] = { ...reg[r.id], avisado: nowIso, via: 'no (modo limpieza: vivo anterior al 10/12)' }; r.datos = { ...r.datos, libError: true, _limpieza: true }; cambio = true; }
  }
  const porClienta = new Map<string, any[]>();
  for (const r of listos.filter((r: any) => !r.datos?.libError)) { const l = porClienta.get(r.clienta_id) || []; l.push(r); porClienta.set(r.clienta_id, l); }
  if (porClienta.size && deNoche) { if (cambio) await guardarReg(prueba, reg); return [{ liberados: porClienta.size + ' para avisar a las 8:00' }]; }
  const A = porClienta.size && !opt.simular ? await leerAjustes() : {};
  for (const [cid, rs] of porClienta) {
    try {
      const { data: cl } = await sb.from('clientas').select('*').eq('id', cid).maybeSingle();
      const tk = String(cl?.tel_key || '');
      // ¿Escribió algo desde que se le mandó el total? (no = "venció sin responder")
      let respondio = true;
      if (tk) {
        const lids = [...new Set(rs.map((r: any) => r.live_id))];
        const { data: ls } = await sb.from('lives').select('id,fecha').in('id', lids);
        const fl = new Map((ls || []).map((l: any) => [l.id, String(l.fecha || '').slice(0, 10)]));
        const base = rs.map((r: any) => String(r.datos?.totalAPI || r.datos?.web?.creado || (fl.get(r.live_id) ? new Date(fl.get(r.live_id) + 'T00:00:00-03:00').toISOString() : ''))).filter(Boolean).sort()[0] || '';
        // 30/12 (Auditoría, Yoan): "no contesta nada, absolutamente nada". No cuentan reacciones, ediciones, mensajes del sistema ni respuestas
        // automáticas de otro negocio; sí cuenta lo que Mabel no pudo leer (audio, foto, sticker). Un pago anterior al total no cuenta (gt base).
        if (base) { const { data: ins } = await sb.from('mabel_mensajes').select('tipo,texto').eq('tel_key', tk).eq('direccion', 'in').gt('creado', base).limit(30);
          respondio = (ins || []).some((m: any) => !['reaction', 'edit', 'revoke', 'system', 'ephemeral', 'unsupported'].includes(String(m.tipo || '')) && !RESP_AUTOMATICA.test(String(m.texto || ''))); }
      }
      const motivo = respondio ? 'vencio_pago' : 'vencio_sin_respuesta';
      const items = rs.map((r: any) => ({ pid: r.id, num: +r.datos.num, fecha: String(r.datos.fechas?.liberado || hoy).slice(0, 10), motivo, por: 'equipo' }));
      // Un aviso por clienta y por día: si hoy ya se le avisó otra liberación, esta se anota y no se manda otro mensaje.
      const yaHoy = Object.values(reg).some((v: any) => v?.tk === tk && tk && v.avisado && fechaMs(Date.parse(v.avisado)) === hoy && v.via !== 'no (error del equipo)');
      const { tipo } = await anotarEnFicha(cid, items);
      const nums = items.map((x) => x.num).sort((x, y) => x - y);
      const texto = PL[PLANTILLA_DE[tipo]].texto([elPedido(nums)]); // lo mismo que sale (texto libre o plantilla)
      let via = '', ok = true, err = '';
      if (yaHoy) via = 'no (ya se le avisó hoy)';
      else if (!tk) { via = 'no (sin teléfono)'; ok = false; err = 'sin teléfono'; }
      else if (opt.simular || esPrueba(tk)) via = 'simulado';
      else {
        const e = await mandar(A as any, tk, PLANTILLA_DE[tipo], [elPedido(nums)], { liberado: nums });
        ok = e.ok; via = e.ok ? (e.via || 'texto') : 'falló'; err = e.error || '';
      }
      if (!ok && tk) await registrarDerivado(tk, cl, `❌ Liberado ${elPedido(nums).replace(/^el |^los /, '')}: no le llegó el aviso (${err}). Mandale a mano: "${texto}"`, 'pago', true, 'regla');
      for (const r of rs) reg[r.id] = { ...reg[r.id], avisado: nowIso, via, tipo, motivo, tk };
      cambio = true;
      hechos.push({ clienta: cid, liberados: nums, motivo, tipo, via, ...(err ? { error: err } : {}), texto });
    } catch (e) { hechos.push({ clienta: cid, liberados: 'error ' + String((e as Error).message || e).slice(0, 120) }); }
  }
  if (cambio) await guardarReg(prueba, reg);
  return hechos;
}

// ─── Contexto de la charla ──────────────────────────────────────────
/** Líneas para el contexto de Mabel: pago pendiente primero, tono serio (liberado por no pagar) y marca 💳. */
export async function liberacionContexto(ctx: Ctx, cfg: Record<string, any>, liveActivo: string | null, presentada: boolean): Promise<{ lineas: string[]; serio: boolean; intro: boolean; pendiente: boolean }> {
  const out = { lineas: [] as string[], serio: false, intro: false, pendiente: false };
  if (!ctx.clientas.length) return out;
  const ids = ctx.clientas.map((c) => c.id), ahora = ahoraMs(), hoy = fechaMs(ahora), h = hhmm(ahora);
  const limpieza = await modoLimpieza(cfg);
  const desdeHoy = new Date(hoy + 'T00:00:00-03:00').toISOString();
  const { data: outHoy } = await sb.from('mabel_mensajes').select('texto,creado').eq('tel_key', ctx.telKey).eq('direccion', 'out').gte('creado', new Date(Date.parse(desdeHoy) - 30 * 864e5).toISOString()).order('creado', { ascending: false }).limit(200);
  const dijo = (re: RegExp, desde: string) => (outHoy || []).some((m: any) => String(m.creado) >= desde && re.test(String(m.texto || '')));
  // 1) Pago pendiente (plazo hoy o vencido), antes de cualquier otra cosa.
  const { data: ab } = await sb.from('pedidos').select('*').in('clienta_id', ids).eq('borrado', false).eq('estado', 'pendiente');
  const abiertos = (ab || []).filter((r: any) => !r.datos?.cambio);
  if (abiertos.length) {
    await cargarModelos(abiertos);
    const lids = [...new Set(abiertos.map((r: any) => r.live_id))];
    const lives = new Map<string, any>(); if (lids.length) { const { data: ls } = await sb.from('lives').select('id,nombre,fecha,datos').in('id', lids); (ls || []).forEach((l: any) => lives.set(l.id, l)); }
    const libreCli = ctx.clientas.some((c: any) => c.datos?.plazoLibre);
    const deben: { num: number; falta: number; vencido: boolean; hasta: string; ayer?: boolean }[] = [];
    // 10/12 (caso del #21/#33): solo se le recuerda lo del último vivo en que compró. Lo de vivos anteriores puede haber salido
    // sin marcarse: no se le dice; va una alerta al chat madre para revisarlo.
    const ult = await ultimoVivoDe(ids), viejos: { num: number; vivo: string }[] = [], ultimos: number[] = [], ultDet: string[] = [];
    for (const r of abiertos) {
      const p = r.datos || {}, l = lives.get(r.live_id);
      if (pagado(p) || p.guardadoSinPagar || p.plazoLibre || libreCli || p.esperaPedido || p.cadeteCobraTodo) continue; // 30/12: paga todo al cadete
      if (esViejo(l, ult.get(r.clienta_id))) { viejos.push({ num: +p.num, vivo: ddmm(String(l?.fecha || '').slice(0, 10)) }); continue; }
      ultimos.push(+p.num); ultDet.push('#' + p.num + ' de ' + pesos(Math.max(0, calcTotal(p, l) - parcialDe(p))));
      if (l?.fecha && liveActivo && String(l.fecha).slice(0, 10) === liveActivo) continue; // del vivo en curso: todavía puede sumar
      if (await antesDelTotal(ctx, [r], lives)) continue;
      let vencido = false, hasta = '', ayer = false;
      if (p.web?.pagarHasta) { const t = Date.parse(p.web.pagarHasta); if (!Number.isFinite(t)) continue; if (fechaMs(t) > hoy) continue; vencido = t <= ahora; hasta = horaPlazoTxt(p.web.pagarHasta).replace(/^el \S+ \d+\/\d+/, 'hoy'); }
      else { const fp = String(l?.datos?.fechaPagoISO || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(fp) || fp > hoy) continue;
        // 30/12 (Auditoría, Yoan): a la clienta el plazo es la fecha de pago ("hasta hoy"). La tolerancia hasta las 16 del día siguiente
        // se le dice recién esa mañana si no pagó (igual que la plantilla emma_recordatorio_2), nunca antes.
        const lim = new Date(Date.parse(fp + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10);
        vencido = lim < hoy || (lim === hoy && h >= '16:00');
        const ayerF = new Date(Date.parse(hoy + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10);
        hasta = fp === hoy ? 'hoy' : fp === ayerF ? 'ayer' : 'el ' + fp.slice(8, 10) + '/' + fp.slice(5, 7);
        if (!vencido && fp < hoy) ayer = true;
        // si ya avisó que retira (y paga) dentro del plazo, no se le recuerda el pago
        if (!vencido && p.retiroCuando?.fecha && p.retiroCuando.fecha >= hoy && p.retiroCuando.fecha <= lim) continue; } // 30/12: si el día de retiro ya pasó, se le recuerda
      const falta = Math.max(0, calcTotal(p, l) - parcialDe(p));
      if (falta > 0) deben.push({ num: +p.num, falta, vencido, hasta, ayer });
    }
    // Si ya dice que viene, retira o paga, no se le recuerda nada: se le confirma.
    const viene = (ctx.textos || []).some((t) => RE_VIENE.test(String(t || '')));
    // 30/12 (chats reales #37 del 28/12 y #22 del 19/12): si pide liberar/cancelar o más plazo, no se le recuerda el pago (se atiende lo que pide).
    const pideOtra = (ctx.textos || []).some((t) => RE_PIDE_LIBERAR.test(String(t || '')) || RE_PLAZO.test(String(t || '')));
    if (limpieza) {
      if (deben.length || viejos.length || ultimos.length) out.lineas.push(`MODO LIMPIEZA (el equipo está revisando pedidos viejos que pueden haber salido sin marcarse): no le recuerdes ningún pago, plazo ni deuda, ni de este vivo ni de otros. Si ella pregunta cuánto debe o por un pago, contestale lo justo (${ultDet.length ? 'solo lo del último vivo: ' + ultDet.join(', ') : 'que lo revisa el equipo'}; nunca pedidos de vivos anteriores${viejos.length ? ' como ' + viejos.map((x) => '#' + x.num).join(', ') : ''}), sin reclamarle nada, y pasala a Yanaina para que lo confirme. Si dice o se ve que ya vino, ya lo retiró o ya lo tiene, no menciones el pago.`);
    } else if (deben.length && !viene && !pideOtra && !dijo(/antes que nada: ten[eé]s pendiente|te recuerdo que tu pedido|te recuerdo que tus pedidos|te recuerdo que el plazo de tus? pedidos?/i, desdeHoy)) {
      deben.sort((x, y) => x.num - y.num);
      const lista = deben.map((x) => '#' + x.num + ' de ' + pesos(x.falta)), varios = deben.length > 1;
      const ped = varios ? 'tus pedidos ' + lista.slice(0, -1).join(', ') + ' y ' + lista[lista.length - 1] : 'tu pedido ' + lista[0];
      const todosVencidos = deben.every((x) => x.vencido), alguno = deben.find((x) => !x.vencido), deAyer = deben.some((x) => !x.vencido && x.ayer);
      const txt = deAyer && !todosVencidos
        ? `Te recuerdo que ${ped} era para abonar hasta ayer. ${varios ? 'Podés pagarlos' : 'Podés pagarlo'} hasta hoy a las 16, después se ${varios ? 'liberan' : 'libera'} 🫶`
        : todosVencidos
        ? `Te recuerdo que el plazo de ${ped} venció${new Set(deben.map((x) => x.hasta)).size === 1 ? ' ' + deben[0].hasta : ''}. Si ${varios ? 'los' : 'lo'} querés, ${varios ? 'abonalos' : 'abonalo'} cuanto antes así no se ${varios ? 'liberan' : 'libera'} 🫶`
        : `Te recuerdo que ${ped} ${varios ? 'los' : 'lo'} podés abonar hasta ${alguno!.hasta} 🫶`;
      out.pendiente = true;
      out.lineas.push(`PAGO PENDIENTE (todavía no se lo dijiste hoy): en tu respuesta${presentada ? '' : ', después de presentarte'}, decile esto tal cual: "${txt}" y contestá lo que preguntó. Una sola vez: no lo repitas en los mensajes siguientes.`);
    } else if (deben.length && viene) {
      out.lineas.push(`YA DICE QUE VIENE O PAGA (${deben.map((x) => '#' + x.num).join(', ')}): no le recuerdes el plazo ni el pago. Confirmale lo que dice.`);
    }
    if (viejos.length && !limpieza) {
      const vs = viejos.sort((x, y) => x.num - y.num);
      out.lineas.push(`PEDIDOS DE VIVOS ANTERIORES (${vs.map((x) => '#' + x.num).join(', ')}): pueden haber salido sin marcarse. No se los menciones ni se los cobres; si ella pregunta por alguno, decile que lo revisa el equipo y pasalo a Yanaina.`);
      const c0 = ctx.clientas[0], nom = String(c0?.nombre || c0?.datos?.nombre || 'Una clienta').trim();
      const ped = vs.map((x) => `#${x.num} (vivo del ${x.vivo})`).join(', ');
      const qu = ultimos.length ? `${viene ? 'viene a retirar o pagar' : 'escribió por'} ${ultimos.sort((a, b) => a - b).map((n) => '#' + n).join(', ')}. Tiene además` : 'escribió. Tiene';
      alertarEquipo('viejos|' + ctx.telKey + '|' + hoy, `📋 ${nom} ${qu} ${vs.length > 1 ? 'los pedidos' : 'el'} ${ped} sin pagar: ¿es real o salió sin marcar?`,
        { tk: ctx.telKey, tipo: 'viejos', pl: [vs.map((x) => x.num).join(', #'), nom, 'pedido de un vivo anterior sin pagar: ¿es real o salió sin marcar?'] }).catch(() => {});
    }
  }
  // 2) Liberado por no pagar en los últimos 30 días: tono serio.
  const { data: lb0 } = await sb.from('pedidos').select('id,num,live_id,datos').in('clienta_id', ids).eq('borrado', false).eq('estado', 'liberado').gte('datos->fechas->>liberado', restarDias(hoy, 30));
  let lb = lb0 || [];
  if (limpieza && lb.length) {
    const { data: ls } = await sb.from('lives').select('id,fecha').in('id', [...new Set(lb.map((r: any) => r.live_id))]);
    const fl = new Map((ls || []).map((l: any) => [l.id, String(l.fecha || '').slice(0, 10)]));
    lb = lb.filter((r: any) => (fl.get(r.live_id) || '') >= LIMPIEZA_CORTE);
  }
  const libs = lb.filter((r: any) => { const p = r.datos || {}; return !p.cambio && !pagado(p) && parcialDe(p) === 0 && !p.deudaSaldada && !p.libError && !p.cadeteCobraTodo && p.libInfo?.motivo !== 'pidio'; }) // 30/12: no se liberó por no pagar
    .sort((x: any, y: any) => String(y.datos.fechas?.liberado || '').localeCompare(String(x.datos.fechas?.liberado || '')));
  if (libs.length) {
    const fl = String(libs[0].datos.fechas?.liberado || '').slice(0, 10);
    const nuevo = abiertos.some((r: any) => String(r.datos?.fechas?.creado || '').slice(0, 10) >= fl);
    if (!nuevo) {
      out.serio = true;
      const nums = libs.filter((r: any) => String(r.datos.fechas?.liberado || '').slice(0, 10) === fl).map((r: any) => +r.datos.num).sort((x: number, y: number) => x - y);
      const reg = await leerReg(esPrueba(ctx.telKey));
      // 30/12 (Auditoría, vivo 4): el aviso de liberado le llega una sola vez; si ya salió (plantilla, texto o charla), cualquier día, no se repite
      const avisadoHoy = libs.some((r: any) => reg[r.id]?.avisado && String(reg[r.id].via || '').match(/texto|plantilla|simulado|charla/));
      const yaDicho = dijo(/se liber[oó] porque no recibimos el pago/i, new Date(fl + 'T00:00:00-03:00').toISOString());
      const pv = proximoVivoTxt(cfg, hoy, h);
      const intro = `${nums.length > 1 ? 'Tus pedidos ' + nums.slice(0, -1).map((n: number) => '#' + n).join(', ') + ' y #' + nums[nums.length - 1] + ' se liberaron' : 'Tu pedido #' + nums[0] + ' se liberó'} porque no recibimos el pago en el plazo. Para los próximos vivos te pedimos que pidas solo lo que vas a poder abonar en fecha.${pv ? ' El próximo vivo es ' + pv + ' en TikTok.' : ''}`;
      out.intro = !yaDicho && !avisadoHoy;
      out.lineas.push(`TONO SERIO (pedido liberado el ${ddmm(fl)} por no pagar): en esta charla no le digas "bella", sin emojis ni corazones, sin "no pasa nada" ni frases para animarla. Correcta y amable, pero seria. Esto manda sobre el TONO de las instrucciones.`
        + (out.intro ? ` En tu próximo mensaje, ${presentada ? 'arrancá con' : 'después de presentarte con "Hola, soy Mabel, la asistente virtual de Emma.", decí'} esto tal cual y después contestá lo que preguntó: "${presentada ? 'Hola. ' : ''}${intro}"` : '')
        + ' Si pregunta por las prendas de ese pedido, no le prometas que vuelven ni que se las guardás. Para consultas de stock, RESPUESTA DE STOCK (ya va sin "bella").');
    }
  }
  // 3) Marca 💳 Pago en el momento.
  const m = ctx.clientas.map((c: any) => marcaPago(c.datos || {}, hoy)).find((x) => x.activa);
  if (m && !dijo(/abonar en el momento|abones en el momento/i, desdeHoy)) {
    out.lineas.push(`PAGO EN EL MOMENTO: esta clienta tiene la marca 💳 desde el ${ddmm(m.desde)} (${m.motivo}). Si escribe por un pedido nuevo o pregunta para comprar en un vivo, recordale una vez, con amabilidad: "Te recuerdo que, para apartarte prendas en el vivo, las tenés que abonar en el momento." No la pases a Yanaina por esto.`);
  }
  return out;
}

// ─── 30/12 (Auditoría, Yoan "Sí a las dos"): la marca 💳 se saca sola si paga a tiempo en 2 vivos seguidos ──────────
// "A tiempo": el pedido de ese vivo quedó pago (pago registrado o completado) antes del vencimiento, el día siguiente a la fecha de pago
// a las 16. "2 vivos seguidos": los dos últimos vivos en los que compró (tuvo un pedido que no es cambio) desde que se activó la marca.
// Un vivo en el que no compró no cuenta ni corta la racha. Si en uno de esos dos vivos no pagó a tiempo, la marca sigue.
// Se guarda como pagoMomentoQuitado { ts, por: 'solo', motivo }: lo mismo que el botón "Sacar marca" de la app, así la app lo lee igual.
// Sacarla a mano y que venza a los 3 meses siguen igual.
export async function revisarMarcaSola(clientaId: string): Promise<boolean> {
  if (!clientaId) return false;
  const { data: c } = await sb.from('clientas').select('*').eq('id', clientaId).maybeSingle();
  if (!c?.datos) return false;
  const m = marcaPago(c.datos);
  if (!m.activa || !m.desde) return false;
  const { data: ps } = await sb.from('pedidos').select('id,live_id,estado,datos,borrado').eq('clienta_id', clientaId).eq('borrado', false);
  const delVivo = (ps || []).filter((r: any) => r.live_id && !r.datos?.cambio && !r.datos?.web);
  if (!delVivo.length) return false;
  const { data: ls } = await sb.from('lives').select('id,fecha,datos').in('id', [...new Set(delVivo.map((r: any) => r.live_id))]);
  const vivos = (ls || []).map((l: any) => ({ id: l.id, fecha: String(l.fecha || '').slice(0, 10), fp: String(l.datos?.fechaPagoISO || '').slice(0, 10) }))
    .filter((l: any) => l.fecha >= m.desde).sort((a: any, b: any) => b.fecha.localeCompare(a.fecha));
  if (vivos.length < 2) return false;
  const aTiempo = (l: any) => {
    const rs = delVivo.filter((r: any) => r.live_id === l.id);
    const lim = new Date((l.fp ? sumarDias(l.fp, 1) : sumarDias(l.fecha, 2)) + 'T16:00:00-03:00').getTime();
    return rs.length > 0 && rs.every((r: any) => pagado(r.datos) && r.estado !== 'liberado' && Date.parse(String(r.datos?.pago?.fecha || '')) <= lim);
  };
  if (!(aTiempo(vivos[0]) && aTiempo(vivos[1]))) return false;
  let hecho = false;
  await conReintento(async () => {
    const { data: f } = await sb.from('clientas').select('*').eq('id', clientaId).single();
    if (!marcaPago(f.datos).activa) return;
    await guardarClienta(f, { ...f.datos, pagoMomentoQuitado: { ts: new Date().toISOString(), por: 'solo', motivo: 'pagó a tiempo en 2 vivos seguidos (' + vivos[1].fecha + ' y ' + vivos[0].fecha + ')' } });
    hecho = true;
  });
  return hecho;
}
