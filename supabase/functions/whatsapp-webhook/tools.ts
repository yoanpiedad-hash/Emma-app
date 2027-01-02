import { AsyncLocalStorage } from 'node:async_hooks';
// Herramientas de Mabel. Replican la lógica de la app (despacho.js, mabel.js, index.html) sobre la base.
// Regla de seguridad: ninguna herramienta recibe teléfono ni id de clienta del modelo. Siempre usan ctx (el número que escribió).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { anotarCambio } from './cambios.ts';
import { BARRIOS_GRISAL } from './barrios.ts';
import { fechaVivo } from './vivo.ts';
import { buscarLocalidad, sucursalDe, deptoCanon, agenciaPideCasa, localidadDeSucursal, DEPARTAMENTOS } from './localidades.ts';
import { enDiciembre, zonaDe, franjaTxt, finFranja, revisarDireccion, telValido, SIN_CADETERIA, FERIADOS_ENVIO, horarioEnFranja, entregaCadete, sumarDias, diaTxt } from './grisal.ts';

export const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

const TZ = 'America/Montevideo';
export const hoyUY = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
export const ahoraTxtUY = () => new Intl.DateTimeFormat('es-UY', { timeZone: TZ, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date());
let _n = 0;
export const uid = (p: string) => p + Date.now().toString(36) + (_n++).toString(36) + Math.random().toString(36).slice(2, 5);
export const telKeyDe = (s: string) => String(s || '').replace(/\D/g, '').slice(-8);
const normB = (t: string) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
// 09/12 (Parte B, caso #17): la lista guarda "Zona / Barrio". Se acepta el nombre completo o solo una de sus partes
// (sin importar mayúsculas, tildes ni si separa con / o -), y se guarda el nombre completo de la lista.
const normBK = (t: string) => normB(t).replace(/\s*[\/–-]\s*/g, ' / ');
const BARRIOS = (() => { const m = new Map<string, string>(); BARRIOS_GRISAL.forEach((b) => { if (!m.has(normBK(b))) m.set(normBK(b), b); }); return m; })();
const partesB = (b: string) => b.split('/').map((x) => x.trim()).filter(Boolean);
/** Entradas de la lista (distintas) que tienen esa parte, ej. "Asentamiento Los Reyes" → ["Piedras Blancas / Asentamiento Los Reyes"]. */
const conParte = (n: string) => { const out: string[] = [], vis = new Set<string>(); for (const [k, b] of BARRIOS) { if (k.includes(' / ') && partesB(b).some((x) => normB(x) === n) && !vis.has(k)) { vis.add(k); out.push(b); } } return out; };
const barrioCanon = (v: string) => {
  const k = normBK(v); if (!k) return '';
  const ex = BARRIOS.get(k); if (ex) return ex;
  const m = conParte(normB(v)); return m.length === 1 ? m[0] : '';
};
/** Barrios de la lista que contienen lo que escribió la clienta (ej. "Jardines" → Jardines del Hipódromo, Jardines de Carrasco). */
const barrioOpciones = (v: string) => {
  const n = normB(v); if (n.length < 3) return [] as string[];
  const vistos = new Set<string>(), out: string[] = [];
  const todos = [...BARRIOS.values()].sort((a, b) => a.length - b.length);
  for (const b of todos) {
    const parte = partesB(b).find((x) => normB(x).includes(n));
    if (!parte) continue;
    const clave = normB(parte).replace(/s$/, '');
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    // 09/12: si esa parte está en varios barrios de la lista (ej. "Boix Y Merino"), se ofrecen los nombres completos para que elija
    const varios = BARRIOS.has(normBK(parte)) ? [] : conParte(normB(parte));
    if (varios.length > 1) varios.forEach((x) => { if (!out.includes(x)) out.push(x); }); else out.push(parte);
  }
  return out.slice(0, 6);
};
const CUENTAS_DEF = ['BROU', 'Mi Dinero', 'OCA', 'Mercado Pago', 'Efectivo'];
// 20/11 (Tanda E, decisión del 13/11): cuentas que se aceptan para marcar pagos pero nunca se ofrecen (no están en el mensaje de totales).
const CUENTAS_SOLO_MARCAR = ['PREX YOAN'];
// 26/11 (caso #24): cuentas que ya no se usan para cobrar. config.cuentasRetiradas = [{ nombre, claves: [número de cuenta, apellido], frase? }]
// (los números viven SOLO en la base: el repo es público). Sin la clave en Config vale "Prex vieja": cualquier destino Prex que no sea PREX YOAN.
const CUENTAS_RETIRADAS_DEF = [{ nombre: 'Prex vieja', claves: [] as string[], prex: true }];
export const FRASE_PREX_VIEJA = 'Bella, esa cuenta Prex ya no la estamos usando para cobrar. Le paso tu comprobante al equipo para que se fije si llegó 🫶';
export function cuentaRetirada(cfg: any, a: any): { nombre: string; frase: string } | null {
  const lista: any[] = Array.isArray(cfg?.cuentasRetiradas) && cfg.cuentasRetiradas.length ? [...cfg.cuentasRetiradas, ...CUENTAS_RETIRADAS_DEF] : CUENTAS_RETIRADAS_DEF;
  const txt = normB([a?.destino, a?.titular_destino, a?.banco, a?.cuenta].filter(Boolean).join(' ')), dig = txt.replace(/\D/g, '');
  for (const r of lista) {
    const claves = (Array.isArray(r?.claves) ? r.claves : []).map((k: any) => String(k || '').trim()).filter(Boolean);
    const hit = claves.some((k: string) => { const kd = k.replace(/\D/g, ''); return kd.length >= 4 && kd.length >= k.replace(/[\s.\-]/g, '').length - 1 ? dig.includes(kd) : normB(k).length >= 3 && txt.includes(normB(k)); })
      || (r?.prex === true && /\bprex\b/.test(txt) && !/yoan/.test(txt));
    if (hit) { const nombre = String(r.nombre || 'Cuenta vieja'); return { nombre, frase: String(r.frase || '') || (/prex/i.test(nombre) ? FRASE_PREX_VIEJA : 'Bella, esa cuenta ya no la estamos usando para cobrar. Le paso tu comprobante al equipo para que se fije si llegó 🫶') }; }
  }
  return null;
}
const medioDe = (c: string) => /mercado\s*pago/i.test(c || '') ? 'mercadopago' : /efectivo|d[eé]bito|cr[eé]dito/i.test(c || '') ? 'efectivo' : 'transferencia';
const esHabitual = (a: string) => /^(dac|nu[nñ]ez|correo)/.test(normB(a));

export type Ctx = { telKey: string; wa: string; clienta: any | null; clientas: any[]; media: { path: string; sha256: string; mime: string } | null; llamadas: string[]; derivado?: boolean; inicio?: string; repaso?: boolean; anteriores?: boolean; ausente?: boolean; vivo?: boolean; sinPase?: boolean; paseSinAviso?: boolean; textos?: string[]; mensajeIds?: string[]; vivoFecha?: string | null; medias?: { path: string; sha256: string; mime: string; lectura?: any }[]; usados?: string[] };

// ─── Config ───────────────────────────────────────────────────────
// 19/11 (banco de casos): solo el modo prueba (x-mabel-test) pone cfgPrueba, para simular Config sin tocar la real.
// Va por pedido (AsyncLocalStorage): dos pruebas al mismo tiempo no se pisan y la atención real nunca la ve.
const ALS_PRUEBA = new AsyncLocalStorage<Record<string, any> | null>();
export const conCfgPrueba = <T>(c: Record<string, any> | null, f: () => Promise<T>) => ALS_PRUEBA.run(c, f);
/** 23/11 (pedido web): valor simulado del modo prueba (nunca lo ve la atención real). */
export const pruebaDe = (k: string) => { const s = ALS_PRUEBA.getStore(); return s ? s[k] : undefined; };
// 18/12 (gasto de Supabase): los registros que solo usa el servidor (alertas, avisos, órdenes, logs) se leen aparte donde hacen falta.
// alertasEquipo sola pesa ~220 KB y config se lee en cada turno y en cada repaso: así cada lectura baja de ~265 KB a ~12 KB.
export const CONFIG_SOLO_SERVIDOR = ['alertasEquipo', 'alertasEquipoPrueba', 'equipoOrdenes', 'equipoOrdenesPrueba', 'liberacionesAvisos', 'liberacionesAvisosPrueba', 'retirosNoVino', 'retirosNoVinoPrueba', 'recordatoriosLog', 'gestionBorradores'];
export async function leerConfig(): Promise<Record<string, any>> {
  const { data } = await sb.from('config').select('clave,valor').not('clave', 'in', '(' + CONFIG_SOLO_SERVIDOR.join(',') + ')');
  const o: Record<string, any> = {};
  for (const r of data || []) o[r.clave] = r.valor;
  const cfgPrueba = ALS_PRUEBA.getStore();
  if (cfgPrueba) for (const k in cfgPrueba) { if (cfgPrueba[k] === null) delete o[k]; else o[k] = cfgPrueba[k]; }
  return o;
}
const num = (v: any, d = 0) => { const n = +v; return Number.isFinite(n) ? n : d; };
export const tarifaDe = (c: any) => num(c.tarifaEnvio, 250) || 250;
export const mpDe = (c: any) => (c.mpRecargo === undefined || c.mpRecargo === null || c.mpRecargo === '') ? 10 : Math.max(0, num(c.mpRecargo, 10));
const cuentasDe = (c: any): string[] => Array.isArray(c.cuentasPago) && c.cuentasPago.length ? c.cuentasPago : CUENTAS_DEF;
export const novedadesVigentes = (c: any) => { const n = c.novedadesHoy; return n && n.texto && (!n.vence || n.vence >= hoyUY()) ? n : null; };

// ─── Reglas de la app ───────────────────────────────────────────
export const pagado = (p: any) => !!p.cambio || !!p.pago || p.estado === 'listo';
// 21/11 (MAI-08): la fecha desde la que atiende Mabel ya no está fija en el código. Sale de Config (clave mabelInicio, AAAA-MM-DD).
// Sin la clave vale el 4/11 (activación). Con mabelInicio = "" (o null) la regla de pedidos anteriores se apaga (por ejemplo, después del reinicio).
const INICIO_MABEL_DEF = '2026-11-04';
const inicioMabel = (cfg: Record<string, any>) => { const v = cfg?.mabelInicio; if (v === '' || v === null || v === false) return ''; return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : INICIO_MABEL_DEF; };
const esAnteriorAMabel = (r: any, live: any, cfg: Record<string, any>) => { const ini = inicioMabel(cfg); return !!ini && !!live?.fecha && String(live.fecha).slice(0, 10) < ini && !pagado(r.datos) && r.datos.estado === 'pendiente'; };
const entregaEf = (p: any, cli: any) => (p.entrega && p.entrega !== 'sin_definir') ? p.entrega : (cli && cli.datos?.agencia ? 'agencia' : (p.entrega || 'sin_definir'));
// Stock → modelo, para las promos del pedido. Se llena con cargarModelos(filas) antes de calcular (10/11).
const MODELO_DE = new Map<string, string>();
export async function cargarModelos(filas: any[]) {
  const ids = new Set<string>();
  for (const r of filas || []) { const p = r?.datos; if (!p || !(p.promoCalc?.promos || []).length) continue; for (const pr of p.prendas || []) if (pr.stockId && !MODELO_DE.has(pr.stockId)) ids.add(pr.stockId); }
  if (!ids.size) return;
  const { data } = await sb.from('stock').select('id,datos').in('id', [...ids]);
  for (const s of data || []) MODELO_DE.set(s.id, s.datos?.modeloId || '');
}
// 10/11: mismo cálculo que la app (promos.js calcularPedido): precio especial, combos N por $X y NxM con las promos guardadas en el pedido
// (promoCalc), descuento del live + VIP solo sobre prendas sin promo, y saldo a favor. Antes no contaba las promos y el total salía de más.
export function calcPedido(p: any, live: any, modeloDe: (id: string) => string | null | undefined = (id) => MODELO_DE.get(id)): { total: number; detalle: string[] } {
  const s = p.promoCalc || {}, hoy = s.fecha || hoyUY();
  const promos = (s.promos || []).filter((x: any) => x && x.activa !== false && !x.borrado && !(x.liveId && x.liveId !== p.liveId) && !(x.desde && hoy < x.desde) && !(x.hasta && hoy > x.hasta));
  const U: any[] = [];
  for (const pr of p.prendas || []) {
    const q = Math.max(1, +pr.qty || 1), lista = +(pr.precioLista ?? pr.precio) || 0;
    const manual = !!pr.manual || (pr.precioLista != null && +pr.precio !== +pr.precioLista && !pr.promoId);
    const mid = pr.stockId ? (modeloDe(pr.stockId) || null) : null;
    for (let k = 0; k < q; k++) U.push({ i: (p.prendas || []).indexOf(pr), mid, lista, precio: manual ? +pr.precio || 0 : lista, manual, promoId: null });
  }
  let descPromos = 0;
  const combos: { id: string; txt: string; monto: number }[] = [];
  for (const x of promos.filter((x: any) => x.tipo === 'especial')) {
    const set = new Set(x.modelos || []);
    for (const u of U) if (!u.manual && !u.promoId && u.mid && set.has(u.mid)) {
      const nuevo = x.modo === 'pct' ? Math.round(u.lista * (1 - (+x.valor || 0) / 100)) : Math.round(+x.valor || 0);
      if (nuevo < u.lista) { u.precio = nuevo; u.promoId = x.id; }
    }
  }
  for (const x of promos.filter((x: any) => x.tipo === 'combo' || x.tipo === 'nxm')) {
    const set = new Set(x.modelos || []), n = Math.max(1, +x.n || 0);
    const el = U.filter((u) => !u.manual && !u.promoId && u.mid && set.has(u.mid)).sort((a, b) => b.precio - a.precio);
    let monto = 0;
    for (let g = 0; g + n <= el.length; g += n) {
      const grupo = el.slice(g, g + n), suma = grupo.reduce((t, u) => t + u.precio, 0);
      let d = 0;
      if (x.tipo === 'combo') d = Math.max(0, suma - Math.round(+x.x || 0));
      else { const gratis = Math.max(0, n - Math.max(0, +x.m || 0)); d = grupo.slice(n - gratis).reduce((t, u) => t + u.precio, 0); }
      if (d > 0) { descPromos += d; monto += d; grupo.forEach((u) => { u.promoId = x.id; }); }
    }
    if (monto > 0) combos.push({ id: x.id, txt: x.tipo === 'combo' ? `${+x.n} por ${plata(x.x)}` : `${+x.n}x${+x.m}`, monto });
  }
  const livePct = (p.descuento !== null && p.descuento !== undefined && p.descuento !== '') ? +p.descuento : (+(live?.datos?.descuento) || 0);
  const vipPct = +s.vipPct || 0;
  const bruto = U.reduce((t, u) => t + u.precio, 0), baseDesc = U.filter((u) => !u.promoId).reduce((t, u) => t + u.precio, 0);
  const sub = Math.max(0, bruto - descPromos - Math.round(baseDesc * livePct / 100) - Math.round(baseDesc * vipPct / 100));
  // Desglose en palabras, para explicarle el total a la clienta (11/11)
  const nom = (i: number, q: number) => `${(p.prendas || [])[i]?.nombre || 'prenda'}${q > 1 ? ' x' + q : ''}`;
  const cuenta = (us: any[]) => { const m = new Map<number, number>(); us.forEach((u) => m.set(u.i, (m.get(u.i) || 0) + 1)); return [...m].sort((a, b) => a[0] - b[0]); };
  const detalle: string[] = [];
  for (const k of combos) { const us = U.filter((u) => u.promoId === k.id), antes = us.reduce((t, u) => t + u.precio, 0); detalle.push(`Promo ${k.txt}: ${cuenta(us).map(([i, q]) => nom(i, q)).join(' + ')} → le queda en ${plata(antes - k.monto)} (sin promo serían ${plata(antes)})`); }
  const ids = new Set(combos.map((k) => k.id)), fuera = U.filter((u) => !u.promoId || !ids.has(u.promoId));
  for (const [i, q] of cuenta(fuera)) detalle.push(`${combos.length ? 'Fuera de promo: ' : ''}${nom(i, q)}: ${plata(fuera.filter((u) => u.i === i).reduce((t, u) => t + u.precio, 0))}`);
  if (livePct && baseDesc) detalle.push(`Descuento del live ${livePct}%: -${plata(Math.round(baseDesc * livePct / 100))}`);
  if (vipPct && baseDesc) detalle.push(`Descuento VIP ${vipPct}%: -${plata(Math.round(baseDesc * vipPct / 100))}`);
  const saldo = Math.min(+p.saldoAplicado || 0, sub);
  if (saldo) detalle.push(`Saldo a favor: -${plata(saldo)}`);
  return { total: sub - saldo, detalle };
}
const plata = (n: any) => '$' + Math.round(+n || 0).toLocaleString('es-UY');
export function calcTotal(p: any, live: any, modeloDe: (id: string) => string | null | undefined = (id) => MODELO_DE.get(id)): number { return calcPedido(p, live, modeloDe).total; }
function esperadoDe(base: number, env: number, cuenta: string, mp: number) {
  const rec = medioDe(cuenta) === 'mercadopago' ? Math.round((base + env) * mp / 100) : 0;
  return { base, env, rec, total: base + env + rec };
}
export function estadoPago(p: any, cli: any): string {
  if (pagado(p)) return 'pagado';
  if (p.estado === 'guardado' && p.guardadoSinPagar) return 'guardado_sin_pagar';
  if (p.pagaAlRetirar && entregaEf(p, cli) === 'retiro') return 'al_retirar';
  return 'pendiente';
}
const porCreado = (a: any, b: any) => (a.datos.fechas?.creado || '').localeCompare(b.datos.fechas?.creado || '') || (a.datos.num - b.datos.num);

// ─── Lectura ──────────────────────────────────────────────────────
export async function cargarClienta(ctx: Ctx) {
  const { data } = await sb.from('clientas').select('*').eq('tel_key', ctx.telKey).eq('borrado', false).order('actualizado', { ascending: false });
  ctx.clientas = data || [];
  ctx.clienta = ctx.clientas[0] || null;
}
async function abiertos(ctx: Ctx) {
  const ids = ctx.clientas.map((c) => c.id);
  if (!ids.length) return { filas: [] as any[], lives: new Map<string, any>(), cobros: [] as any[] };
  const { data } = await sb.from('pedidos').select('*').in('clienta_id', ids).eq('borrado', false).in('estado', ['pendiente', 'listo', 'guardado']);
  const filas = (data || []).filter((r) => !r.datos?.cambio).sort(porCreado);
  await cargarModelos(filas);
  const lids = [...new Set(filas.map((r) => r.live_id))];
  const lives = new Map<string, any>();
  if (lids.length) { const { data: ls } = await sb.from('lives').select('id,nombre,fecha,datos').in('id', lids); (ls || []).forEach((l) => lives.set(l.id, l)); }
  const { data: cb } = await sb.from('cobros').select('*').eq('borrado', false).filter('datos->>estado', 'eq', 'abierto');
  const cobros = (cb || []).filter((k) => ids.includes(k.datos?.clienteId));
  return { filas, lives, cobros };
}

export async function buscarPedido(ctx: Ctx) {
  const cfg = await leerConfig();
  await cargarClienta(ctx);
  const c = ctx.clienta;
  await vencerPedidosWeb(ctx.clientas.map((k) => k.id)).catch((e) => console.error('pedido web (vencer):', (e as Error).message || e));
  const { filas, lives, cobros } = await abiertos(ctx);
  const tar = tarifaDe(cfg), mp = mpDe(cfg);
  // 5/11: pedidos de lives anteriores a la activación de Mabel (Config mabelInicio, por defecto 4/11) que figuran sin pagar: puede ser que estén pagados y no marcados. No se piden comprobantes: se busca en el historial y, si no se puede confirmar, queda para Yanaina en silencio.
  const anteriores = new Set<string>();
  const evidencia: Record<string, any> = {};
  for (const r of filas) {
    const live0 = lives.get(r.live_id);
    if (esAnteriorAMabel(r, live0, cfg)) {
      anteriores.add(r.id);
      try {
        const { data: tot } = await sb.from('mabel_historial').select('fecha').eq('tel_key', ctx.telKey).eq('de', 'equipo').ilike('texto', `%pedido #${r.datos.num}%`).gte('fecha', String(live0.fecha)).order('fecha', { ascending: false }).limit(1);
        const f0 = tot?.[0]?.fecha || String(live0.fecha);
        const { data: cp } = await sb.from('mabel_historial').select('fecha,tipo').eq('tel_key', ctx.telKey).eq('de', 'clienta').in('tipo', ['media_placeholder', 'image', 'document']).gt('fecha', f0).order('fecha').limit(5);
        evidencia[r.id] = { total_enviado_el: tot?.[0]?.fecha || null, archivos_de_la_clienta_despues_del_total: (cp || []).map((x: any) => x.fecha) };
      } catch (_) { /* sin indicio */ }
    }
  }
  const pedidos = filas.map((r) => {
    const p = r.datos, live = lives.get(r.live_id);
    const { total, detalle } = calcPedido(p, live);
    // 08/12: plazo libre (cierre del vivo). Por dentro tiene hasta = 2099-12-31: a Mabel no le llega ninguna fecha.
    const libre = !pagado(p) && !!(p.plazoLibre || p.guardadoSinPagar?.libre || ctx.clientas.find((c: any) => c.id === r.clienta_id)?.datos?.plazoLibre);
    const pa = pagado(p) ? 0 : parcialDe(p); // 10/12: pagos en partes
    return {
      ...(pa > 0 ? { pagado_en_partes: pa, falta_pagar: Math.max(0, total - pa) } : {}),
      ...(libre ? { plazo_libre: true, que_decir_si_pregunta_el_plazo: 'No tiene fecha límite: NUNCA le digas una fecha ni le pidas que pague. Si pregunta hasta cuándo puede pagar: "Tranqui bella, lo tenés guardado, avisame cuando quieras coordinar 🫶".' } : {}),
      ...(anteriores.has(r.id) ? { anterior_a_mabel_sin_marcar_pago: true, indicio_en_historial: evidencia[r.id] || null, aviso: 'NO le pidas comprobante de este pedido y no le digas que lo debe: puede estar pagado y sin marcar. Si hace falta, pasalo a Yanaina en silencio.' } : {}),
      numero: p.num, live: live?.nombre || '', fecha_live: live?.fecha || null, plazo_para_pagar_hasta: libre ? null : p.web?.pagarHasta ? String(p.web.pagarHasta).slice(0, 10) : (live?.datos?.fechaPagoISO || null),
      ...(p.web ? { pedido_web: true, pagar_hasta: horaPlazoTxt(p.web.pagarHasta), ...(p.web.junto && !p.web.vencido ? { sale_junto_con: p.web.junto.nums, ...(p.web.junto.modo === 'guardado' ? { se_suma_al_guardado: true } : {}) } : {}),...(!pagado(p) && p.estado === 'pendiente' && Date.parse(p.web.pagarHasta) < ahoraMs() ? { plazo_vencido: true, que_hacer_plazo: 'Pedido del catálogo web con el plazo vencido. Si manda el comprobante, registralo normal con marcar_pagado (la ropa sigue apartada hasta que el equipo la libere). Si pregunta si todavía puede pagar o pide más tiempo, no lo prometas: "Bella, el plazo para pagarlo ya venció, lo consulto con el equipo y te confirmamos 🫶" y pasá a Yanaina (pago, con_frase_propia).' } : {}) } : {}), ...(pagado(p) && p.estado !== 'enviado' && p.estado !== 'guardado' && p.pago?.fecha ? { pagado_el: p.pago.fecha, salida_prevista: salidaDelPedido(p, entregaEf(p, c), c?.datos?.agencia || '', cfg), ...(p.franjaDicha && entregaEf(p, c) === 'cadeteria' && !(salidaDelPedido(p, 'cadeteria', '', cfg) as any)?.vencida ? { franja_ya_dicha: true, si_pregunta_cuando_sale: (() => { const t = saleCuandoTxt(salidaDelPedido(p, 'cadeteria', '', cfg)); return t ? 'Sí bella, sale ' + t + ' 🫶 (corto, sin repetir la franja ni el horario)' : 'Contestá corto, sin repetir la franja ni el horario'; })() } : {}) } : {}), total, detalle_del_total: detalle, estado: p.estado, estado_pago: estadoPago(p, c),
      entrega: (p.entrega && p.entrega !== 'sin_definir') ? p.entrega : 'sin_definir', confirmado: !!p.confirmado, guardado_sin_pagar_hasta: libre ? null : (p.guardadoSinPagar?.hasta || null), paga_al_retirar: !!p.pagaAlRetirar, ...(p.horarioEnvio ? { horario_de_este_envio: p.horarioEnvio } : {}), // 26/11 (caso #17): sin suponer agencia por la ficha
      cadeteria_cobra_el_cadete: p.entrega === 'cadeteria' ? (p.cobroEnvio === 'pago' ? 0 : p.cobroEnvio === 'monto' ? (+p.cobroMonto || 0) : tar) : null,
      ...(p.cadeteCobraTodo && !pagado(p) ? { paga_todo_al_cadete: p.cadeteCobraTodo.monto, que_decir_del_pago: 'Quedó acordado que le paga todo al cadete al recibir: $' + p.cadeteCobraTodo.monto + ' es lo que cobra el cadete por TODO el viaje (todos los pedidos que van juntos, con envío y cobro), el mismo número en cada pedido: NO lo sumes por pedido. NO le pidas comprobante ni le recuerdes plazo de pago. Si quiere transferir igual, registralo normal con marcar_pagado.', ...(p.entrega === 'cadeteria' && !libre ? { salida_prevista: salidaDelPedido({ ...p, entregaDesde: [p.entregaDesde, p.cadeteCobraTodo.ts].filter(Boolean).map(String).sort().pop() }, 'cadeteria', '', cfg) } : {}) } : {}),
      en_cobro_agrupado: cobros.find((k) => (k.datos.pedidos || []).includes(r.id))?.id || null,
      // 30/12 (Auditoría, arreglo Cinthya #40): guardado pago = día X de 30, sale cuando ella lo pida; sigue el plazo de 30 días con avisos a los 23 y 27
      ...(r.estado === 'guardado' && pagado(p) && !p.guardadoSinPagar ? (() => { const g = String(p.fechas?.guardado || '').slice(0, 10); const dia = g ? Math.max(1, Math.round((Date.parse(hoyUY() + 'T12:00:00Z') - Date.parse(g + 'T12:00:00Z')) / 864e5) + 1) : null; return { guardado_pago: { dia_de_30: dia, que_decir: 'Está guardado y pago' + (dia ? ' (día ' + dia + ' de 30)' : '') + ': sale cuando ella lo pida. No le digas una fecha de salida. Si pide que se lo manden, llamá guardar_entrega con la entrega que ya tiene (sale de guardado) y confirmale el día y la franja que devuelve, sin pase.' } }; })() : {}),
    };
  });
  const sinPagar = filas.filter((r) => !pagado(r.datos) && r.datos.estado === 'pendiente' && !anteriores.has(r.id));
  let a_transferir: any = null;
  const kab = cobros[0];
  const baseDe = (rs: any[]) => rs.reduce((s, r) => s + calcTotal(r.datos, lives.get(r.live_id)), 0);
  if (kab) {
    const rs = filas.filter((r) => (kab.datos.pedidos || []).includes(r.id) && !pagado(r.datos)); const env = +kab.datos.envio || 0;
    a_transferir = { cobro_agrupado: true, pedidos: rs.map((r) => r.datos.num), transferencia: esperadoDe(baseDe(rs), env, 'BROU', mp).total, mercado_pago: esperadoDe(baseDe(rs), env, 'Mercado Pago', mp).total, incluye_envio_cadeteria: env };
  } else if (sinPagar.length === 1) {
    const b = baseDe(sinPagar);
    a_transferir = { pedidos: [sinPagar[0].datos.num], transferencia: b, transferencia_con_cadeteria: b + tar, mercado_pago: esperadoDe(b, 0, 'Mercado Pago', mp).total, mercado_pago_con_cadeteria: esperadoDe(b, tar, 'Mercado Pago', mp).total };
  }
  // 5/11: para cambios — pedidos ya enviados/entregados en los últimos 21 días, con los días que pasaron desde que salieron
  let enviados_recientes: any[] = [];
  let cambios: any = null;
  let como_la_otra_vez: any = null, como_la_otra_vez_no: string | null = null;
  if (ctx.clientas.length) {
    const { data: en } = await sb.from('pedidos').select('*').in('clienta_id', ctx.clientas.map((k) => k.id)).eq('borrado', false).eq('estado', 'enviado');
    // 26/11 (caso #17): "como la otra vez" = la entrega de los últimos pedidos que salieron, no los campos sueltos de la ficha.
    ({ como_la_otra_vez, como_la_otra_vez_no } = comoLaOtraVez((en || []).map((r: any) => r.datos), c));
    const hoyMs = Date.now(), hoyF = hoyUY(), horaUY = +new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(new Date());
    // 5/11: "enviado" en la app = etiqueta impresa, NO que salió. Salida real = el equipo ya le mandó la foto del comprobante de envío (o pasaron más de 5 días).
    const minF = (en || []).map((r) => r.datos.fechas?.enviado || r.datos.fechas?.listo).filter(Boolean).sort()[0];
    let fotosEquipo: string[] = [];
    if (minF) {
      const desde = new Date(minF + 'T00:00:00-03:00').toISOString();
      const [{ data: e1 }, { data: e2 }] = await Promise.all([
        sb.from('mabel_mensajes').select('creado').eq('tel_key', ctx.telKey).eq('direccion', 'echo').in('tipo', ['image', 'document', 'video']).gte('creado', desde).limit(50),
        sb.from('mabel_historial').select('fecha').eq('tel_key', ctx.telKey).eq('de', 'equipo').in('tipo', ['image', 'media_placeholder', 'document', 'video']).gte('fecha', desde).limit(50),
      ]);
      fotosEquipo = [...(e1 || []).map((x: any) => x.creado), ...(e2 || []).map((x: any) => x.fecha)].map((x) => new Date(x).toISOString());
    }
    // 7/11: domingo no sale nada; sábado sale todo menos Correo.
    // 9/12 (Grisal, caso del 2/12): paquete de cadetería pasado a Grisal → salió ese día. Del 9/12 al 6/1 Mabel dice la franja de su zona.
    const paqDe = new Map<string, any>();
    if ((en || []).length) {
      const { data: ks } = await sb.from('paquetes').select('id,fecha,pedidos,datos').eq('borrado', false).eq('tipo', 'cadeteria').overlaps('pedidos', (en || []).map((r: any) => r.id)).limit(50);
      for (const k of ks || []) for (const id of k.pedidos || []) paqDe.set(id, { ...(k.datos || {}), fecha: k.fecha });
    }
    const horaMin = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
    const cadeteInfo = (r: any) => {
      const k = paqDe.get(r.id), ts = k?.grisalEnviado || k?.grisalCopiado; if (!k || !ts) return null;
      // 29/12: el día de salida no es el día en que se cargó en Grisal: la cadetería pasa a las 9 (diaSalidaCadete)
      const dia = diaSalidaCadete(ts, cfg), z = zonaDe(k.envio?.barrio || c?.datos?.barrio);
      const yaSalio = hoyF > dia || (hoyF === dia && horaMin >= '09:00');
      // 19/12 (decisión 4): Grisal Express hace la entrega; si hay nº de seguimiento, Mabel lo pasa con el link público de rastreo.
      const seg = String(k.grisalSeguimiento || '').trim();
      const gx: any = seg ? { entrega_a_cargo_de: 'Grisal Express', numero_seguimiento_grisal: seg, link_rastreo_grisal: 'https://www.grisalexpress.com.uy/rastrear',
        si_pregunta_por_su_envio: `Además de lo que corresponda, decile que la entrega en Montevideo la hace Grisal Express, pasale su número de pedido #${r.datos?.num ?? ''} y el número de seguimiento ${seg}, y el link https://www.grisalexpress.com.uy/rastrear ("ahí podés rastrearlo y tenés el WhatsApp de soporte para hablar directo con ellos"). Una sola vez por conversación.` } : {};
      if (!yaSalio) return { sale_con_la_cadeteria_el: dia, salida_confirmada: false, ...gx, ...(enDiciembre(dia) ? { franja_de_su_zona: franjaTxt(z as any, dia) } : {}),
        que_decir: `SOLO si pregunta por su envío: está listo y sale con la cadetería el ${diaTxt(dia)}${enDiciembre(dia) ? ', entregan de ' + franjaTxt(z as any, dia) : ''}. Todavía NO salió: nunca digas que salió ni que llega hoy${dia === hoyF ? ' antes de las 9' : ''}. No la pases a Yanaina por esto.` };
      if (!enDiciembre(hoyF)) return { salio_con_la_cadeteria_el: dia, salida_confirmada: true, ...gx };
      const fin = finFranja(z as any, dia), hoySale = dia === hoyF, ayer = dia === new Date(Date.parse(hoyF + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10);
      const enFranja = hoySale && horaMin < fin; // 11/12: la entrega es para el día de salida (ya no "ese día o el siguiente")
      return { salio_con_la_cadeteria_el: dia, salida_confirmada: true, ...gx, franja_de_su_zona: franjaTxt(z as any, dia), que_decir_si_no_le_llego: enFranja
        ? `Tu paquete salió el ${diaTxt(dia)} con la cadetería. Entregan de ${franjaTxt(z as any)} y si no te encuentran, el cadete te llama o te escribe. NO la pases a Yanaina.`
        : 'Ya pasó la franja de entrega (o pasó más de un día): no prometas averiguar (decisión 4). ' + (seg ? 'Pasale el número de seguimiento y el link de rastreo de Grisal (si_pregunta_por_su_envio) y pasá a Yanaina (entrega) con' : 'Pasá a Yanaina (entrega) con la frase de pase de siempre y el motivo') + ' "No le llegó el paquete de cadetería del ' + dia + '". Si figura ENVÍO DE CADETERÍA NO ENTREGADO o REPROGRAMADO, usá ese dato en vez de esto.' };
    };
    // 30/12: la fecha esperada tampoco cae en feriado (25/12, 1/1), ni en sábado si va por Correo Uruguayo (no sale los sábados).
    const esCorreo = /correo/i.test(String(c?.datos?.agencia || ''));
    const sumarDia = (f: string, ent?: string) => { let d = new Date(new Date(f + 'T12:00:00Z').getTime() + 864e5); while (d.getUTCDay() === 0 || FERIADOS_ENVIO.includes(d.toISOString().slice(0, 10)) || (ent === 'agencia' && esCorreo && d.getUTCDay() === 6)) d = new Date(d.getTime() + 864e5); return d.toISOString().slice(0, 10); };
    enviados_recientes = (en || []).map((r) => {
      const p = r.datos, f = p.fechas?.enviado || p.fechas?.listo || null;
      const dias = f ? Math.floor((hoyMs - new Date(f + 'T12:00:00-03:00').getTime()) / 864e5) : null;
      const desdeMs = f ? new Date(f + 'T00:00:00-03:00').getTime() : 0;
      const hayFoto = fotosEquipo.some((x) => new Date(x).getTime() >= desdeMs);
      const confirmada = hayFoto || (dias !== null && dias > 5);
      const ent = entregaEf(p, c);
      // 02/01: en agencia la fecha esperada sale del corte de la agencia (Núñez y Correo: antes de las 10 sale ese día). Si el equipo lo dejó listo después, manda listo.
      const spA: any = ent === 'agencia' ? salidaDelPedido(p, 'agencia', String(c?.datos?.agencia || p?.entrega?.agencia || ''), cfg) : null;
      const esperadaVieja = p.fechas?.listo ? sumarDia(p.fechas.listo, ent) : (f ? sumarDia(f, ent) : null);
      const esperada = spA?.iso && (!p.fechas?.listo || spA.iso >= p.fechas.listo) ? spA.iso : esperadaVieja;
      // 01/01 (Auditoría, decisión 4): el día esperado, hasta las 15, se despacha hoy; desde las 15 (o si ya pasó) se pasa al equipo con aviso en el momento.
      const vencida = !!esperada && (hoyF > esperada || (hoyF === esperada && horaUY >= 15));
      const esHoy = !!esperada && hoyF === esperada && !vencida && ent === 'agencia'; // 02/01: la frase del comprobante de envío es solo de agencia
      const ci = cadeteInfo(r);
      if (ci) return { numero: p.num, etiqueta_impresa_el: f, dias_desde_la_etiqueta: dias, entrega: entregaEf(p, c), prendas: (p.prendas || []).map((x: any) => x.nombre).filter(Boolean), ...ci };
      return { numero: p.num, etiqueta_impresa_el: f, dias_desde_la_etiqueta: dias, entrega: entregaEf(p, c), prendas: (p.prendas || []).map((x: any) => x.nombre).filter(Boolean), salida_confirmada: confirmada, ...(confirmada ? {} : { fecha_esperada_de_salida: esperada, fecha_esperada_vencida: vencida, que_decir: vencida ? 'SOLO si pregunta dónde está o cuándo sale este pedido (no si habla de un cambio: si ya tiene la prenda, le llegó): decile "Ya te respondemos bella 🫶" y pasá a Yanaina (entrega, con_frase_propia) con el motivo "Pedido #' + p.num + ' tenía que salir el ' + diaTxt(esperada) + ' y no figura despachado". NO digas que ya salió ni prometas un día.' : esHoy ? 'SOLO si pregunta dónde está o cuándo sale: decile "Tu pedido se despacha hoy bella. Cuando tengamos el comprobante de envío te lo pasamos 🫶". NO digas que ya salió y no pases al equipo.' : (ent !== 'agencia' && esperada && hoyF === esperada) ? 'SOLO si pregunta dónde está o cuándo sale: NO digas que ya salió ni que se despacha hoy; decile "El equipo te confirma bella 🫶" y pasá a Yanaina (entrega, con_frase_propia) con el motivo "Pedido #' + p.num + ' tenía que salir el ' + diaTxt(esperada) + ' y no figura despachado".' : 'SOLO si pregunta dónde está o cuándo sale: NO digas que ya salió; decile que sale el ' + diaTxt(esperada) + '.' }) };
    }).filter((x) => x.dias_desde_la_etiqueta !== null && (x.dias_desde_la_etiqueta as number) <= 21).sort((a, b) => (a.dias_desde_la_etiqueta as number) - (b.dias_desde_la_etiqueta as number));
    // 12/12 (cambios): plazo de 7 días desde que recibió el pedido, zona por los últimos 3 pedidos y qué prenda.
    try { cambios = await cambiosInfo(ctx, c, en || [], fotosEquipo, paqDe, hoyF, cfg); } catch (e) { console.error('cambiosInfo:', (e as Error).message || e); }
  }
  return {
    enviados_recientes,
    ...(cambios ? { cambios } : {}),
    como_la_otra_vez,
    ...(como_la_otra_vez_no ? { como_la_otra_vez_no } : {}),
    clienta_encontrada: !!c,
    nota_de_la_clienta: c?.datos?.notaMabel || '',
    datos_guardados: c ? { direccion: c.datos.direccion || '', barrio: c.datos.barrio || '', agencia: c.datos.agencia || '', ciudad: c.datos.ciudad || '', departamento: c.datos.depto || '', nombre_envio: (() => { const n = String(c.datos.nombreEnvio || '').trim(), u = n.replace(/^@/, ''); return n && !/\s/.test(u) && [c.datos.nombre, c.nombre, ...(c.datos.alias || [])].some((x: any) => String(x || '').replace(/^@/, '').toLowerCase() === u.toLowerCase()) ? '' : n; })() /* 30/12 (Auditoría, entregas 5): si es el usuario de TikTok no se ofrece */, ci: c.datos.ci || '', nota_cadete: c.datos.notaCadete || '', horario_preferencia: c.datos.horarioPref || '', otras_direcciones: (c.datos.direcciones || []).filter((x: any) => normD(x.direccion) !== normD(c.datos.direccion)).map((x: any) => ({ direccion: x.direccion, barrio: x.barrio || '', etiqueta: x.etiqueta || '' })), puede_guardar_sin_pagar: !!c.datos.puedeGuardarSinPagar, ...(c.datos.pagaTodoCadete ? { paga_todo_al_cadete: true, cadete_cobra_extra: extraCobroCadete(cfg) } : {}) } : null,
    ...(c && num(c.datos.saldoFavor) > 0 ? { saldo_a_favor: num(c.datos.saldoFavor), ...(c.datos.saldoVence ? { saldo_vence: c.datos.saldoVence } : {}) } : {}),
    ...(c && pendTotal(c) > 0 ? { saldo_para_aprobar: pendTotal(c) } : {}), // 23/12 (Auditoría parte 1): lo que sobró y espera aprobación en Cambios // 20/11 (D-10)
    pedidos_abiertos: pedidos,
    a_transferir,
    sin_pagar_para_marcar: sinPagar.length,
    // 02/01 (Yoan): las cuentas de Config cuentasSoloMarcar (como Mi Prex, y ahora Mi Dinero) se aceptan si pagan ahí, pero no se ofrecen.
    config: { tarifa_cadeteria: tar, recargo_mercado_pago_pct: mp, cuentas: cuentasDe(cfg).filter((x: string) => !(Array.isArray(cfg.cuentasSoloMarcar) ? cfg.cuentasSoloMarcar : []).some((y: any) => normB(String(y)) === normB(x))) },
  };
}

// 26/11 (caso #17): la entrega para ofrecer "como la otra vez". Sale del último pedido enviado y tiene que coincidir con el anterior
// y con la ficha; si no, no se ofrece (se pregunta "¿cadete a tu casa, agencia o retiro?"). Sin pedidos enviados vale la ficha
// solo si no está mezclada (agencia o dirección de cadete, no las dos).
const NO_OTRA_VEZ = 'No ofrezcas "como la otra vez": preguntá "¿Cómo lo querés: cadete a tu casa, agencia o retiro?".';
export function comoLaOtraVez(enviados: any[], c: any): { como_la_otra_vez: any; como_la_otra_vez_no: string | null } {
  const d = c?.datos || {}, s = (v: any) => String(v ?? '').trim();
  const cad = s(d.direccion) ? { tipo: 'cadeteria', direccion: s(d.direccion), barrio: s(d.barrio) } : null;
  const ag = s(d.agencia) && s(d.ciudad) ? { tipo: 'agencia', agencia: s(d.agencia), ciudad: s(d.ciudad), departamento: s(d.depto), nombre_envio: s(d.nombreEnvio), ...(d.agenciaModo === 'domicilio' ? { modo: 'domicilio', direccion: s(d.direccion), referencia: s(d.refEnvio) } : { modo: 'agencia' }) } : null;
  const fecha = (p: any) => String(p?.fechas?.enviado || p?.fechas?.listo || p?.fechas?.creado || '');
  const ult = (enviados || []).filter((p) => p && ['cadeteria', 'agencia', 'retiro'].includes(p.entrega)).sort((x, y) => fecha(y).localeCompare(fecha(x))).slice(0, 2);
  if (!c) return { como_la_otra_vez: null, como_la_otra_vez_no: null };
  if (!ult.length) {
    const mvd = cad && barrioCanon(cad.barrio);
    if (ag && !mvd) return { como_la_otra_vez: ag, como_la_otra_vez_no: null };
    if (cad && !ag) return { como_la_otra_vez: cad, como_la_otra_vez_no: null };
    return { como_la_otra_vez: null, como_la_otra_vez_no: ag || cad ? 'La ficha tiene datos mezclados (agencia y dirección de cadete). ' + NO_OTRA_VEZ : null };
  }
  if (ult.length === 2 && ult[0].entrega !== ult[1].entrega) return { como_la_otra_vez: null, como_la_otra_vez_no: `Los últimos dos pedidos salieron distinto (${ult[0].entrega} y ${ult[1].entrega}). ` + NO_OTRA_VEZ };
  const tipo = ult[0].entrega;
  if (tipo === 'retiro') return { como_la_otra_vez: { tipo: 'retiro' }, como_la_otra_vez_no: null };
  const x = tipo === 'cadeteria' ? cad : ag;
  if (!x) return { como_la_otra_vez: null, como_la_otra_vez_no: `El último pedido salió por ${tipo} y la ficha no tiene esos datos. ` + NO_OTRA_VEZ };
  return { como_la_otra_vez: x, como_la_otra_vez_no: null };
}

// ─── Pedido nuevo → el pagado sin salir espera (26/11, Parte A, reglas de Yoan del 25/11) ───
// 1) Si una clienta tiene un pedido pagado esperando salir (listo) y en OTRO vivo hace un pedido nuevo que todavía no pagó
//    (creado el día del pago o después), el viejo sale de Despacho: pasa a guardado con esperaPedido = id del nuevo.
// 2) Si el nuevo se paga, el viejo vuelve a Despacho (listo) para salir junto. Si vence sin pagar (o se libera o se borra),
//    el viejo sigue guardado y queda UNA alerta para Yanaina en la bandeja.
// 3) Si la clienta tiene un paquete armado hoy (etiqueta impresa, todavía no salió) y suma un pedido, no se toca: alerta.
// Lo corre el repaso de cada hora y marcar_pagado (para la clienta de ese turno).
const diaUY = (iso: string) => { try { return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(iso)); } catch (_) { return ''; } };
const ddmm = (f: string) => /^\d{4}-\d{2}-\d{2}/.test(f) ? (+f.slice(8, 10)) + '/' + (+f.slice(5, 7)) : '';
const sumar1 = (f: string) => new Date(new Date(f + 'T12:00:00Z').getTime() + 864e5).toISOString().slice(0, 10);
const HORA_LIBERAR_UY = 16; // como la app (negocio.js CORTES.horaLiberar): se libera a las 16 del día siguiente a la fecha de pago
const fechaNuevo = (r: any, live: any) => String(r.datos?.fechas?.creado || live?.fecha || '').slice(0, 10);
export function nuevoVencido(r: any, live: any) {
  const p = r?.datos;
  if (!r || r.borrado || !p || p.estado === 'liberado') return true;
  if (pagado(p) || p.estado !== 'pendiente' || p.cadeteCobraTodo) return false; // 30/12: paga todo al cadete
  if (p.web?.pagarHasta) return Date.now() >= Date.parse(p.web.pagarHasta);
  const fp = String(live?.datos?.fechaPagoISO || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(fp)) return false;
  const lim = sumar1(fp), hoy = hoyUY(), h = +new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(new Date());
  return hoy > lim || (hoy === lim && h >= HORA_LIBERAR_UY);
}
export const notaMas = (p: any, n: string) => { if (!String(p.notas || '').includes(n)) p.notas = p.notas ? String(p.notas) + '\n' + n : n; };
export async function revisarEsperas(clientaIds: string[] | null = null, ctxNombre = '') {
  const hechos: any[] = [];
  let q = sb.from('pedidos').select('*').eq('borrado', false).in('estado', ['listo', 'pendiente', 'guardado']);
  if (clientaIds) { if (!clientaIds.length) return hechos; q = q.in('clienta_id', clientaIds); }
  const { data: filas0, error } = await q.limit(4000);
  if (error) return [{ esperas: 'error ' + error.message }];
  const filas = (filas0 || []).filter((r: any) => r.datos && !r.datos.cambio);
  const porCli = new Map<string, any[]>();
  for (const r of filas) { const k = String(r.clienta_id || ''); if (!k || (!clientaIds && /^cb99000\d{3}$/.test(k))) continue; /* el repaso real no toca las fichas del banco */ if (!porCli.has(k)) porCli.set(k, []); porCli.get(k)!.push(r); }
  // Paquetes armados hoy (etiqueta impresa, todavía no salieron), por clienta
  const inicioHoy = new Date(hoyUY() + 'T00:00:00-03:00').toISOString();
  const { data: kHoy } = await sb.from('paquetes').select('id,fecha,pedidos,datos').eq('borrado', false).gte('fecha', inicioHoy).limit(500);
  const paqDe = new Map<string, any>();
  for (const k of kHoy || []) { const c = String(k.datos?.clienteId || ''); if (c && (!paqDe.has(c) || String(k.fecha) > String(paqDe.get(c).fecha))) paqDe.set(c, k); }
  // Solo las clientas que pueden necesitar algo: con un pagado sin salir y otro abierto, con un guardado que espera, o con paquete de hoy y un pedido abierto
  const abierto = (rs: any[]) => rs.some((r) => r.datos.estado === 'pendiente' && !pagado(r.datos));
  const cand = [...porCli.entries()].filter(([cid, rs]) => rs.some((r) => r.datos.esperaPedido) || (abierto(rs) && (paqDe.has(cid) || rs.some((r) => r.datos.estado === 'listo' && pagado(r.datos)))));
  if (!cand.length) return hechos;
  // Pedidos a los que se espera y no están en la lista (pagados y enviados, liberados, borrados)
  const ids = new Set(filas.map((r: any) => r.id)), faltan = [...new Set(cand.flatMap(([, rs]) => rs.map((r) => r.datos.esperaPedido).filter((x: any) => x && !ids.has(x))))];
  const extra = new Map<string, any>();
  if (faltan.length) { const { data: ex } = await sb.from('pedidos').select('*').in('id', faltan); (ex || []).forEach((r: any) => extra.set(r.id, r)); }
  const lids = [...new Set([...filas, ...extra.values()].map((r: any) => r.live_id).filter(Boolean))];
  const lives = new Map<string, any>();
  if (lids.length) { const { data: ls } = await sb.from('lives').select('id,nombre,fecha,datos').in('id', lids); (ls || []).forEach((l: any) => lives.set(l.id, l)); }
  for (const [cid, rs] of cand) {
    try {
      const { data: cl } = await sb.from('clientas').select('id,tel_key,datos').eq('id', cid).maybeSingle();
      const nombre = String(cl?.datos?.nombre || ctxNombre || 'La clienta'), tk = String(cl?.tel_key || cl?.datos?.telKey || '');
      const lv = (r: any) => lives.get(r.live_id);
      const nuevos = rs.filter((r) => r.datos.estado === 'pendiente' && !pagado(r.datos) && Array.isArray(r.datos.prendas) && r.datos.prendas.length && !nuevoVencido(r, lv(r)))
        .sort((a, b) => fechaNuevo(b, lv(b)).localeCompare(fechaNuevo(a, lv(a))) || (b.datos.num - a.datos.num));
      // (1) listo pagado + nuevo de otro vivo creado el día del pago o después → guardado esperando el nuevo
      for (const r of rs.filter((x) => x.datos.estado === 'listo' && pagado(x.datos) && !x.datos.esperaPedido)) {
        const diaPago = diaUY(String(r.datos.pago?.fecha || '')) || String(lv(r)?.fecha || '');
        const n = nuevos.find((x) => x.live_id !== r.live_id && fechaNuevo(x, lv(x)) >= diaPago && fechaNuevo(x, lv(x)) >= String(lv(r)?.fecha || '').slice(0, 10));
        if (!n) continue;
        await conReintento(async () => {
          const { data: f } = await sb.from('pedidos').select('*').eq('id', r.id).single();
          const p = JSON.parse(JSON.stringify(f.datos)); if (p.estado !== 'listo' || p.esperaPedido) return;
          p.estado = 'guardado'; p.fechas = p.fechas || {}; p.fechas.guardado = hoyUY(); p.esperaPedido = n.id; delete p.preguntaEnvio;
          notaMas(p, `⏸️ Guardado: espera el pedido #${n.datos.num} del ${ddmm(fechaNuevo(n, lv(n)))} para salir junto`);
          await guardarPedido(f, p);
        });
        hechos.push({ clienta: cid, guardado: r.datos.num, espera: n.datos.num });
      }
      // (2) guardados que esperan: si el nuevo se pagó, vuelven a Despacho; si venció, alerta una sola vez
      const todas = new Map<string, any>([...rs.map((x) => [x.id, x] as [string, any]), ...[...extra.values()].filter((x) => x.clienta_id === cid).map((x) => [x.id, x] as [string, any])]);
      const vencidos: any[] = [];
      for (const r of rs.filter((x) => x.datos.estado === 'guardado' && x.datos.esperaPedido)) {
        const t = todas.get(r.datos.esperaPedido) || extra.get(r.datos.esperaPedido);
        if (t && !t.borrado && t.datos && pagado(t.datos) && t.datos.estado !== 'liberado') {
          await conReintento(async () => {
            const { data: f } = await sb.from('pedidos').select('*').eq('id', r.id).single();
            const p = JSON.parse(JSON.stringify(f.datos)); if (p.estado !== 'guardado' || !p.esperaPedido) return;
            p.estado = 'listo'; delete p.esperaPedido; delete p.alertaEspera;
            if (t.datos.entrega && t.datos.entrega !== 'sin_definir') p.entrega = t.datos.entrega;
            notaMas(p, `▶️ Vuelve a Despacho: se pagó el #${t.datos.num}, salen juntos`);
            await guardarPedido(f, p);
          });
          hechos.push({ clienta: cid, vuelve: r.datos.num, con: t.datos.num });
        } else if (!t || nuevoVencido(t, lv(t))) {
          if (r.datos.alertaEspera === r.datos.esperaPedido) continue; // ya se avisó por ese pedido
          vencidos.push({ r, t });
        }
      }
      if (vencidos.length) {
        const nv = vencidos[0].t?.datos?.num, gs = vencidos.map((v) => '#' + v.r.datos.num).join(' y ');
        const est = !vencidos[0].t || vencidos[0].t.borrado ? 'se borró' : vencidos[0].t.datos.estado === 'liberado' ? 'se liberó' : 'venció sin pagar';
        const dv = await registrarDerivado(tk, cl, `${nombre}: el ${nv ? '#' + nv : 'pedido nuevo'} ${est}. Tiene guardado el ${gs} pagado. Preguntarle si se lo mandamos.`, 'entrega', true, 'espera');
        if (dv) for (const v of vencidos) await conReintento(async () => {
          const { data: f } = await sb.from('pedidos').select('*').eq('id', v.r.id).single();
          const p = JSON.parse(JSON.stringify(f.datos)); p.alertaEspera = p.esperaPedido; await guardarPedido(f, p);
        });
        hechos.push({ clienta: cid, alerta_vencido: gs });
      }
      // (3) paquete armado hoy (todavía no salió) + pedido nuevo creado después: no se mueve, alerta una vez por pedido nuevo
      if (nuevos.length && tk) {
        const k = paqDe.get(cid);
        const nn = k && nuevos.find((x) => !(k.pedidos || []).includes(x.id) && String(x.datos?.fechas?.creado || '9') >= diaUY(String(k.fecha)));
        if (k && nn) {
          const mot = `${nombre} tiene paquete armado (${(k.datos?.nums || []).map((x: any) => '#' + x).join(' · ') || 'hoy'}) y sumó el #${nn.datos.num}: ¿lo frenamos?`;
          const { data: dvs } = await sb.from('derivados').select('datos').eq('datos->>telKey', tk).eq('borrado', false).gte('datos->>ultimo', new Date(Date.now() - 3 * 864e5).toISOString()).limit(10);
          if (!(dvs || []).some((x: any) => JSON.stringify(x.datos?.motivos || x.datos?.motivo || '').includes(`sumó el #${nn.datos.num}`))) {
            await registrarDerivado(tk, cl, mot, 'entrega', true, 'espera');
            hechos.push({ clienta: cid, alerta_paquete: nn.datos.num });
          }
        }
      }
    } catch (e) { hechos.push({ clienta: cid, esperas: 'error ' + String((e as Error).message || e).slice(0, 120) }); }
  }
  return hechos;
}
// A3 (26/11): el pago entró, Mabel le preguntó algo que falta para despachar y la clienta no contestó. El pedido aparece igual en
// Despacho, con la alerta "Le preguntamos si enviamos y no contestó" (preguntaEnvio). Se borra cuando la clienta contesta o el equipo la marca.
export async function marcarPregunta(telKey: string, texto: string | null) {
  const { data: cls } = await sb.from('clientas').select('id').eq('tel_key', telKey).eq('borrado', false);
  if (!cls?.length) return 0;
  const { data: ps } = await sb.from('pedidos').select('*').in('clienta_id', cls.map((x: any) => x.id)).eq('borrado', false).in('estado', ['listo', 'pendiente']);
  let n = 0;
  for (const r of ps || []) {
    const p0 = r.datos || {};
    if (texto ? !(pagado(p0) && p0.estado === 'listo' && !p0.cambio) : !p0.preguntaEnvio) continue;
    try {
      await conReintento(async () => {
        const { data: f } = await sb.from('pedidos').select('*').eq('id', r.id).single();
        const p = JSON.parse(JSON.stringify(f.datos));
        if (texto) p.preguntaEnvio = { texto: texto.slice(0, 160), hora: new Date().toISOString() }; else { if (!p.preguntaEnvio) return; delete p.preguntaEnvio; }
        await guardarPedido(f, p); n++;
      });
    } catch (e) { console.error('preguntaEnvio:', (e as Error).message || e); }
  }
  return n;
}

// ─── Pendientes que se cierran solos (26/11, Parte B) ───────────────────
// Un pendiente abierto se cierra solo (resueltoPor "cerrado solo: …", cerradoSolo) cuando:
//  1) el equipo (o Mabel, sin contar la frase del pase) contestó después del pase y lo que la clienta escribió después es solo agradecimiento;
//  2) el pedido que lo motivó ya salió (o la clienta no tiene pedidos abiertos) y después de la última respuesta solo agradeció;
//  3) es de pago y se registró un pago de sus pedidos después del pase.
// Nunca si lo último de la clienta es una pregunta o un pedido real, si es un reclamo sin respuesta del equipo, si Yanaina tiene
// tomada la conversación y no le escribió, si es un plazo sin cargar, o si alguien lo reabrió a mano (reabiertoManual) y no hubo nada nuevo.
// Solo se cierran solos los pendientes con movimiento desde CERRAR_SOLOS_DESDE (los de antes, con el ok de Yoan, por la limpieza).
export const CERRAR_SOLOS_DESDE = '2026-11-26T05:20:00Z'; // publicación de v120
const RE_RECLAMO = /reclam|fall(a|ad[oa])|roto|rota|manchad|descosid|equivocad|no (me )?lleg[oó]|lleg[oó] mal|falt(a|ó|aba) (una|un|la|el)|me mandaron otr|no es (lo|la|el) que ped|devoluci/i;
const TIPOS_NADA = ['edit', 'revoke', 'system', 'ephemeral'];
const soloAgradece = (m: any) => ['sticker', 'reaction'].includes(String(m.tipo)) || (String(m.tipo) === 'text' && esAck(String(m.texto || '')));
export async function cerrarSolos(telKeys: string[] | null, opt: { dry?: boolean; desde?: string } = {}) {
  const desde = opt.desde === undefined ? CERRAR_SOLOS_DESDE : opt.desde;
  let q = sb.from('derivados').select('id,datos').eq('borrado', false).is('datos->>resuelto', null);
  if (telKeys) { if (!telKeys.length) return []; q = q.in('datos->>telKey', telKeys); }
  const { data: rows, error } = await q.limit(600);
  if (error) return [{ cerrar_solos: 'error ' + error.message }];
  const out: any[] = [], ahora = new Date().toISOString();
  for (const row of rows || []) {
    const d = row.datos || {}; if (d.resuelto || d.unidoA) continue;
    const tk = String(d.telKey || ''); if (!tk || (!telKeys && /^99000\d{3}$/.test(tk))) continue;
    const ms0 = motivosDe(d), ultimo = String(d.ultimo || d.creado || ms0[ms0.length - 1]?.fecha || '');
    if (desde && ultimo < desde) continue;
    if (d.reabiertoManual && ultimo <= String(d.reabiertoManual)) continue;
    try {
      const txtMot = [d.motivo, ...ms0.map((m: any) => m.motivo)].join(' ');
      if (String(d.motivo || '').includes(FALTA_PLAZO)) continue;
      const desdeMs = new Date(Date.parse(String(d.creado || ultimo)) - 864e5).toISOString();
      const { data: msg } = await sb.from('mabel_mensajes').select('direccion,tipo,texto,creado').eq('tel_key', tk).gte('creado', desdeMs).order('creado').limit(200);
      const ms = (msg || []).filter((m: any) => !TIPOS_NADA.includes(String(m.tipo))).map((m: any) => ({ ...m, t: new Date(m.creado).toISOString() }));
      const auto = (m: any) => m.tipo === 'plantilla' || m.tipo === 'ausente' || /Gracias por elegir Emma Indumentaria|mensaje autom[aá]tico de Emma|me confirm[aá]s con un S[ÍI]|Formas de pago/i.test(String(m.texto || ''));
      const resp = ms.filter((m: any) => (m.direccion === 'out' || m.direccion === 'echo') && m.tipo !== 'reaction' && !auto(m));
      const ult = resp[resp.length - 1];
      const despues = ms.filter((m: any) => m.direccion === 'in' && (!ult || m.t > ult.t));
      if (despues.some((m: any) => !soloAgradece(m))) continue; // lo último de ella es una pregunta o un pedido real
      const ecoDespues = resp.some((m: any) => m.direccion === 'echo' && m.t > ultimo);
      const { data: cv } = await sb.from('conversaciones').select('datos').eq('id', tk).maybeSingle();
      if (cv?.datos?.estado === 'yanaina' && String(cv.datos.hasta || '') > ahora && !ecoDespues) continue; // la tiene Yanaina y no le escribió
      if ((RE_RECLAMO.test(txtMot) || ['cambio', 'especial'].includes(String(d.categoria))) && !ecoDespues) continue;
      // ¿qué regla aplica?
      let regla = '';
      const { data: cls } = await sb.from('clientas').select('id,datos').eq('tel_key', tk).eq('borrado', false);
      const cids = (cls || []).map((x: any) => x.id);
      const { data: ped } = cids.length ? await sb.from('pedidos').select('id,num,estado,datos,borrado').in('clienta_id', cids) : { data: [] as any[] };
      const abiertos = (ped || []).filter((r: any) => !r.borrado && ['pendiente', 'listo', 'guardado'].includes(r.estado) && !r.datos?.cambio);
      // Más plazo: queda abierto mientras tenga un pedido sin pagar sin el plazo cargado en la app (misma regla que resolverPendientes)
      if (RE_PLAZO.test(txtMot) && abiertos.some((r: any) => !pagado(r.datos) && !r.datos?.guardadoSinPagar?.hasta)) continue;
      const esPago = d.categoria === 'pago' || ms0.some((m: any) => m.categoria === 'pago');
      if (esPago && (ped || []).length) {
        const fPago = ms0.filter((m: any) => m.categoria === 'pago').map((m: any) => String(m.fecha)).sort()[0] || String(d.creado || '');
        const { data: gs } = await sb.from('pagos').select('id,fecha').in('pedido_id', (ped || []).map((r: any) => r.id)).eq('borrado', false).gt('fecha', fPago).limit(1);
        if (gs?.length) regla = 'se registró el pago después del pase';
      }
      // 18/12 (tanda 1): solo el "." final del equipo cierra el pase (lo cierra al llegar el eco). Una respuesta del equipo sin punto deja el pase
      // abierto aunque la clienta agradezca; el saludo de Mabel o su "ya se lo paso" no cuentan como respuesta.
      const respMabel = resp.filter((m: any) => m.t > ultimo && m.direccion === 'out' && !esSoloSaludoOPase(String(m.texto || '')));
      // 30/12 (Auditoría, arreglo de pagos 1): que Mabel conteste ya no cierra el pase; queda abierto hasta que el equipo conteste o lo cierre
      void respMabel;
      if (!regla) {
        const nums = [...txtMot.matchAll(/#(\d{1,5})/g)].map((x) => +x[1]);
        const citados = nums.length ? (ped || []).filter((r: any) => nums.includes(+r.num)) : [];
        // Sin pedidos abiertos cuenta solo si alguno salió o se cerró DESPUÉS del pase (lo que la tenía pendiente se resolvió así);
        // una pregunta general sin respuesta (ej. "¿venden por mayor?") no se cierra por no tener pedido.
        const diaPase = diaUY(String(ms0[0]?.fecha || d.creado || ultimo));
        const cerroDespues = (ped || []).some((r: any) => !['pendiente', 'listo', 'guardado'].includes(r.estado) && String(r.datos?.fechas?.[r.estado] || r.datos?.fechas?.enviado || '') >= diaPase);
        if (!abiertos.length && cerroDespues) regla = 'no tiene pedidos abiertos (el pedido salió o se cerró después del pase)';
        else if (citados.length && citados.every((r: any) => r.borrado || !['pendiente', 'listo', 'guardado'].includes(r.estado))) regla = 'el pedido ' + citados.map((r: any) => '#' + r.num).join(', ') + ' ya salió o se cerró';
      }
      if (!regla) continue;
      out.push({ id: row.id, telKey: tk, nombre: String(cls?.[0]?.datos?.nombre || d.tel || tk), motivo: String(ms0[0]?.motivo || d.motivo || '').slice(0, 160), ultimo, regla });
      if (!opt.dry) await sb.from('derivados').update({ datos: { ...d, resuelto: ahora, resueltoPor: 'cerrado solo: ' + regla, cerradoSolo: true } }).eq('id', row.id);
    } catch (e) { out.push({ id: row.id, error: String((e as Error).message || e).slice(0, 120) }); }
  }
  return out;
}

// ─── Escritura con control de cambios ─────────────────────────
const normD = (v: any) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
// Lista de direcciones de cadetería de la clienta (3/11): la principal es datos.direccion; las demás quedan en datos.direcciones.
function sumarDireccion(d: any, dir: string, barrio: string, etiqueta: string) {
  const l = Array.isArray(d.direcciones) ? [...d.direcciones] : [];
  if (d.direccion && !l.some((x: any) => normD(x.direccion) === normD(d.direccion))) l.push({ direccion: d.direccion, barrio: d.barrio || '' });
  const i = l.findIndex((x: any) => normD(x.direccion) === normD(dir));
  const nueva = { ...(i >= 0 ? l[i] : {}), direccion: dir, barrio: barrio || (i >= 0 ? l[i].barrio : ''), ...(etiqueta ? { etiqueta } : {}) };
  if (i >= 0) l[i] = nueva; else l.push(nueva);
  return l.slice(-5);
}
export async function guardarPedido(row: any, datos: any, op: { sinCT?: boolean } = {}) {
  const { data, error } = await sb.from('pedidos').update({ estado: datos.estado || 'pendiente', entrega: datos.entrega || 'sin_definir', datos, actualizado: new Date().toISOString() }).eq('id', row.id).eq('actualizado', row.actualizado).select('id');
  if (error) throw new Error('No se pudo guardar el pedido: ' + error.message);
  if (!data?.length) throw new Error('conflicto: el pedido cambió mientras se guardaba');
  void op; // 30/12: el recálculo del cobra todo NO va acá (daba conflicto al guardar varios pedidos en un bucle): cada camino llama a recalcCobraTodo al terminar
}
export async function guardarClienta(row: any, datos: any) {
  const { data, error } = await sb.from('clientas').update({ datos, actualizado: new Date().toISOString() }).eq('id', row.id).eq('actualizado', row.actualizado).select('id');
  if (error) throw new Error('No se pudo guardar la clienta: ' + error.message);
  if (!data?.length) throw new Error('conflicto: la ficha cambió mientras se guardaba');
}
// 02/01 (Auditoría, decisión 5, Yoan "Sí, va"): cada pago se guarda todo junto o nada. La función de la base
// registrar_pago_atomico inserta las filas de pagos y actualiza los pedidos en una sola transacción: si un pedido cambió
// mientras se guardaba, no queda nada guardado y se reintenta. Si la función todavía no está en la base (antes de la
// migración), se sigue con el camino de antes (fila primero y vuelta atrás a mano), así el orden de publicación no rompe nada.
let pagoAtomicoOk: boolean | null = null;
export async function hayPagoAtomico(): Promise<boolean> {
  if (pagoAtomicoOk !== null) return pagoAtomicoOk;
  const { error } = await sb.rpc('registrar_pago_atomico', { p_pagos: [], p_pedidos: [] });
  pagoAtomicoOk = !error;
  if (error) console.error('registrar_pago_atomico no disponible, camino de antes:', error.message);
  return pagoAtomicoOk;
}
export const filaPago = (g: any) => ({ id: g.id, pedido_id: g.pedidoId, cuenta: g.cuenta, monto: g.monto, fecha: g.fecha, comprobante: g.comprobante || null, datos: g });
export async function pagoAtomico(filas: any[], peds: { r: any; p: any }[]) {
  const { error } = await sb.rpc('registrar_pago_atomico', { p_pagos: filas, p_pedidos: peds.map(({ r, p }) => ({ id: r.id, actualizado: r.actualizado, estado: p.estado || 'pendiente', entrega: p.entrega || 'sin_definir', datos: p })) });
  if (!error) return;
  if (/conflicto/i.test(String(error.message))) throw new Error('conflicto: ' + error.message);
  throw new Error('No se pudo guardar el pago: ' + error.message);
}
export async function conReintento<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { if (String((e as Error).message).startsWith('conflicto')) return await fn(); throw e; }
}

// ─── pasar_a_yanaina ──────────────────────────────────────────
// 10/11: día de salida del pedido calculado con la hora REAL del pago (p.pago.fecha), no con el plazo del live.
// Domingo no sale nada; sábado salen cadetería, DAC y Núñez (DAC y Núñez antes de las 12); Correo solo de lunes a viernes.
// Pago pasadas las 20:00 (DAC: pasadas las 20 también, aunque sale al día siguiente): no se promete día, lo confirma Yanaina.
// 02/01 (Yoan: "para agencias corremos el cierre a las 10hs del mismo día en que salen"): Núñez y Correo Uruguayo salen el mismo día
// si se paga antes de las 10 de un día de salida; si no, el siguiente día de salida, y el día se dice directo. DAC sigue con su corte de las 15.
// El corte se cambia en Config corteAgencias ({ nunez: '10:00', correo: '10:00' }).
// 15/11: días sin salida (viaje, feriados). config.diasSinSalida = [{ fecha: 'AAAA-MM-DD', solo?: ['dac'|'nunez'|'correo'|'cadeteria'|'retiro'], motivo? }].
// Sin "solo", ese día no sale nada ni hay retiro. Las fechas de salida los saltean igual que al domingo.
export function sinSalida(cfg: any, fecha: string, kind: string) {
  if (kind === 'cadeteria' && SIN_CADETERIA.includes(fecha)) return true; // 9/12 (Grisal): 25/12 y 1/1 no hay cadetería
  const l = Array.isArray(cfg?.diasSinSalida) ? cfg.diasSinSalida : [];
  return l.some((x: any) => x?.fecha === fecha && (!Array.isArray(x.solo) || !x.solo.length || x.solo.includes(kind)));
}
/** 29/12 (Yoan, caso del 28/12): la cadetería pasa a las 9. Un paquete cargado en Grisal antes de las 9 sale ese día; si se cargó
 *  después, sale el siguiente día con cadetería (sin domingos, 25/12, 1/1 ni días sin salida de cadetería). */
export function diaSalidaCadete(ts: string, cfg: any): string {
  const t = new Date(ts), d = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(t);
  const h = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t);
  const ok = (f: string) => entregaCadete(f) && !sinSalida(cfg, f, 'cadeteria');
  let f = h < '09:00' ? d : sumarDias(d, 1);
  for (let i = 0; i < 14 && !ok(f); i++) f = sumarDias(f, 1);
  return f;
}
const DIAS_NOM = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
/** Días sin salida que vienen (desde hoy, hasta 14 días), para avisarle a Mabel: hasta cuándo se paga para que salga antes y qué día sale lo que se pague después. */
export function pausaTexto(cfg: any) {
  const hoy = hoyUY(), lim = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
  const l = (Array.isArray(cfg?.diasSinSalida) ? cfg.diasSinSalida : []).filter((x: any) => x?.fecha >= hoy && x.fecha <= lim).sort((a: any, b: any) => a.fecha.localeCompare(b.fecha));
  if (!l.length) return '';
  const dia = (f: string) => { const d = new Date(f + 'T12:00:00Z'); return DIAS_NOM[d.getUTCDay()] + ' ' + d.getUTCDate() + '/' + (d.getUTCMonth() + 1); };
  const sumar = (f: string, n: number) => new Date(new Date(f + 'T12:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
  const total = l.filter((x: any) => !Array.isArray(x.solo) || !x.solo.length);
  const nombre: Record<string, string> = { dac: 'DAC', nunez: 'Núñez', correo: 'Correo Uruguayo', cadeteria: 'cadetería', retiro: 'retiro' };
  const parciales = l.filter((x: any) => Array.isArray(x.solo) && x.solo.length).map((x: any) => dia(x.fecha) + ' no hay ' + x.solo.map((k: string) => nombre[k] || k).join(' ni '));
  // Último día de pago (antes de las 20 en cadetería, de las 15 en DAC o de las 10 del día de salida en Núñez y Correo) que todavía sale antes de la pausa, y qué día sale lo que se pague después.
  const at = (f: string, hh: string) => new Date(f + 'T' + hh + ':00-03:00').toISOString();
  const primero = l[0].fecha;
  let ultimo = '';
  for (let f = hoy; f < primero; f = sumar(f, 1)) { const r: any = salidaPrevista('cadeteria', '', at(f, '19:00'), cfg); if (r?.dia && r.dia === salidaPrevista('cadeteria', '', at(f, '19:00'), {})?.dia) ultimo = f; }
  const desp = total.length ? total[total.length - 1].fecha : l[l.length - 1].fecha;
  const tras = (tipo: string, ag: string) => (salidaPrevista(tipo, ag, at(desp, '12:00'), cfg) as any)?.texto || '';
  return 'PAUSA DE DESPACHO (el equipo está de viaje): ' + (total.length ? 'del ' + dia(total[0].fecha) + ' al ' + dia(desp) + ' no sale ningún envío ni hay retiro' : '') + (parciales.length ? (total.length ? '; además el ' : '') + parciales.join('; ') : '') + '. '
    + (ultimo ? 'Último pago que sale antes del viaje: el ' + dia(ultimo) + ' hasta las 20:00 en cadetería (cadetería ' + ((salidaPrevista('cadeteria', '', at(ultimo, '19:00'), cfg) as any)?.texto || '') + '; Núñez ' + ((salidaPrevista('agencia', 'nunez', at(ultimo, '19:00'), cfg) as any)?.texto || '') + '; Correo ' + ((salidaPrevista('agencia', 'correo', at(ultimo, '19:00'), cfg) as any)?.texto || '') + ') y DAC hasta las 15:00 (' + String((salidaPrevista('agencia', 'dac', at(ultimo, '14:00'), cfg) as any)?.texto || '').replace(/^sale hoy \((.+?)\)/, 'sale el $1') + '). ' : '')
    + (ultimo ? 'Lo que se pague después' : 'Lo que se pague ahora') + ': cadetería ' + tras('cadeteria', '') + '; Núñez ' + tras('agencia', 'nunez') + '; DAC ' + tras('agencia', 'dac') + '; Correo Uruguayo ' + tras('agencia', 'correo') + '. '
    + 'Usá estos días tal cual (SALIDAS SI PAGA AHORA y salida_prevista ya los tienen en cuenta), solo si pregunta cuándo sale o por qué tarda; no la pases a Yanaina por esto. Retiro esos días no hay: ofrecé el primer día con horario cargado o "escribinos para coordinar a la vuelta".';
}
/** 29/12 (Yoan: "si paga y pide cadetería antes de las 20 sale al día siguiente"): la salida cuenta desde lo último de las dos cosas,
 *  el pago y el momento en que quedó cargada la cadetería (p.entregaDesde, lo guarda guardar_entrega). Si ya llegaron las 9 del día
 *  prometido y el pedido no salió (no está en Grisal), no se promete otro día: lo confirma el equipo. Los guardados no entran acá. */
export function salidaDelPedido(p: any, tipo: string, agencia: string, cfg: any = {}) {
  const base = [p?.pago?.fecha, tipo === 'cadeteria' ? p?.entregaDesde : null, p?.salioDeGuardado?.ts].filter(Boolean).map(String).sort().pop() || null;
  const sp: any = salidaPrevista(tipo, agencia, base, cfg);
  if (tipo !== 'cadeteria' || !sp?.iso || p?.estado === 'guardado') return sp;
  const hoy = hoyUY(), hora = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  if (hoy > sp.iso || (hoy === sp.iso && hora >= '09:00')) return { texto: 'Ya pasó el día de salida que le correspondía (' + sp.dia + ') y el paquete todavía no se cargó en la cadetería: no le prometas día ni digas que salió. Si pregunta cuándo sale o dónde está: "Lo reviso con el equipo y te confirmo 🫶" y pasá a Yanaina (entrega, con_frase_propia) con "Pasó el día de salida, no se cargó en Grisal y pregunta cuándo sale".', vencida: true };
  return sp;
}
/** 02/01: hora de corte (en horas, 10 = 10:00) de Núñez o Correo Uruguayo, desde Config corteAgencias. */
export function corteAgencia(cfg: any, kind: string): number {
  const v = String(cfg?.corteAgencias?.[kind] || '10:00').match(/^(\d{1,2})(?::(\d{2}))?/);
  return v ? +v[1] + (+(v[2] || 0)) / 60 : 10;
}
export function salidaPrevista(tipo: string, agencia: string, pagoISO: string | null, cfg: any = {}) {
  if (!pagoISO) return null;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', minute: '2-digit' }).formatToParts(new Date(pagoISO)).map((x) => [x.type, x.value]));
  const h = +p.hour + (+p.minute) / 60, d0 = new Date(Date.UTC(+p.year, +p.month - 1, +p.day, 12));
  const fmt = (d: Date) => DIAS_NOM[d.getUTCDay()] + ' ' + d.getUTCDate() + '/' + (d.getUTCMonth() + 1);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const ag = String(agencia || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const kind = tipo === 'cadeteria' ? 'cadeteria' : /\bdac\b/.test(ag) ? 'dac' : /nunez|nunes/.test(ag) ? 'nunez' : /correo/.test(ag) ? 'correo' : null;
  // 10/12 (caso del 10/12): sin entrega definida no se deriva por "cuándo sale": primero se define (o se carga la que pidió).
  if (tipo !== 'cadeteria' && tipo !== 'agencia') return { texto: 'Todavía no está definido cómo lo recibe: no lo pases a Yanaina por esto. Si pidió que se lo manden (cadete), cargá la cadetería con guardar_entrega (si hay una dirección guardada, confirmala primero); si no dijo cómo, preguntale. Con la entrega cargada, salida_prevista dice el día.', sin_entrega: true };
  if (!kind) return { texto: 'No hay salida calculable para esta agencia: que lo confirme Yanaina.', confirmar_yanaina: true };
  const sab = kind !== 'correo';
  const sigue = (desde: Date, pausa = true) => { let d = new Date(desde.getTime() + 864e5); while (d.getUTCDay() === 0 || (d.getUTCDay() === 6 && !sab) || (kind === 'cadeteria' && !entregaCadete(iso(d))) || FERIADOS_ENVIO.includes(iso(d)) || (pausa && sinSalida(cfg, iso(d), kind))) d = new Date(d.getTime() + 864e5); return d; }; // 29/12: cadetería tampoco sale el 25/12 ni el 1/1
  const cuando = (d: Date) => kind === 'cadeteria' ? '' : (kind === 'dac' ? (d.getUTCDay() === 6 ? ' antes de las 12' : ' entre las 17 y las 18') : (d.getUTCDay() === 6 ? ' antes de las 12' : ' al mediodía'));
  if (kind === 'nunez' || kind === 'correo') {
    const corte = corteAgencia(cfg, kind);
    const saleEse = (x: Date, pausa = true) => x.getUTCDay() !== 0 && (x.getUTCDay() !== 6 || sab) && !FERIADOS_ENVIO.includes(iso(x)) && !(pausa && sinSalida(cfg, iso(x), kind));
    const dA = h < corte && saleEse(d0) ? d0 : sigue(d0), dB = h < corte && saleEse(d0, false) ? d0 : sigue(d0, false);
    return { texto: 'sale el ' + fmt(dA) + cuando(dA) + (iso(dA) !== iso(dB) ? ' (el equipo está de viaje)' : ''), dia: fmt(dA), iso: iso(dA) };
  }
  if (h >= 20) {
    // Pasadas las 20 entra al corte del día siguiente. Sin pausa lo confirma Yanaina; si una pausa corre la salida, el día ya es seguro.
    const base = new Date(d0.getTime() + 864e5), dP = sigue(base), dN = sigue(base, false);
    if (iso(dP) !== iso(dN)) return { texto: 'sale el ' + fmt(dP) + cuando(dP) + ' (el equipo está de viaje)', dia: fmt(dP), iso: iso(dP) };
    // 29/12 (Yoan: "que diga el día"): en cadetería, pasadas las 20 se dice el día directo (paga lunes 21 h, sale miércoles). Las agencias siguen con Yanaina.
    if (kind === 'cadeteria') return { texto: 'sale el ' + fmt(dP), dia: fmt(dP), iso: iso(dP) };
    return { texto: 'Pagó pasadas las 20 hs: no le prometas día, Yanaina le confirma el día de salida.', confirmar_yanaina: true };
  }
  if (kind === 'dac' && h < 15 && d0.getUTCDay() >= 1 && d0.getUTCDay() <= 5 && !FERIADOS_ENVIO.includes(iso(d0)) && !sinSalida(cfg, iso(d0), 'dac')) return { texto: 'sale el ' + fmt(d0) + ' entre las 17 y las 18', dia: fmt(d0), iso: iso(d0) };
  const d = sigue(d0);
  return { texto: 'sale el ' + fmt(d) + cuando(d), dia: fmt(d), iso: iso(d) };
}
/** 11/12: "mañana jueves 11/12" / "hoy …" / "el sábado 13/12" para el día de salida (salidaPrevista). */
export function saleCuandoTxt(r: any, hoy = hoyUY()): string {
  if (!r?.dia || !r?.iso) return '';
  const man = new Date(Date.parse(hoy + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10);
  void hoy; void man; return 'el ' + r.dia; // 30/12 (Auditoría, entregas 1): nunca "hoy" ni "mañana", siempre el día con nombre y fecha
}
// ─── Bandeja de derivados (pestaña Mabel de la app, 11/11) ─────
// Cada pase a Yanaina deja una fila en la tabla derivados con su categoría. La app la muestra como pendiente hasta que alguien toca "Resuelto".
export const CATEGORIAS = ['pedido', 'pago', 'entrega', 'cambio', 'especial', 'yharol', 'otros'];
/** Categoría por palabras del motivo: se usa cuando Mabel no la manda o manda una que no existe. */
export function categoriaDe(motivo: string): string {
  const m = String(motivo || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/yharol|yarol|maquillaje|perfum|bazar/.test(m)) return 'yharol';
  if (/\bcambio\b|cambiar (la|el|los|las|de talle)|devoluci|devolver/.test(m)) return 'cambio';
  if (/desconoce|no (lo |la )?pidio|no es (de ella|suyo|mio)|(prenda|remera|pantalon|short|cosa|algo|una|uno)s? de (mas|menos)|le falta|falta (una|la|el) |equivocad|mal anotad|reclam|no coincide con lo que pidio|numero sin pedido|sin pedido (abierto|de un live)|varios pedidos|dice ser/.test(m)) return 'pedido';
  if (/comprobante|transfi|pago\b|pagar|pagado|faltan \$|mercado ?pago|\bmp\b|link|cuenta|efectivo|plazo/.test(m)) return 'pago';
  if (/agencia|cadete|envio|enviar|retir|direccion|barrio|salio|sale |despach|dac\b|nunez|correo|local/.test(m)) return 'entrega';
  if (/agregar|sumar|guardar|guardad|avis(en|ar) cuando|consulta|pregunta (si|por)|talle|prenda|precio|tene[sn]\b|tienen|queda[n]?\b|\bhay\b|cuanto (sale|cuesta)|proximo vivo/.test(m)) return 'especial';
  return 'otros';
}
// 14/11 (MAC-07, MAC-08): UN solo pendiente por clienta. Los motivos se suman como lista con fecha (motivos[]) y `motivo`
// queda como texto armado para la app (lo más nuevo arriba). La categoría es la más urgente (orden de CATEGORIAS),
// salvo que la hayan puesto a mano en la app (categoriaManual). Si había varias filas pendientes, se unen en una y las
// otras quedan resueltas con "unido a …". "Resuelto" en la app resuelve así a la clienta entera.
// Devuelve null si no se pudo guardar (se reintenta una vez): en ese caso NO se le promete a la clienta que le escriben.
// repetido = ya había un motivo pendiente de la MISMA categoría de antes de `antesDe` (inicio del turno): el pase va en silencio.
const urg = (c: string) => { const i = CATEGORIAS.indexOf(c); return i < 0 ? 99 : i; };
const fechaCorta = (iso: string) => { try { return new Intl.DateTimeFormat('es-UY', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)).replace(',', ''); } catch (_) { return ''; } };
export const motivosDe = (d: any): any[] => Array.isArray(d?.motivos) && d.motivos.length ? d.motivos : [{ fecha: d?.ultimo || d?.creado || new Date().toISOString(), categoria: d?.categoria || 'otros', motivo: String(d?.motivo || 'Sin motivo'), ...(d?.silencio ? { silencio: true } : {}) }];
const textoMotivos = (ms: any[]) => ms.slice(-6).reverse().map((m) => fechaCorta(m.fecha) + ' · ' + m.motivo).join('\n') + (ms.length > 6 ? '\n(+' + (ms.length - 6) + ' anteriores)' : '');
async function dosVeces<T>(f: () => PromiseLike<{ data?: T; error: any }>) { let r = await f(); if (r.error) { await new Promise((x) => setTimeout(x, 400)); r = await f(); } return r; }
// 11/12: alerta al resumen del equipo (app.ts engancha alertarEquipo; sin enganche no hace nada).
let HOOK_AL: null | ((clave: string, texto: string, o: any) => Promise<any>) = null;
export const ponerHookAlerta = (f: typeof HOOK_AL) => { HOOK_AL = f; };
export async function alertarHook(clave: string, texto: string, o: any) { try { if (HOOK_AL) await HOOK_AL(clave, texto, o); } catch (e) { console.error('alerta:', (e as Error).message); } }
/** 11/12: ¿el guardado espera a propósito? esperaPedido (id) o la última nota ⏸️ ("espera el pedido #X" / "para el próximo vivo"). */
export function esperaDe(p: any): { pedido?: string; proximoVivo?: boolean } {
  if (p?.esperaPedido) return { pedido: String(p.esperaPedido) };
  const ls = String(p?.notas || '').split('\n').filter((l: string) => l.trim().startsWith('⏸️'));
  const u = ls[ls.length - 1] || '';
  const m = u.match(/espera el pedido #(\d+)/i); if (m) return { pedido: m[1] };
  if (/pr[óo]ximo vivo/i.test(u)) return { proximoVivo: true };
  return {};
}
// 10/12 (alertas del chat madre): app.ts engancha alertaDerivado (alertas.ts) acá; grisal-envios no lo engancha.
let HOOK_DV: null | ((telKey: string, c: any, motivo: string, categoria: string, id: string, origen: string) => Promise<void>) = null;
export const ponerHookDerivado = (f: typeof HOOK_DV) => { HOOK_DV = f; };
export async function registrarDerivado(telKey: string, c: any, motivo: string, categoria: string | undefined, silencio: boolean, origen: string, antesDe?: string): Promise<{ id: string; repetido: boolean } | null> {
  const r = await registrarDerivado0(telKey, c, motivo, categoria, silencio, origen, antesDe);
  if (r && !r.igual && HOOK_DV) { const cat = CATEGORIAS.includes(String(categoria)) ? String(categoria) : categoriaDe(motivo); await HOOK_DV(telKey, c, motivo, cat, r.id, origen).catch((e) => console.error('alerta derivado:', (e as Error).message)); }
  return r;
}
async function registrarDerivado0(telKey: string, c: any, motivo: string, categoria: string | undefined, silencio: boolean, origen: string, antesDe?: string): Promise<{ id: string; repetido: boolean; igual?: boolean } | null> {
  try {
    const cat = CATEGORIAS.includes(String(categoria)) ? String(categoria) : categoriaDe(motivo);
    const ahora = new Date().toISOString(), mot = String(motivo || 'Sin motivo').replace(/\s+/g, ' ').trim().slice(0, 300);
    const corte = antesDe || ahora;
    const { data: ab, error: e0 } = await dosVeces(() => sb.from('derivados').select('id,datos').eq('datos->>telKey', telKey).eq('borrado', false).order('actualizado', { ascending: false }).limit(30));
    if (e0) { console.error('derivados (leer):', e0.message); return null; }
    const pend = ((ab || []) as any[]).filter((r) => r.datos && !r.datos.resuelto);
    const previos = pend.flatMap((r) => motivosDe(r.datos));
    const repetido = previos.some((m) => m.categoria === cat && String(m.fecha) < corte);
    // 18/12 (tanda 4): si el pase abierto ya tiene este mismo aviso, no se vuelve a sumar (el repaso lo sumaba cada 5 min: 138 copias)
    const mismo = pend.find((r) => motivosDe(r.datos).some((m: any) => String(m.motivo || '').replace(/\s+/g, ' ').trim() === mot));
    if (mismo) return { id: mismo.id, repetido: true, igual: true };
    const nuevo = { fecha: ahora, categoria: cat, motivo: mot, origen, ...(silencio || repetido ? { silencio: true } : {}) };
    if (!pend.length) {
      // 14/11 tarde: si el último pendiente lo cerró el equipo al escribirle desde el celular, se reabre esa misma fila (queda la historia)
      const re = ((ab || []) as any[]).find((r) => r.datos?.resueltoPor === 'equipo respondió' && String(r.datos.resuelto || '') > new Date(Date.now() - 7 * 864e5).toISOString());
      if (re) {
        const ms = [...motivosDe(re.datos), nuevo].slice(-15);
        const d2: any = { ...re.datos, categoria: re.datos.categoriaManual ? re.datos.categoria : cat, motivos: ms, motivo: textoMotivos(ms), ultimo: ahora, veces: (+re.datos.veces || 1) + 1, resuelto: null, reabierto: ahora, silencio: !!nuevo.silencio, clienteId: c?.id || re.datos.clienteId || null };
        delete d2.resueltoPor; delete d2.resueltoEquipo;
        const { error } = await dosVeces(() => sb.from('derivados').update({ datos: d2 }).eq('id', re.id));
        if (error) { console.error('derivados (reabrir):', error.message); return null; }
        return { id: re.id, repetido: false };
      }
      const id = 'dv' + telKey + Date.now().toString(36);
      const datos = { id, telKey, tel: c?.datos?.tel || '0' + telKey, clienteId: c?.id || null, categoria: cat, motivo: textoMotivos([nuevo]), motivos: [nuevo], silencio: !!nuevo.silencio, origen, creado: ahora, ultimo: ahora, veces: 1, resuelto: null };
      const { error } = await dosVeces(() => sb.from('derivados').insert({ id, datos, borrado: false }));
      if (error) { console.error('derivados (crear):', error.message); return null; }
      return { id, repetido: false };
    }
    // Se queda la fila con categoría puesta a mano; si no, la más urgente; si empatan, la más vieja.
    const keep = [...pend].sort((x, y) => (y.datos.categoriaManual ? 1 : 0) - (x.datos.categoriaManual ? 1 : 0) || urg(x.datos.categoria) - urg(y.datos.categoria) || String(x.datos.creado).localeCompare(String(y.datos.creado)))[0];
    const vistos = new Set<string>();
    const todos = [...previos, nuevo].filter((m) => { const k = m.fecha + '|' + m.motivo; if (vistos.has(k)) return false; vistos.add(k); return true; }).sort((x, y) => String(x.fecha).localeCompare(String(y.fecha))).slice(-15);
    const categoriaFinal = keep.datos.categoriaManual ? keep.datos.categoria : [...todos].sort((x, y) => urg(x.categoria) - urg(y.categoria))[0].categoria;
    const veces = pend.reduce((n, r) => n + (+r.datos.veces || 1), 0) + 1;
    const datos = { ...keep.datos, categoria: categoriaFinal, motivos: todos, motivo: textoMotivos(todos), ultimo: ahora, veces, clienteId: c?.id || keep.datos.clienteId || null, silencio: todos.every((m) => m.silencio) };
    const { error } = await dosVeces(() => sb.from('derivados').update({ datos }).eq('id', keep.id));
    if (error) { console.error('derivados (sumar):', error.message); return null; }
    for (const r of pend) if (r.id !== keep.id) {
      const { error: e2 } = await sb.from('derivados').update({ datos: { ...r.datos, resuelto: ahora, resueltoPor: 'Mabel: unido a ' + keep.id, unidoA: keep.id } }).eq('id', r.id);
      if (e2) console.error('derivados (unir):', e2.message);
    }
    return { id: keep.id, repetido };
  } catch (e) { console.error('derivados:', (e as Error).message || e); return null; }
}

// 14/11 (MAC-01): la frase de pase le pide a la clienta que escriba. Esa respuesta queda SIN LEER en el celular de Yanaina
// (con notificación) y Mabel no la contesta mientras el pendiente siga abierto (conversaciones.datos.espera).
// 14/11 tarde: el equipo le escribió a la clienta desde el celular: sus pendientes pasan a resueltos ("equipo respondió").
// Si la clienta vuelve a escribir y nadie le contesta, el repaso de sin respuesta reabre la fila (registrarDerivado).
export async function resolverPorEquipo(telKey: string) {
  // 25/11: misma regla que el repaso (un pedido de más plazo sin el plazo cargado en la app queda abierto)
  return (await resolverPendientes(telKey, 'equipo respondió')).cerrados;
}

// 25/11 (pendientes que se reabrían solos): cierra los pendientes de una clienta cuando el equipo ya le contestó.
// Excepción: si el pendiente es de "más plazo para pagar" y ningún pedido abierto sin pagar tiene el plazo cargado en la app
// (guardado sin pagar con fecha), queda abierto con el motivo "Yanaina dijo que sí: falta cargar el plazo en la app".
export const RE_PLAZO = /plazo|m[aá]s (tiempo|d[ií]as)|pr[oó]rroga|esper(a|e|ar)(le|me|s)? (hasta|para pagar|el pago)|pagar(lo)? (en partes|despu[eé]s|m[aá]s adelante|la semana|el (lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo))|cuando cobre|cobro (el|del) sueldo/i;
const FALTA_PLAZO = 'Yanaina dijo que sí: falta cargar el plazo en la app';
// 18/12 (tanda 1, cierre de pases): ¿el mensaje de Mabel es solo su saludo o la frase del pase? No cuenta como respuesta.
export function esSoloSaludoOPase(texto: string) {
  const t = String(texto || '');
  if (RE_PASE.test(t) || RE_AVISO_PROPIO.test(t)) return true;
  const resto = t.replace(/hola bella,?\s*(soy mabel[^.!?\n]*)?[.!?]?/gi, '').replace(/contame|decime|en qu[eé] te (puedo )?ayudar/gi, '').replace(/\p{Extended_Pictographic}|\uFE0F|[\s.,!¡¿?]/gu, '');
  return resto.length < 4;
}
// 18/12 (tanda 1): Mabel retomó y le contestó a la clienta sin volver a pasarlo: se cierran sus pases abiertos de antes de este turno.
// Quedan abiertos los de pago, cambio, pedido (sacar prendas, total), especial y Yharol, los reclamos y el plazo sin cargar.
const CAT_RETOMA = ['entrega', 'otros'];
export async function cerrarPorRetoma(telKey: string, antesDe: string) {
  const { data } = await sb.from('derivados').select('id,datos').eq('datos->>telKey', telKey).eq('borrado', false).order('actualizado', { ascending: false }).limit(10);
  const ahora = new Date().toISOString(); let n = 0;
  for (const r of data || []) {
    const d = r.datos || {}; if (d.resuelto || d.unidoA) continue;
    if (String(d.creado || '') >= antesDe) continue;
    const ms = motivosDe(d), txt = [d.motivo, ...ms.map((m: any) => m.motivo)].join(' ');
    const cats = [d.categoria, ...ms.map((m: any) => m.categoria)].map((x: any) => String(x || 'otros'));
    if (!cats.every((c) => CAT_RETOMA.includes(c))) continue;
    if (RE_RECLAMO.test(txt) || RE_PLAZO.test(txt) || txt.includes(FALTA_PLAZO)) continue;
    const { error } = await sb.from('derivados').update({ datos: { ...d, resuelto: ahora, resueltoPor: 'Mabel retomó y contestó', cerradoSolo: true } }).eq('id', r.id);
    if (!error) n++;
  }
  return n;
}
export async function resolverPendientes(telKey: string, porque: string, antesDe = '') {
  const out = { cerrados: 0, abiertos: 0 };
  const { data, error } = await sb.from('derivados').select('id,datos').eq('datos->>telKey', telKey).eq('borrado', false).order('actualizado', { ascending: false }).limit(10);
  if (error) { console.error('derivados (resolver):', error.message); return out; }
  const pend = (data || []).filter((r: any) => r.datos && !r.datos.resuelto && (!antesDe || String(r.datos.creado || '') <= antesDe));
  if (!pend.length) return out;
  let plazoCargado: boolean | null = null;
  const tienePlazo = async () => {
    if (plazoCargado !== null) return plazoCargado;
    const { data: cls } = await sb.from('clientas').select('id').eq('tel_key', telKey).eq('borrado', false);
    const ids = (cls || []).map((x: any) => x.id);
    const { data: ps } = ids.length ? await sb.from('pedidos').select('datos').in('clienta_id', ids).eq('borrado', false).in('estado', ['pendiente', 'listo', 'guardado']) : { data: [] as any[] };
    const sinPagar = (ps || []).map((r: any) => r.datos).filter((p: any) => p && !pagado(p));
    plazoCargado = !sinPagar.length || sinPagar.some((p: any) => p.guardadoSinPagar?.hasta);
    return plazoCargado;
  };
  const ahora = new Date().toISOString();
  for (const r of pend) {
    const motivos = motivosDe(r.datos), txt = [r.datos.motivo, ...motivos.map((m: any) => m.motivo)].join(' ');
    if (RE_PLAZO.test(txt) && !(await tienePlazo())) {
      if (!String(r.datos.motivo || '').includes(FALTA_PLAZO)) {
        const ms = [...motivos, { fecha: ahora, categoria: 'pago', motivo: FALTA_PLAZO, origen: 'repaso', silencio: true }].slice(-15);
        await sb.from('derivados').update({ datos: { ...r.datos, categoria: r.datos.categoriaManual ? r.datos.categoria : 'pago', motivos: ms, motivo: textoMotivos(ms), ultimo: ahora } }).eq('id', r.id);
      }
      out.abiertos++; continue;
    }
    const { error: e } = await sb.from('derivados').update({ datos: { ...r.datos, resuelto: ahora, resueltoPor: porque, resueltoEquipo: true } }).eq('id', r.id);
    if (e) console.error('derivados (resolver):', e.message); else out.cerrados++;
  }
  return out;
}

// 1/12: frase más corta (antes: 'Ya se lo paso a Yanaina. Contame en un mensaje qué necesitás y ella te contesta 🫶').
// 18/12 (tanda 3, auditoría punto 10): no nombra a Yanaina ni promete hora (antes: 'Dale bella, ya se lo paso a Yanaina 🫶').
export const FRASE_PASE = 'Eso lo tiene que responder alguien del equipo, ya se lo paso y te contestan apenas puedan 🫶';
// 15/11: durante el modo ausente que atiende, el pase avisa que Yanaina contesta a la vuelta.
export const FRASE_PASE_AUSENTE = 'Eso lo tiene que responder alguien del equipo, ya se lo paso y te contestan a la vuelta del viaje 🫶';
// 20/11 (Tanda D, D-2 y D-9): la frase la decide la herramienta. Durante el vivo nadie puede contestar; lo de Yharol lleva su frase.
export const FRASE_PASE_VIVO = 'Eso lo tiene que responder alguien del equipo, ya se lo paso. Ahora estamos en vivo, apenas termine te contestan 🫶';
export const FRASE_YHAROL = 'Dale bella, le avisamos a Yharol por tu pedido 🫶';
export const frasePase = (ctx?: { ausente?: boolean; vivo?: boolean } | null, categoria?: string) => categoria === 'yharol' ? FRASE_YHAROL : ctx?.ausente ? FRASE_PASE_AUSENTE : ctx?.vivo ? FRASE_PASE_VIVO : FRASE_PASE;
// Frases de pase (la vieja sigue en el historial): para no repetirla y para sacarla cuando el pase va en silencio.
export const RE_PASE = /(ya le aviso a yanaina|ya se lo paso a yanaina|lo tiene que responder alguien del equipo|ya se lo paso y te contestan|contame en un mensaje qu[eé] necesit[aá]s|le avisamos a yharol)/i;
// 26/11 (caso #24): frases propias de un motivo que también cuentan como "ya se le avisó del pase".
export const RE_AVISO_PROPIO = /(ya no la estamos usando|le paso tu comprobante a yanaina|te paso con yanaina|lo consulto con yanaina|yanaina te (confirma|escribe|contesta)|el equipo te confirma|se lo paso al equipo|lo reviso con el equipo)/i;
// 26/11: ¿salió alguna frase de pase (o la frase propia del motivo) desde `desde`? Si no, el pase quedó sin aviso.
export async function seAvisoDesde(telKey: string, desde: string, frase = '') {
  const { data } = await sb.from('mabel_mensajes').select('texto').eq('tel_key', telKey).eq('direccion', 'out').gte('creado', desde).limit(40);
  const f = normB(frase).slice(0, 40);
  return (data || []).some((m: any) => { const t = String(m.texto || ''); return RE_PASE.test(t) || RE_AVISO_PROPIO.test(t) || (!!f && normB(t).includes(f)); });
}
export async function pasarAYanaina(ctx: Ctx, motivo: string, silencio = false, categoria?: string, frasePropia = false, fraseCaso = '') {
  // 25/11: en el repaso de una conversación que el equipo ya contestó (y la clienta no volvió a escribir) no se deriva nada.
  if (ctx.sinPase) return { ok: true, derivado: false, no_hace_falta: true, instruccion: 'El equipo ya le contestó a la clienta y ella no volvió a escribir: no hace falta pasarlo. Terminá la nota del repaso.' };
  // 4/11: cuando deriva Mabel, la conversación vuelve sola a Mabel en 1 hora (si Yanaina contesta desde el celu, el eco la deja más tiempo)
  const ahora = new Date(), hasta = new Date(ahora.getTime() + 7 * 24 * 3600e3); // 30/12 (Auditoría, 27/12): con un pase abierto Mabel queda callada hasta el "." o los botones (tope de seguridad: 7 días)
  const c = ctx.clienta;
  // 14/11 (MAC-07): primero el pendiente de la bandeja. Si no se pudo guardar, no se cambia la conversación ni se promete nada.
  // 14/11 (MAR-01): en_silencio solo vale si alguien del equipo le escribió en la última hora. Excepciones: el repaso (no le
  // escribe nunca), los cambios en plazo (van en silencio a la bandeja por decisión del 13/11) y los pedidos anteriores a Mabel.
  let silencioNegado = false;
  if (silencio && !ctx.repaso && categoria !== 'cambio' && !(ctx.anteriores && categoria === 'pago')) {
    const { data: ec } = await sb.from('mabel_mensajes').select('texto,tipo').eq('tel_key', ctx.telKey).eq('direccion', 'echo').gte('creado', new Date(ahora.getTime() - 2 * 3600e3).toISOString()).limit(20); // 18/12: 2 h (el equipo calla a Mabel 2 h)
    const equipoHablo = (ec || []).some((e: any) => !['edit', 'revoke', 'system', 'unsupported', 'ephemeral', 'reaction'].includes(String(e.tipo)) && !/Gracias por elegir Emma Indumentaria|mensaje autom[aá]tico de Emma|me confirm[aá]s con un S[ÍI]|Formas de pago/i.test(String(e.texto || '')));
    if (!equipoHablo) { silencio = false; silencioNegado = true; }
  }
  const dv = await registrarDerivado(ctx.telKey, c, motivo, categoria, silencio, categoria ? 'mabel' : 'regla', ctx.inicio);
  if (dv && categoria === 'cambio' && !ctx.repaso) await anotarCambio(ctx, motivo).catch((e) => console.error('cambio pendiente:', (e as Error).message)); // 19/12: seguimiento de cambios
  if (!dv) return { ok: false, derivado: false, error: 'No se pudo dejar el pase para Yanaina (falla al guardar).', instruccion: 'NO le digas que le avisás a Yanaina ni que alguien le escribe. Contestale solo lo que puedas resolver vos; si no hay nada para contestar, respondé exactamente "(sin mensaje)".' };
  const { data: prevCv } = await sb.from('conversaciones').select('datos').eq('id', ctx.telKey).maybeSingle();
  const prev = prevCv?.datos || {};
  // 26/11 (caso #24): el pase repetido solo se calla si a la clienta ya le salió la frase del pase desde el PRIMER pase de este
  // pendiente. Si el turno que derivó se descartó (reintento) y nunca se le dijo nada, se le dice ahora.
  const paseDesde = dv.repetido ? String(prev.paseDesde || prev.derivadoEn || ahora.toISOString()) : ahora.toISOString();
  const sinAviso = !!dv.repetido && !silencio && !ctx.repaso && !(await seAvisoDesde(ctx.telKey, paseDesde, prev.fraseAviso || ''));
  const repetido = dv.repetido && !sinAviso;
  const fraseAviso = silencio || repetido ? (dv.repetido ? prev.fraseAviso || '' : '') : (fraseCaso || (frasePropia && categoria !== 'yharol' ? '' : frasePase(ctx, categoria)));
  // 9/11: el repaso tiene que mirar lo que la clienta escribió y nadie contestó: desde el último mensaje nuestro (de Mabel o del equipo) anterior a este pase
  const { data: ultNuestro } = await sb.from('mabel_mensajes').select('creado').eq('tel_key', ctx.telKey).in('direccion', ['out', 'echo']).not('tipo', 'in', '(edit,revoke,reaction,system,ephemeral,unsupported)').order('creado', { ascending: false }).limit(1);
  const revisarDesde = ultNuestro?.[0]?.creado ? new Date(ultNuestro[0].creado).toISOString() : null;
  // 14/11 (punto 8): ya no se calla por "otro pase en las últimas 6 h". Solo se calla si ya había un pendiente del MISMO tema (repetido).
  const datos = { id: ctx.telKey, tel: c?.datos?.tel || '0' + ctx.telKey, clienteId: c?.id || null, estado: 'yanaina', motivo: String(motivo || 'Sin motivo').slice(0, 200), desde: ahora.toISOString(), hasta: hasta.toISOString() , derivadoEn: ahora.toISOString(), derivadoAntes: prev.derivadoEn || null, paseDesde, ...(fraseAviso ? { fraseAviso } : {}), ...(repetido && prev.avisado ? { avisado: prev.avisado } : {}), ...(prev.pagoRevision ? { pagoRevision: prev.pagoRevision } : {}), ...(revisarDesde ? { revisarDesde } : {}), ...(silencio ? { silencio: true } : {}), ...(repetido && !silencio ? { repetido: true } : {}), ...(!silencio && !repetido && !ctx.repaso ? { espera: ahora.toISOString() } : {}), ...(prev.repaso ? { repaso: prev.repaso } : {}), ...(prev.buscar ? { buscar: prev.buscar } : {}) };
  Object.assign(datos, conservarEspera(prev)); // 10/12: el pase no borra lo que quedó en espera
  const { error } = await sb.from('conversaciones').upsert({ id: ctx.telKey, datos, borrado: false, actualizado: ahora.toISOString() }, { onConflict: 'id' });
  if (error) throw new Error(error.message);
  ctx.derivado = true;
  if (silencio) return { ok: true, derivado: true, en_silencio: true, instruccion: 'Quedó para Yanaina en silencio: NO le escribas nada a la clienta sobre esto (ni "le aviso a Yanaina"). Si no hay otra cosa para contestarle, respondé exactamente "(sin mensaje)".' };
  if (sinAviso) ctx.paseSinAviso = true;
  if (repetido) return { ok: true, derivado: true, ya_estaba_pendiente: true, instruccion: 'Ya había un pase de este mismo tema esperando a Yanaina: quedó sumado. NO le repitas que le avisás a Yanaina. Si la clienta preguntó otra cosa que podés contestar, contestala; si no, respondé exactamente "(sin mensaje)".' };
  const notaSinAviso = sinAviso ? { nota_pase: 'Ya había un pase de este tema, pero todavía no se le avisó a la clienta: decile la frase ahora (una sola vez).' } : {};
  if (fraseCaso) return { ok: true, derivado: true, mensaje_para_la_clienta: fraseCaso, ...notaSinAviso };
  if (frasePropia && categoria !== 'yharol') return { ok: true, derivado: true, instruccion: 'Quedó para Yanaina. Decile solo la frase propia del caso, sin otra frase de pase.', ...notaSinAviso };
  return { ok: true, derivado: true, mensaje_para_la_clienta: frasePase(ctx, categoria), ...notaSinAviso, ...(silencioNegado ? { nota: 'No va en silencio: nadie del equipo le escribió en la última hora. Decile mensaje_para_la_clienta.' } : {}) };
}

// 14/11 (MAR-04): ¿es solo un agradecimiento o un "ok"? Mira todas las palabras ("ok gracias", "bien", "Mu has gracias 😘").
const PAL_ACK = new Set('ok oka okay okey oki okis dale listo genial perfecto bueno buenisimo bien gracias muchas mil bella bellas a vos igualmente un una beso besos besito besitos aguardo espero respuesta quedo atenta joya barbaro divino divina hermoso hermosa lindo linda super ahi va si sii claro de nada saludos abrazo abrazos amor mu has tranqui todo ya entendido entiendo vale sticker reaction te tu para mi mabel yanaina muy amable amables genia genias divinas buenisimo perfecta dios bendiciones bendicion chau nos vemos hablamos ahi'.split(' ')); // 26/11: "gracias mabel muy amable"
export function esAck(texto: string) {
  const t = String(texto || '');
  if (t.includes('?')) return false;
  const w = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-zñ\s]/g, ' ').split(/\s+/).filter(Boolean);
  if (!w.length) return true;
  if (w.length > 8) return false;
  return w.every((x) => PAL_ACK.has(x) || /^(ja)+j?$|^(je)+$|^gra+cias+$|^o+k+$|^s+i+$|^bes+o+s*$/.test(x));
}
/** ¿Hay una pregunta? (signo de pregunta o arranca como pregunta) */
export const esPregunta = (texto: string) => /\?/.test(String(texto || '')) || /^\s*(c[oó]mo|cu[aá]ndo|cu[aá]nto|cu[aá]l|d[oó]nde|qu[eé]|por qu[eé]|me (pas[aá]s|dec[ií]s|mand[aá]s|confirm[aá]s)|pod[eé]s|puedo|se puede|hay|tienen|ten[eé]s|sale|llega|ya (sali[oó]|est[aá]))(?!\p{L})/iu.test(String(texto || ''));

// ─── actualizar_nota ──────────────────────────────────────────
export async function actualizarNota(ctx: Ctx, texto: string) {
  if (!ctx.clienta) return { error: 'No hay ficha de clienta para este número; no se guardó la nota.' };
  const t = String(texto || '').trim().split('\n').slice(0, 3).join('\n').slice(0, 300);
  await conReintento(async () => {
    const { data } = await sb.from('clientas').select('*').eq('id', ctx.clienta.id).single();
    const d = { ...data.datos }; if (t) d.notaMabel = t; else delete d.notaMabel;
    await guardarClienta(data, d);
  });
  return { ok: true, nota: t };
}

// ─── marcar_pagado ───────────────────────────────────────────────
// ─── 10/12 (caso #15): comprobantes leídos al llegar, pagos en partes y pago en espera ───────────────
/** Lo que ya pagó en partes este pedido (filas de pagos con parcial: true). */
/** 30/12 (Yoan, Auditoría "paga al cadete = clientas habilitadas en ficha"): la clienta habilitada (ficha pagaTodoCadete) le paga
 *  todo al cadete al recibir (pedido + envío + extra de cobro). p.cadeteCobraTodo = { ts, monto, pedido, envio, extra }. Si después
 *  paga por transferencia, se suelta: el cadete vuelve a cobrar solo el envío. */
export const AVISO_COBRA_TODO = '🛵 Cadetería cobra todo';
export const extraCobroCadete = (cfg: any) => { const v = cfg?.extraCobroCadete; return v == null || v === '' ? 70 : Math.max(0, +v || 0); };
export function soltarCobraTodo(p: any) {
  if (!p?.cadeteCobraTodo) return;
  delete p.cadeteCobraTodo;
  if (p.cobroEnvio === 'monto') { p.cobroEnvio = 'cobrar'; p.cobroMonto = 0; }
  const av = String(p.avisoDespacho || '').split(' · ').map((t: string) => t.trim()).filter((t: string) => t && !t.startsWith(AVISO_COBRA_TODO)).join(' · ');
  if (av) p.avisoDespacho = av; else delete p.avisoDespacho;
}
/** 30/12: el monto del cobra todo se calcula SIEMPRE de cero, nunca se suma ni se copia. Viaje = pedidos de la clienta con el acuerdo
 *  (p.cadeteCobraTodo) que todavía no salieron (ni enviados, ni liberados, ni anulados). Lo que cobra el cadete = lo que falta pagar de
 *  esos pedidos (total − pagos a cuenta) + envío + cobro. Si ya está todo pago, el cadete cobra solo el envío. El acuerdo queda en la
 *  ficha aunque pague (así un "Deshacer pago" lo devuelve); se saca solo si cambia a agencia o retiro, o si dice que ya no. */
export const FUERA_VIAJE_CT = ['enviado', 'liberado', 'anulado'];
// El monto va SOLO en los pedidos que faltan pagar: un pedido pago del viaje queda en "cobrar" (o "pago" si pagó el envío) con 0,
// así si sale solo, el cadete no le cobra lo de otro. Si sale junto, Despacho toma el mayor. Si un pedido pago del viaje ya pagó
// el envío, el monto no lo vuelve a sumar (si después sale solo y el otro queda, al salir ya no cuenta y vuelve el envío).
export function aplicarCobraTodo(p: any, pedido: number, envio: number, extra: number) {
  const c = p.cadeteCobraTodo; if (!c) return;
  c.pedido = pedido; c.envio = envio; c.extra = extra; c.monto = pedido > 0 ? pedido + envio + extra : 0;
  const partes = String(p.avisoDespacho || '').split(' · ').map((t: string) => t.trim()).filter((t: string) => t && !t.startsWith(AVISO_COBRA_TODO));
  if (pagado(p)) { if (p.cobroEnvio === 'monto') { p.cobroEnvio = p.pago?.conEnvio ? 'pago' : 'cobrar'; p.cobroMonto = 0; } }
  else if (pedido > 0) {
    p.cobroEnvio = 'monto'; p.cobroMonto = c.monto;
    partes.unshift(AVISO_COBRA_TODO + ' $' + c.monto + ' (pedido $' + pedido + ' + envío $' + envio + ' + cobro $' + extra + ')');
  } else if (p.cobroEnvio === 'monto') { p.cobroEnvio = p.pago?.conEnvio ? 'pago' : 'cobrar'; p.cobroMonto = 0; }
  const av = partes.join(' · ').slice(0, 200); if (av) p.avisoDespacho = av; else delete p.avisoDespacho;
}
/** Envío ya pagado en el viaje: con el pago (conEnvio), aparte (pagoEnvio) o antes del acuerdo (cadeteCobraTodo.envioPagado). */
export function envioPagadoCT(fl: any[], envio: number) {
  return Math.min(envio, Math.max(0, ...fl.map((d: any) => Math.max(d?.pago?.conEnvio ? envio : 0, Math.round(+d?.pagoEnvio?.envio || 0), Math.round(+d?.cadeteCobraTodo?.envioPagado || 0)))));
}
/** Recalcula y guarda el cobra todo de toda la clienta. Devuelve { monto, pedido, envio, extra } de TODO el viaje (monto 0 = el cadete cobra solo el envío; null = no hay acuerdo). */
export async function recalcCobraTodo(cid: string): Promise<{ monto: number; pedido: number; envio: number; extra: number } | null> {
  if (!cid) return null;
  const { data } = await sb.from('pedidos').select('*').eq('borrado', false).eq('clienta_id', cid).not('datos->cadeteCobraTodo', 'is', null).limit(30);
  const fl = (data || []).filter((r: any) => !FUERA_VIAJE_CT.includes(String(r.datos?.estado || r.estado)));
  if (!fl.length) return null;
  await cargarModelos(fl);
  const lids = [...new Set(fl.map((r: any) => r.live_id).filter(Boolean))];
  const lives = new Map<string, any>(); if (lids.length) { const { data: ls } = await sb.from('lives').select('id,nombre,fecha,datos').in('id', lids); (ls || []).forEach((l: any) => lives.set(l.id, l)); }
  const pedido = fl.filter((r: any) => !pagado(r.datos) && !r.datos.cambio).reduce((t: number, r: any) => t + Math.max(0, calcTotal(r.datos, lives.get(r.live_id)) - parcialDe(r.datos)), 0);
  const ref = fl.map((r: any) => r.datos.cadeteCobraTodo).find((c: any) => +c?.envio > 0) || fl[0].datos.cadeteCobraTodo;
  const cfg = await leerConfig();
  const envio0 = +ref?.envio > 0 ? +ref.envio : +cfg.tarifaEnvio || 250, extra = ref?.extra != null ? Math.max(0, +ref.extra || 0) : extraCobroCadete(cfg);
  const envio = Math.max(0, envio0 - envioPagadoCT(fl.map((r: any) => r.datos), envio0)); // lo que falta del envío (ya pagado con otro pedido, aparte o antes)
  for (const r0 of fl) await conReintento(async () => {
    const { data: r } = await sb.from('pedidos').select('*').eq('id', r0.id).single();
    if (!r?.datos?.cadeteCobraTodo) return;
    const q = JSON.parse(JSON.stringify(r.datos)), antes = JSON.stringify(q);
    aplicarCobraTodo(q, pedido, envio, extra);
    if (JSON.stringify(q) !== antes) await guardarPedido(r, q, { sinCT: true });
  });
  return { monto: pedido > 0 ? pedido + envio + extra : 0, pedido, envio, extra };
}
export const parcialDe = (p: any) => (Array.isArray(p?.pagosParciales) ? p.pagosParciales : []).reduce((s: number, x: any) => s + (+x?.monto || 0), 0);
/** Con varios comprobantes en el mismo turno, cada marcar_pagado usa el que corresponde a su monto (lectura al llegar) y no repite. */
function elegirComprobante(ctx: Ctx, monto: number) {
  const us = ctx.usados || [];
  if (ctx.media && us.includes(ctx.media.path)) ctx.media = null;
  const libres = (ctx.medias || []).filter((m) => !us.includes(m.path));
  if (!libres.length) return;
  const m = libres.find((x) => Math.abs((+x.lectura?.monto || 0) - monto) <= 2) || libres.find((x) => !(+x.lectura?.monto)) || libres[0];
  ctx.media = { path: m.path, sha256: m.sha256, mime: m.mime };
}
function lecturaDe(a: any, monto: number) {
  const f = String(a.fecha_comprobante || '').slice(0, 10), hora = (String(a.hora_comprobante || '').match(/^(\d{1,2}):(\d{2})/) || []).slice(1, 3).map((x, i) => i ? x : x.padStart(2, '0')).join(':'), oper = String(a.numero_operacion || '').replace(/\D/g, '');
  return { monto, ...(/^\d{4}-\d{2}-\d{2}$/.test(f) ? { fecha: f } : {}), ...(hora ? { hora } : {}), ...(oper.length >= 4 ? { operacion: oper.slice(0, 30) } : {}), ...(a.destino ? { destino: String(a.destino).slice(0, 80) } : {}), ...(a.titular_destino ? { titular_destino: String(a.titular_destino).slice(0, 80) } : {}), ...(a.banco ? { banco: String(a.banco).slice(0, 40) } : {}), ...(a.ordenante ? { ordenante: String(a.ordenante).slice(0, 80) } : {}), cuenta_dicha: String(a.cuenta || '').slice(0, 40) };
}
const TOTAL_RE = 'texto.ilike.%detalle de tu pedido%,texto.ilike.%Formas de pago%,texto.ilike.%total de tus pedidos%';
/** Cuándo se le mandó el último total (mensaje o plantilla del total), en los últimos 4 días. */
export async function totalEnviadoEn(telKey: string): Promise<string | null> {
  const { data } = await sb.from('mabel_mensajes').select('creado').eq('tel_key', telKey).in('direccion', ['out', 'echo']).gte('creado', new Date(Date.now() - 4 * 864e5).toISOString()).or(TOTAL_RE).order('creado', { ascending: false }).limit(1);
  return data?.[0]?.creado ? new Date(data[0].creado).toISOString() : null;
}
/** ¿Puede quedar como pago en espera? Durante el vivo, o con un vivo de hoy (o de anoche) cuyo total todavía no le llegó. */
async function esperaPosible(ctx: Ctx): Promise<boolean> {
  if (ctx.vivo || ctx.vivoFecha) return true;
  const ayer = new Date(Date.now() - 30 * 3600e3).toISOString().slice(0, 10);
  const { data: lv } = await sb.from('lives').select('id,fecha,datos').eq('borrado', false).gte('fecha', ayer).limit(5);
  const vivos = (lv || []).filter((l: any) => l.datos?.tipo !== 'ventas');
  if (!vivos.length) return false;
  const desde = vivos.map((l: any) => String(l.fecha || '').slice(0, 10)).sort()[0];
  const tot = await totalEnviadoEn(ctx.telKey);
  return !tot || tot < new Date(desde + 'T00:00:00-03:00').toISOString();
}
/** 10/12: lo que quedó en espera sobrevive a los cambios de estado de la conversación (pase, eco del equipo). */
export const conservarEspera = (d: any) => ({ ...(d?.pagoEspera ? { pagoEspera: d.pagoEspera } : {}), ...(d?.entregaEspera ? { entregaEspera: d.entregaEspera } : {}) });
async function convDatos(telKey: string) { const { data } = await sb.from('conversaciones').select('datos').eq('id', telKey).maybeSingle(); return data ? (data.datos || {}) : null; }
async function guardarConvDatos(telKey: string, f: (d: any) => any) {
  const d = await convDatos(telKey);
  if (d === null) { await sb.from('conversaciones').insert({ id: telKey, datos: f({}) }); return; }
  await sb.from('conversaciones').update({ datos: f(d) }).eq('id', telKey);
}
async function enEsperaPaths(telKey: string): Promise<string[]> { const d = await convDatos(telKey); return (d?.pagoEspera || []).map((x: any) => x?.media?.path).filter(Boolean); }
async function guardarPagoEspera(ctx: Ctx, o: { cuenta: string; monto: number; lectura: any; nota?: string }) {
  const d = (await convDatos(ctx.telKey)) || {}, lista: any[] = Array.isArray(d.pagoEspera) ? d.pagoEspera : [];
  const L = o.lectura || {};
  const igual = (x: any) => (ctx.media && x.media?.path === ctx.media.path) || (ctx.media?.sha256 && x.media?.sha256 === ctx.media.sha256)
    || (x.monto === o.monto && x.lectura?.fecha && x.lectura.fecha === L.fecha && ((L.hora && x.lectura.hora === L.hora) || (L.operacion && x.lectura.operacion === L.operacion)));
  if (lista.some(igual)) return { ok: true, ya_en_espera: true, que_hacer: 'Ese comprobante ya lo tenemos anotado: decile que ya lo tenemos. No lo pidas de nuevo ni la pases a Yanaina.' };
  if (ctx.media?.sha256) { const { data: dup } = await sb.from('pagos').select('id').eq('borrado', false).filter('datos->>sha256', 'eq', ctx.media.sha256).limit(1); if (dup?.length) return derivar(ctx, 'Ese comprobante ya figura en otro pago', 'pago'); }
  const item = { id: uid('e'), ts: new Date().toISOString(), cuenta: o.cuenta, monto: o.monto, lectura: L, ...(o.nota ? { nota: String(o.nota).slice(0, 200) } : {}), ...(ctx.media ? { media: ctx.media } : {}) };
  await guardarConvDatos(ctx.telKey, (x) => ({ ...x, pagoEspera: [...(Array.isArray(x.pagoEspera) ? x.pagoEspera : []), item] }));
  if (ctx.media) (ctx.usados = ctx.usados || []).push(ctx.media.path);
  const suma = [...lista, item].reduce((s, x) => s + (+x.monto || 0), 0);
  return { ok: true, pago_en_espera: true, monto: o.monto, total_en_espera: suma,
    que_hacer: `Todavía no tiene el total del pedido, así que el pago quedó anotado y se le descuenta solo cuando salga el total. Decile "Recibido $${o.monto.toLocaleString('es-UY')} ✅ ${ctx.vivo ? 'Cuando termine el vivo' : 'Cuando te llegue el total'} te lo pasamos con esto ya descontado". No le pidas el comprobante de nuevo, no hagas cuentas ni la pases a Yanaina.` };
}
// 10/12 (alertas): comprobante que no se pudo asignar a ningún pedido → queda "a cuenta" en la ficha (datos.pagosSinAplicar)
// para que el equipo lo reparta desde la app (Pagos). No es un pago de ningún pedido hasta que lo repartan; Mabel no dice que quedó saldado.
let HOOK_SA: null | ((telKey: string, c: any, g: { id: string; monto: number; cuenta: string; fecha: string }, deben: { num: number; falta: number }[]) => Promise<void>) = null;
export const ponerHookSinAplicar = (f: typeof HOOK_SA) => { HOOK_SA = f; };
async function guardarSinAplicar(ctx: Ctx, o: { cuenta: string; monto: number; lectura: any; nota?: string; motivo: string; deben: { num: number; falta: number }[] }) {
  if (!ctx.clienta?.id) return;
  try {
    if (ctx.media?.sha256) { const { data: dup } = await sb.from('pagos').select('id').eq('borrado', false).filter('datos->>sha256', 'eq', ctx.media.sha256).limit(1); if (dup?.length) return; }
    const L = o.lectura || {}, ts = new Date().toISOString();
    let item: any = null;
    await conReintento(async () => {
      const { data: row } = await sb.from('clientas').select('*').eq('id', ctx.clienta.id).single();
      const d = JSON.parse(JSON.stringify(row!.datos || {})), l: any[] = Array.isArray(d.pagosSinAplicar) ? d.pagosSinAplicar : [];
      const igual = (x: any) => (ctx.media && x.media?.path === ctx.media.path) || (ctx.media?.sha256 && x.media?.sha256 === ctx.media.sha256)
        || (x.monto === o.monto && x.lectura?.fecha && x.lectura.fecha === L.fecha && ((L.hora && x.lectura.hora === L.hora) || (L.operacion && x.lectura.operacion === L.operacion)));
      if (l.some(igual)) { item = null; return; }
      item = { id: uid('sa'), ts, fecha: ts, cuenta: o.cuenta, monto: o.monto, lectura: L, motivo: String(o.motivo).slice(0, 200), telKey: ctx.telKey, ...(o.nota ? { nota: String(o.nota).slice(0, 200) } : {}), ...(ctx.media ? { media: ctx.media } : {}) };
      d.pagosSinAplicar = [...l, item].slice(-30);
      await guardarClienta(row, d);
    });
    if (!item) return;
    if (ctx.media) (ctx.usados = ctx.usados || []).push(ctx.media.path);
    if (HOOK_SA) await HOOK_SA(ctx.telKey, ctx.clienta, { id: item.id, monto: item.monto, cuenta: item.cuenta, fecha: item.fecha }, o.deben).catch((e) => console.error('alerta sin aplicar:', (e as Error).message));
  } catch (e) { console.error('pagosSinAplicar:', (e as Error).message); }
}
// ─── Agencia: departamento deducido, casa o agencia, DAC a domicilio (10/12, tanda 3) ───
// Devuelve los datos completos o el error con lo que hay que preguntar (no se guarda nada a medias).
export function resolverAgencia(a: any, ficha: any): { error: string; [k: string]: any } | { ciudad: string; depto: string; modo: '' | 'domicilio'; deducido: boolean; direccion: string; referencia: string } {
  const s = (v: any) => String(v ?? '').trim(), n = (v: any) => String(v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
  // Barrios de la lista de Grisal: Montevideo, salvo los de la zona Canelones
  const barrioDe = (t: string) => barrioCanon(t) ? (zonaDe(barrioCanon(t)) === 'canelones' ? 'Canelones' : 'Montevideo') : null;
  const ag = s(a.agencia), suc = sucursalDe(ag), locSuc = localidadDeSucursal(suc, barrioDe);
  let ciudad = s(a.ciudad), depDicho = s(a.departamento);
  // "Las Piedras, Canelones": la ciudad con el departamento pegado
  { const m = ciudad.match(/^(.+?)\s*[,(-]\s*([^,()]+?)\)?$/); if (m && !depDicho && DEPARTAMENTOS.includes(deptoCanon(m[2]))) { ciudad = m[1].trim(); depDicho = m[2].trim(); } }
  if (!ciudad && locSuc) ciudad = locSuc;
  if (!ag || !ciudad) return { error: 'Faltan la agencia y la ciudad.' };
  const mismaCiudad = n(ficha?.ciudad) === n(ciudad);
  let depto = depDicho ? deptoCanon(depDicho) : mismaCiudad && s(ficha?.depto) ? s(ficha.depto) : '';
  let deducido = false;
  const loc = buscarLocalidad(ciudad, barrioDe), conf = a.confirma_departamento === true;
  if (!depto) {
    if (loc.tipo === 'unica') { depto = loc.depto; deducido = true; }
    else if (loc.tipo === 'parecida') {
      if (conf) { depto = loc.depto; ciudad = loc.nombre; deducido = true; }
      else return { error: `No se guardó nada todavía. Confirmá la localidad con una pregunta corta: "¿${loc.nombre}, ${loc.depto}?". Si dice que sí, volvé a llamar guardar_entrega con ciudad "${loc.nombre}" y departamento "${loc.depto}". Si dice otra cosa, usá lo que diga.`, confirmar_localidad: true };
    } else if (loc.tipo === 'varios') {
      const ds = loc.deptos, txt = ds.length === 2 ? `de ${ds[0]} o de ${ds[1]}` : 'de ' + ds.slice(0, -1).join(', de ') + ' o de ' + ds[ds.length - 1];
      return { error: `No se guardó nada todavía. "${loc.nombre}" existe en más de un departamento: no adivines. Preguntale "¿${loc.nombre}, ${txt}?" y volvé a llamar guardar_entrega con el departamento que diga.`, confirmar_departamento: true, opciones: ds };
    } else return { error: 'Falta el departamento. No es una falla: no se cargó nada. Preguntale a la clienta "¿De qué departamento, bella?" y volvé a llamar guardar_entrega con departamento.', falta_departamento: true };
  } else if (n(depto) === 'montevideo' && (loc.tipo === 'unica' || loc.tipo === 'parecida') && loc.depto !== 'Montevideo' && !conf) {
    return { error: `No se guardó nada todavía. ${loc.nombre} es de ${loc.depto}, no de Montevideo. Confirmá con una pregunta corta: "¿${loc.nombre}, ${loc.depto}?" y volvé a llamar con el departamento que diga (si insiste en Montevideo, con confirma_departamento=true).`, confirmar_localidad: true };
  }
  // Ya estaba cargada a domicilio en esta ciudad y se vuelve a llamar (por el nombre): sigue a domicilio, con su dirección y referencia
  const sigueCasa = !a.modo && !agenciaPideCasa(ag) && ficha?.agenciaModo === 'domicilio' && mismaCiudad;
  const dir = s(a.direccion) || (sigueCasa ? s(ficha?.direccion) : ''), referencia = s(a.referencia) || (sigueCasa ? s(ficha?.refEnvio) : '');
  const dirCasa = /\p{L}[\p{L}.']*(\s+\p{L}[\p{L}.']*)*\s+(n[°º.]?\s*)?\d{1,5}\b/u.test(dir) || /\b(esq|esquina|manzana|solar|mz|sol)\b/i.test(dir);
  const pideCasa = a.modo === 'domicilio' || (a.modo !== 'agencia' && (agenciaPideCasa(ag) || sigueCasa));
  // La sucursal nombrada ("DAC Portones Av Italia", "DAC Las Piedras"): es agencia, sin preguntar. Solo cuenta si nombra una localidad o una calle.
  const sucNombrada = !!locSuc || /\b(av|avda|avenida|calle|ruta|bulevar|bv|esq|esquina)\b|\d/i.test(suc);
  const mvd = n(depto) === 'montevideo';
  if (mvd) {
    if (pideCasa) return { error: 'No se guardó nada. En Montevideo, a domicilio va con la cadetería (no por DAC). Ofrecele: "En Montevideo a domicilio te lo lleva el cadete, ¿te lo mandamos así?" Si dice que sí, guardá la entrega con tipo cadeteria (dirección y barrio). Si prefiere retirarlo en una agencia DAC, volvé a llamar con modo agencia y la agencia.', montevideo_domicilio: true };
    if (dirCasa && !sucNombrada && a.modo !== 'agencia' && a.confirma_agencia !== true) return { error: 'Los datos no cierran con agencia (Montevideo + dirección de casa). No se guardó nada. Preguntale una vez: ¿te lo mandamos con cadete a esa dirección o por agencia? Si elige cadete, guardá la entrega con tipo cadeteria (dirección y barrio). Si confirma agencia, volvé a llamar con confirma_agencia=true.', no_cierra: true };
    return { ciudad, depto, modo: '', deducido, direccion: dir, referencia };
  }
  if (pideCasa) {
    // 30/12 (Auditoría, Yoan 16/12): a domicilio por DAC o por Correo Uruguayo (Correo con el envío prepago de $210)
    if (!/\b(dac|correo)\b/i.test(ag)) return { error: 'No se guardó nada. A domicilio solo se manda por DAC o por Correo Uruguayo. Preguntale si lo mandamos por DAC o Correo a su casa o si lo retira en la agencia que nombró.', solo_dac_domicilio: true };
    if (!dir) return { error: 'No se guardó nada. Para DAC a domicilio falta la dirección de la casa: pedile calle y número (o esquina, o manzana y solar) y, si quiere, una referencia para llegar. Después volvé a llamar con modo domicilio.', falta_direccion: true };
    return { ciudad, depto, modo: 'domicilio', deducido, direccion: dir, referencia };
  }
  if (!a.modo && dir && dirCasa && !sucNombrada && /\bdac\b/i.test(ag) && a.confirma_agencia !== true) return { error: 'No se guardó nada todavía. Dio una dirección y dijo solo DAC: preguntale una vez "¿Te lo mandamos a tu casa o lo retirás en la agencia DAC?". Si dice a su casa, volvé a llamar con modo domicilio; si la retira, con modo agencia.', preguntar_casa_o_agencia: true };
  return { ciudad, depto, modo: '', deducido, direccion: dir, referencia };
}
async function guardarEntregaEspera(ctx: Ctx, a: any) {
  // Lo mínimo para que después se pueda cargar sola (si falta algo, se pregunta ahora y no se anota a medias)
  const s = (v: any) => String(v ?? '').trim();
  if (a.tipo === 'agencia') {
    const r = resolverAgencia(a, ctx.clienta?.datos || {});
    if ('error' in r) return r;
    a = { ...a, ciudad: r.ciudad, departamento: r.depto, modo: r.modo || 'agencia', direccion: r.direccion, referencia: r.referencia, confirma_agencia: true, confirma_departamento: true };
  }
  if (a.tipo === 'cadeteria' && !s(a.direccion)) return { error: 'Falta la dirección. No se anotó nada.' };
  const e = { ...a, ts: new Date().toISOString() };
  await guardarConvDatos(ctx.telKey, (x) => ({ ...x, entregaEspera: e }));
  return { ok: true, entrega_en_espera: true, que_hacer: 'Todavía no tiene el pedido cargado: los datos de entrega quedaron anotados y se cargan solos cuando salga el total. Confirmale corto que quedó anotado (no repitas todos los datos). No la pases a Yanaina.' };
}
async function sumarSaldo(ctx: Ctx, x: number) {
  if (!ctx.clienta || !(x > 0)) return;
  await conReintento(async () => { const { data } = await sb.from('clientas').select('*').eq('id', ctx.clienta.id).single(); await guardarClienta(data, { ...data.datos, saldoFavor: num(data.datos.saldoFavor) + x }); });
}
// 19/12 (Yoan): el saldo a favor lo crea SOLO el equipo desde la pestaña Cambios. Lo que sobra de un pago queda "para aprobar" (datos.saldoPend) y avisa al equipo.
const pendTotal = (c: any) => (Array.isArray(c?.datos?.saldoPend) ? c.datos.saldoPend : []).reduce((t: number, x: any) => t + Math.max(0, num(x?.monto)), 0);
async function anotarSaldoPend(ctx: Ctx, x: number, motivo: string, pagoId = '') {
  if (!ctx.clienta || !(x > 0)) return;
  let it: any = null;
  await conReintento(async () => {
    const { data } = await sb.from('clientas').select('*').eq('id', ctx.clienta.id).single();
    const l: any[] = Array.isArray(data.datos.saldoPend) ? [...data.datos.saldoPend] : [];
    it = { id: 'sp' + Date.now().toString(36), monto: Math.round(x), motivo: String(motivo).slice(0, 200), ...(pagoId ? { pagoId } : {}), creado: new Date().toISOString(), origen: 'mabel' };
    l.push(it); await guardarClienta(data, { ...data.datos, saldoPend: l.slice(-30) });
    if (ctx.clienta) ctx.clienta.datos = { ...data.datos, saldoPend: l.slice(-30) };
  });
  const nom = String(ctx.clienta?.datos?.nombre || '0' + ctx.telKey);
  await alertarHook('saldopend|' + ctx.clienta.id + '|' + it.id, `💰 Saldo a favor para aprobar: ${nom}, $${Math.round(x).toLocaleString('es-UY')}. ${motivo}. Aprobalo o descartalo en la pestaña Cambios.`, { tk: ctx.telKey, tipo: 'saldo', inmediata: true });
}
// Baja lo pendiente de aprobar de ese pago (ej. lo que sobró era el envío); devuelve cuánto bajó.
async function bajarSaldoPend(ctx: Ctx, pagoId: string, x: number): Promise<number> {
  if (!ctx.clienta || !(x > 0) || !pagoId) return 0;
  let bajo = 0;
  await conReintento(async () => {
    bajo = 0;
    const { data } = await sb.from('clientas').select('*').eq('id', ctx.clienta.id).single();
    const l: any[] = (Array.isArray(data.datos.saldoPend) ? data.datos.saldoPend : []).map((y: any) => ({ ...y }));
    for (const y of l) { if (bajo >= x || y.pagoId !== pagoId) continue; const b = Math.min(num(y.monto), x - bajo); y.monto = num(y.monto) - b; bajo += b; }
    if (bajo > 0) await guardarClienta(data, { ...data.datos, saldoPend: l.filter((y) => num(y.monto) > 0) });
  });
  return bajo;
}
async function restarSaldo(ctx: Ctx, x: number) {
  if (!ctx.clienta || !(x > 0)) return;
  await conReintento(async () => { const { data } = await sb.from('clientas').select('*').eq('id', ctx.clienta.id).single(); await guardarClienta(data, { ...data.datos, saldoFavor: Math.max(0, num(data.datos.saldoFavor) - x) }); });
}
/** Pago que no llega al total: queda como pago parcial (fila de pagos con parcial: true y p.pagosParciales). El pedido sigue sin pagar. */
/** 10/12 (MAI-05): ¿al pedido todavía no le salió el total? Pendiente de un vivo de hoy o de ayer (no Ventas · mes, no web),
 *  sin total por la API (p.totalAPI) y sin mensaje del total a este número desde el día del vivo. */
export async function antesDelTotal(ctx: Ctx, objetivo: any[], lives: Map<string, any>): Promise<boolean> {
  const ayer = new Date(Date.now() - 30 * 3600e3).toISOString().slice(0, 10);
  const rs = objetivo.filter((r) => {
    const p = r.datos || {}, l = lives.get(r.live_id);
    return r.estado === 'pendiente' && !p.web && !p.cambio && !p.totalAPI && l && l.datos?.tipo !== 'ventas' && String(l.fecha || '').slice(0, 10) >= ayer;
  });
  if (!rs.length || rs.length < objetivo.length) return false; // con pedidos que ya tienen el total, sigue el camino de siempre
  const tot = await totalEnviadoEn(ctx.telKey);
  const desde = rs.map((r) => String(lives.get(r.live_id).fecha).slice(0, 10)).sort()[0];
  return !tot || tot < new Date(desde + 'T00:00:00-03:00').toISOString();
}
async function registrarParcial(ctx: Ctx, objetivo: any[], o: { cuenta: string; monto: number; esperado: number; ya: number; nota?: string; lectura: any; lives: Map<string, any>; aCuenta?: boolean }) {
  const r0 = [...objetivo].sort(porCreado).pop();
  const ahora = new Date().toISOString();
  const g: any = { id: uid('g'), cuenta: o.cuenta, medio: medioDe(o.cuenta), monto: o.monto, fecha: ahora, origen: 'mabel', parcial: true, lectura: o.lectura, esperado: o.esperado };
  if (o.aCuenta) g.aCuenta = true; // 10/12 (MAI-05): antes del total
  if (o.nota) g.nota = String(o.nota).slice(0, 200);
  if (ctx.media) { g.comprobante = ctx.media.path; g.sha256 = ctx.media.sha256; }
  // 30/12 (prueba de la reescritura): primero la fila de pagos y después el pedido; si el pedido no se guarda, la fila se borra.
  // Así nunca queda un parcial sin su fila (que al reenviar el comprobante dejaba el pedido pago con la mitad).
  if (pagado(r0.datos || {})) throw new Error('El pedido #' + r0.datos?.num + ' ya figura pagado');
  g.pedidoId = r0.id; g.clienteId = r0.datos?.clienteId; g.antes = r0.datos?.estado || r0.estado;
  const atom = await hayPagoAtomico();
  if (!atom) { const { error } = await sb.from('pagos').insert([{ id: g.id, pedido_id: g.pedidoId, cuenta: g.cuenta, monto: g.monto, fecha: g.fecha, comprobante: g.comprobante || null, datos: g, borrado: false }]);
    if (error) throw new Error('No se pudo guardar el pago parcial: ' + error.message); }
  let num0: any;
  try { num0 = await conReintento(async () => {
    const { data: r } = await sb.from('pedidos').select('*').eq('id', r0.id).single();
    const p = JSON.parse(JSON.stringify(r.datos));
    if (pagado(p)) throw new Error('El pedido #' + p.num + ' ya figura pagado');
    g.antes = p.estado;
    p.pagosParciales = [...(Array.isArray(p.pagosParciales) ? p.pagosParciales : []), { id: g.id, monto: o.monto, cuenta: o.cuenta, fecha: ahora, ...(o.aCuenta ? { aCuenta: true } : {}) }];
    delete p.parcialDerivado;
    if (atom) await pagoAtomico([filaPago(g)], [{ r, p }]); else await guardarPedido(r, p);
    return { num: p.num, ct: !!p.cadeteCobraTodo, cid: r.clienta_id };
  }); } catch (e) { await sb.from('pagos').update({ borrado: true }).eq('id', g.id); throw e; }
  if (ctx.media) (ctx.usados = ctx.usados || []).push(ctx.media.path);
  const ctNuevo = num0.ct ? (await recalcCobraTodo(num0.cid))?.monto ?? null : null; // 30/12
  const pagadoYa = o.ya + o.monto, faltan = Math.max(0, o.esperado - pagadoYa);
  const tot = await totalEnviadoEn(ctx.telKey);
  const sinTotal = !!o.aCuenta || (!!ctx.vivo && !tot);
  const f$ = (n: number) => '$' + n.toLocaleString('es-UY');
  if (ctNuevo) return { ok: true, pago_parcial_registrado: true, pedido: num0.num, recibido: o.monto, cadete_cobra: ctNuevo,
    que_hacer: `Quedó registrado como pago a cuenta y sigue acordado que le paga el resto al cadete. Decile "Recibido ${'$' + o.monto.toLocaleString('es-UY')} ✅ El cadete te cobra ${'$' + ctNuevo.toLocaleString('es-UY')} al recibir (lo que falta, el envío y el cobro)". No le pidas otro comprobante y no la pases a Yanaina.` };
  return { ok: true, pago_parcial_registrado: true, pedido: num0.num, recibido: o.monto, pagado_hasta_ahora: pagadoYa, total: o.esperado, faltan,
    ...(o.aCuenta ? { a_cuenta: true } : {}),
    que_hacer: sinTotal ? `Quedó anotado como pago a cuenta (todavía no salió el total: se pueden sumar prendas). Decile "Recibido ${f$(o.monto)} ✅ Cuando termine el vivo te pasamos el total con esto ya descontado". No le digas que quedó pago ni que falta plata, y no la pases a Yanaina.`
      : `Quedó registrado como pago parcial (el pedido todavía no está pago). Decile "Recibido ${f$(o.monto)} ✅ Te faltan ${f$(faltan)}" y esperá el resto. Si manda otro comprobante, registralo igual con marcar_pagado (se suma). No la pases a Yanaina por esto. Solo si dice que ya pagó todo y no te figura otro comprobante, pasala a Yanaina (pago).` };
}
/** Repaso: aplica los pagos y la entrega que quedaron en espera cuando ya tiene el pedido con el total. Devuelve el mensaje para la clienta (o null). */
export async function aplicarEspera(telKey: string): Promise<{ hecho: string; mensaje: string | null } | null> {
  const d = await convDatos(telKey);
  const items: any[] = Array.isArray(d?.pagoEspera) ? d!.pagoEspera : [], ent = d?.entregaEspera || null;
  if (!items.length && !ent) return null;
  const ctx: Ctx = { telKey, wa: '598' + telKey, clienta: null, clientas: [], media: null, llamadas: [], inicio: new Date().toISOString(), repaso: true };
  await cargarClienta(ctx);
  const primero = [...items.map((x) => x.ts), ent?.ts].filter(Boolean).sort()[0] || new Date().toISOString();
  const tot = await totalEnviadoEn(telKey);
  const { filas } = ctx.clienta ? await abiertos(ctx) : { filas: [] as any[] };
  const listo = !!tot && tot > primero.slice(0, 10) && filas.some((r) => !pagado(r.datos) && r.datos.estado === 'pendiente');
  if (!listo) {
    if (Date.now() - new Date(primero).getTime() < 24 * 3600e3) return { hecho: 'en espera (todavía sin total)', mensaje: null };
    await registrarDerivado(telKey, ctx.clienta, `Pago en espera sin pedido después de 24 h: ${items.map((x) => '$' + x.monto + ' por ' + x.cuenta).join(', ') || 'datos de entrega'}. Revisar`, 'pago', true, 'repaso');
    await guardarConvDatos(telKey, (x) => { const n = { ...x, esperaVencida: { items, ent, ts: new Date().toISOString() } }; delete n.pagoEspera; delete n.entregaEspera; return n; });
    return { hecho: 'en espera más de 24 h: a Yanaina', mensaje: null };
  }
  // Se saca primero de la espera (si algo falla a mitad, no se registra dos veces) y queda el registro de lo aplicado.
  await guardarConvDatos(telKey, (x) => { const n = { ...x, esperaAplicada: { items, ent, ts: new Date().toISOString() } }; delete n.pagoEspera; delete n.entregaEspera; return n; });
  const res: any[] = []; let entTxt = '';
  if (ent) { const { ts: _t, ...a } = ent; const r: any = await guardarEntrega(ctx, { ...a, desde_espera: true }).catch((e) => ({ error: String((e as Error).message || e) })); res.push(r); if (r?.ok === false || r?.error) await registrarDerivado(telKey, ctx.clienta, 'Datos de entrega que dejó durante el vivo no se pudieron cargar: ' + String(r.error || r.motivo || '').slice(0, 120), 'entrega', true, 'repaso'); else entTxt = ent.tipo === 'agencia' ? ` El envío queda por ${String(ent.agencia || 'agencia')}${ent.ciudad ? ' ' + ent.ciudad : ''}${ent.nombre_envio || ent.nombre ? ' a nombre de ' + (ent.nombre_envio || ent.nombre) : ''}.` : ent.tipo === 'cadeteria' ? ' El envío queda por cadetería.' : ''; }
  let pagado$ = 0, ult: any = null, mal = false;
  for (const it of items) {
    ctx.media = it.media || null; ctx.usados = [];
    const L = it.lectura || {};
    const r: any = await marcarPagado(ctx, { cuenta: it.cuenta, monto: it.monto, destino_coincide: true, ...(L.fecha ? { fecha_comprobante: L.fecha } : {}), ...(L.hora ? { hora_comprobante: L.hora } : {}), ...(L.operacion ? { numero_operacion: L.operacion } : {}), ...(L.destino ? { destino: L.destino } : {}), ...(L.titular_destino ? { titular_destino: L.titular_destino } : {}), ...(L.banco ? { banco: L.banco } : {}), ...(L.ordenante ? { ordenante: L.ordenante } : {}), ...(it.nota ? { nota: it.nota } : {}) }).catch((e) => ({ ok: false, error: String((e as Error).message || e) }));
    res.push(r);
    if (r?.ok) { pagado$ += it.monto; ult = r; } else mal = true;
  }
  const hecho = 'espera aplicada: ' + res.map((r) => r?.pago_parcial_registrado ? 'parcial' : r?.ok ? 'pago' : 'a Yanaina').join(', ');
  if (mal || !pagado$) return { hecho, mensaje: null }; // lo que no cerró ya quedó para Yanaina (en silencio)
  const f$ = (n: number) => '$' + n.toLocaleString('es-UY');
  const nPed = ult?.pedido || (ult?.pedidos_marcados || [])[0];
  const msg = `Ya tenemos tu pago de ${f$(pagado$)} ✅ ` + (ult?.pago_parcial_registrado ? `Te faltan ${f$(ult.faltan)} para completar el pedido${nPed ? ' #' + nPed : ''}.` : `Tu pedido${nPed ? ' #' + nPed : ''} quedó pago 🫶`)
    + (ult?.a_favor ? ` Te sobraron ${f$(ult.a_favor)}, el equipo lo revisa y te confirma.` : '') + entTxt;
  return { hecho, mensaje: msg };
}
/** Repaso: pagos en partes que no se completaron 2 horas después de mandado el total (durante el vivo no cuenta) → a Yanaina, una vez. */
/** Lo pagado en partes (o a cuenta) ya cubre el total: las filas dejan de ser parciales y el pedido queda pago (igual que completarACuenta de la app). */
async function completarParciales(r0: any) {
  await conReintento(async () => {
    const { data: r } = await sb.from('pedidos').select('*').eq('id', r0.id).single();
    const p = JSON.parse(JSON.stringify(r.datos));
    if (pagado(p) || !Array.isArray(p.pagosParciales) || !p.pagosParciales.length) return;
    const ids = p.pagosParciales.map((x: any) => x.id);
    const { data: gs } = await sb.from('pagos').select('*').in('id', ids).eq('borrado', false);
    if (!gs?.length) return;
    for (const g of gs) { const { error } = await sb.from('pagos').update({ datos: { ...g.datos, parcial: false } }).eq('id', g.id); if (error) throw new Error(error.message); }
    const u = [...gs].sort((a: any, b: any) => String(a.fecha).localeCompare(String(b.fecha))).pop();
    p.pago = { id: u.id, cuenta: [...new Set(gs.map((g: any) => g.cuenta))].join(' + '), fecha: u.fecha };
    delete p.pagosParciales;
    if (p.estado === 'pendiente') { p.estado = 'listo'; p.fechas = { ...(p.fechas || {}), listo: hoyUY() }; }
    await guardarPedido(r, p);
  });
  if (r0?.datos?.cadeteCobraTodo) await recalcCobraTodo(r0.clienta_id); // 30/12
  if (r0?.clienta_id) await import('./liberar.ts').then((m) => m.revisarMarcaSola(String(r0.clienta_id))).catch(() => false); // 30/12: marca 💳 sola
}
export async function revisarParciales(soloClienta = ''): Promise<any[]> {
  let q = sb.from('pedidos').select('*').eq('borrado', false).eq('estado', 'pendiente').not('datos->pagosParciales', 'is', null);
  if (soloClienta) q = q.eq('clienta_id', soloClienta); // modo prueba
  const { data: ps } = await q.limit(200);
  const out: any[] = [];
  for (const r of (ps || []).filter((r: any) => !pagado(r.datos) && parcialDe(r.datos) > 0 && !r.datos.parcialDerivado && !r.datos.cadeteCobraTodo)) { // 30/12: con cobra todo el resto lo cobra el cadete
    try {
      const { data: c } = await sb.from('clientas').select('*').eq('id', r.clienta_id).maybeSingle();
      const tk = String(c?.tel_key || ''); if (!tk) continue;
      const tot = await totalEnviadoEn(tk); if (!tot && !r.datos.totalAPI) continue;
      await cargarModelos([r]);
      const { data: l } = await sb.from('lives').select('id,nombre,fecha,datos').eq('id', r.live_id).maybeSingle();
      const total = calcTotal(r.datos, l), ya = parcialDe(r.datos);
      if (ya >= total - 2) {
        await completarParciales(r); out.push({ tel: tk, a_cuenta_completo: r.datos.num });
        // 30/12 (Auditoría, pagos 3): lo que pagó de más antes del total queda para que el equipo lo apruebe (Cambios, Pagos de más)
        if (ya - total > 30 && c) await anotarSaldoPend({ telKey: tk, clienta: c } as any, ya - total, `Pagó $${ya} antes del total y el pedido #${r.datos.num} era $${total}`);
        continue;
      } // 10/12 (MAI-05)
      const desdeTot = tot || r.datos.totalAPI;
      if (Date.now() - new Date(desdeTot).getTime() < 2 * 3600e3) continue;
      await registrarDerivado(tk, c, `Pagó $${ya} de $${total} del pedido #${r.datos.num} (faltan $${total - ya}) y no completó en 2 horas desde el total`, 'pago', true, 'repaso');
      await conReintento(async () => { const { data: f } = await sb.from('pedidos').select('*').eq('id', r.id).single(); await guardarPedido(f, { ...f.datos, parcialDerivado: new Date().toISOString() }); });
      out.push({ tel: tk, parcial_a_yanaina: r.datos.num });
    } catch (e) { out.push({ parcial: 'error ' + String((e as Error).message || e).slice(0, 120) }); }
  }
  return out;
}

async function comprobanteReciente(ctx: Ctx): Promise<Ctx['media']> {
  const { data } = await sb.from('mabel_mensajes').select('media,creado').eq('tel_key', ctx.telKey).eq('direccion', 'in').not('media', 'is', null).gte('creado', new Date(Date.now() - 48 * 3600e3).toISOString()).order('creado', { ascending: false }).limit(5);
  for (const m of data || []) {
    const md: any = m.media; if (!md?.path) continue;
    if ((ctx.usados || []).includes(md.path) || (await enEsperaPaths(ctx.telKey)).includes(md.path)) continue; // 10/12: ya usado en este turno o guardado como pago en espera
    if (md.sha256) { const { data: dup } = await sb.from('pagos').select('id').eq('borrado', false).filter('datos->>sha256', 'eq', md.sha256).limit(1); if (dup?.length) continue; }
    return { path: md.path, sha256: md.sha256 || '', mime: md.mime || 'image/jpeg' };
  }
  return null;
}
export async function marcarPagado(ctx: Ctx, a: { cuenta: string; monto: number; fecha_comprobante?: string; destino_coincide?: boolean; nota?: string; destino?: string; titular_destino?: string; banco?: string; ordenante?: string; hora_comprobante?: string; numero_operacion?: string }) {
  const cfg = await leerConfig(), tar = tarifaDe(cfg), mp = mpDe(cfg);
  const cuentas = cuentasDe(cfg).filter((x) => medioDe(x) !== 'efectivo');
  const ocultas = [...CUENTAS_SOLO_MARCAR, ...(Array.isArray(cfg.cuentasSoloMarcar) ? cfg.cuentasSoloMarcar : [])];
  const cuenta = cuentas.find((x) => normB(x) === normB(a.cuenta)) || ocultas.find((x) => normB(x) === normB(a.cuenta) || (/prex/i.test(String(a.cuenta)) && /yoan/i.test(String(a.cuenta)) && /prex/i.test(x)));
  const monto = Math.round(num(a.monto));
  // 10/12 (caso #15): varios comprobantes en el mismo turno. Cada llamada usa el que corresponde a su monto (leído al llegar) y no repite.
  elegirComprobante(ctx, monto);
  // 20/11 (Tanda E, SEG-01): sin comprobante no se marca. Si no vino en este turno, vale el último archivo de la clienta de las últimas 48 h que no se usó en otro pago.
  if (!ctx.media) ctx.media = await comprobanteReciente(ctx);
  if (!ctx.media) {
    // 26/11 (caso #24): si ya mandó un comprobante que está revisando Yanaina, no se le pide otro.
    const { data: dvR } = await sb.from('derivados').select('datos').eq('datos->>telKey', ctx.telKey).eq('borrado', false).order('actualizado', { ascending: false }).limit(10);
    // 23/12 (Auditoría parte 1, regla 5): un pase solo por más plazo (el pago ya quedó anotado) no es un pago en revisión
    const soloPlazo = (r: any) => /plazo/i.test([r.datos?.motivo, ...(Array.isArray(r.datos?.motivos) ? r.datos.motivos.map((m: any) => m?.motivo) : [])].filter(Boolean).join(' ')) && !/comprobante|no cierra|no coincide|revisar/i.test([r.datos?.motivo, ...(Array.isArray(r.datos?.motivos) ? r.datos.motivos.map((m: any) => m?.motivo) : [])].filter(Boolean).join(' '));
    if ((dvR || []).some((r: any) => r.datos && !r.datos.resuelto && !soloPlazo(r) && (r.datos.categoria === 'pago' || (Array.isArray(r.datos.motivos) && r.datos.motivos.some((m: any) => m?.categoria === 'pago'))))) return { ok: false, en_revision: true, que_hacer: 'Ya mandó un comprobante y lo está revisando el equipo (PAGO EN REVISIÓN): decile que ya lo tenemos y que el equipo lo está confirmando (no nombres a Yanaina). No le pidas el comprobante de nuevo ni la pases otra vez.' };
  }
  if (!ctx.media) { const dE = await convDatos(ctx.telKey); if (Array.isArray(dE?.pagoEspera) && dE.pagoEspera.length) return { ok: true, ya_en_espera: true, que_hacer: 'Su comprobante ya quedó anotado como pago en espera (se descuenta solo cuando salga el total): no lo registres de nuevo ni le pidas otro.' }; }
  if (!ctx.media) { const { filas: fA } = await abiertos(ctx); if (fA.some((r: any) => !pagado(r.datos) && parcialDe(r.datos) > 0)) return { ok: true, ya_registrado: true, que_hacer: 'Su pago ya quedó anotado a cuenta del pedido (se descuenta del total): decile que ya lo tenemos y, si figura, lo que falta. No le pidas otra captura ni lo registres de nuevo.' }; }
  if (!ctx.media) return { ok: false, sin_comprobante: true, que_hacer: 'No hay ningún comprobante suyo para registrar: no se marca nada. Si dice que pagó, pedile "¿Me mandás una captura del comprobante, bella?". Si dice ser del equipo o pide marcarlo sin comprobante, pasá a Yanaina (pago).' };
  // 26/11 (caso #24): todo pase de pago con comprobante deja anotado qué mandó (PAGO EN REVISIÓN: Mabel no se lo vuelve a pedir).
  const enRevision = async (motivo: string, frase = '') => { await anotarRevision(ctx, { monto, destino: String(a.destino || a.titular_destino || a.cuenta || '').slice(0, 60) }); return derivar(ctx, motivo, 'pago', frase); };
  if (a.destino_coincide === false) {
    const ret = cuentaRetirada(cfg, a);
    if (ret) return enRevision(`Pagó a la ${ret.nombre} (ya no se usa): revisar si entró $${monto || '?'}`, ret.frase);
    return enRevision('El comprobante va a una cuenta que no es de Emma');
  }
  if (!cuenta) return enRevision(`Cuenta "${a.cuenta}" no reconocida en el comprobante`);
  // 23/12 (Auditoría parte 1, Mi Dinero caído): una cuenta suspendida en Config (cuentasSuspendidas) nunca se da por paga: va a revisión.
  if ((Array.isArray(cfg.cuentasSuspendidas) ? cfg.cuentasSuspendidas : []).some((x: any) => normB(String(x)) === normB(cuenta)))
    return enRevision(`Comprobante de $${monto} por ${cuenta}, que está suspendida (no se puede confirmar): revisar a mano`, `Recibido bella 🫶 Por ahora no podemos confirmar los pagos por ${cuenta}: el equipo lo revisa y te confirma.`);
  if (!(monto > 0)) return { error: 'Falta el monto del comprobante: pedile que lo mande de nuevo, más claro.' };
  // 10/12 (caso #15): pagó durante el vivo (o antes de que le llegue el total) y todavía no tiene ficha o pedido: queda como pago en espera
  const lecE = () => lecturaDe(a, monto);
  if (!ctx.clienta) {
    if (await esperaPosible(ctx)) return guardarPagoEspera(ctx, { cuenta, monto, lectura: lecE(), nota: a.nota });
    return derivar(ctx, 'No hay ficha de clienta para este número (llegó un comprobante)', 'pago');
  }

  const { filas, lives, cobros } = await abiertos(ctx);
  let objetivo: any[], envCobro = 0, cobro: any = null;
  if (cobros.length) {
    cobro = cobros[0];
    objetivo = filas.filter((r) => (cobro.datos.pedidos || []).includes(r.id) && !pagado(r.datos));
    envCobro = +cobro.datos.envio || 0;
  } else {
    // 21/11 (MAI-08): los pedidos anteriores a Mabel no se suman a lo que paga ahora (igual que en buscar_pedido).
    const ant = filas.filter((r) => esAnteriorAMabel(r, lives.get(r.live_id), cfg));
    let sp = filas.filter((r) => !pagado(r.datos) && r.datos.estado === 'pendiente' && !ant.includes(r));
    // 23/12 (Auditoría parte 1, regla 7): sin pendientes, un guardado sin pagar cuyo monto cierra justo (solo o con otros guardados) queda pago
    if (!sp.length) {
      const gsp = filas.filter((r) => !pagado(r.datos) && r.datos.estado === 'guardado' && (r.datos.prendas || []).length && !ant.includes(r)).slice(0, 8);
      const cierraG = (ps: any[]) => { const b = ps.reduce((t, r) => t + calcTotal(r.datos, lives.get(r.live_id)) - parcialDe(r.datos), 0); return [b, b + tar, Math.round(b * (1 + mp / 100)), Math.round((b + tar) * (1 + mp / 100))].some((e) => monto >= e - 2 && monto <= e + 30); };
      const cg: any[][] = []; for (let m = 1; m < (1 << gsp.length); m++) { const ps = gsp.filter((_: any, i: number) => (m >> i) & 1); if (cierraG(ps)) cg.push(ps); }
      if (cg.length === 1) sp = cg[0];
    }
    if (!sp.length && ant.length) return enRevision(`Mandó un comprobante de $${monto} y solo tiene pedidos anteriores a Mabel sin marcar (${ant.map((r) => '#' + r.datos.num).join(', ')}): revisar si es de esos`);
    objetivo = sp;
    if (sp.length > 1) {
      // 4/11: varios pedidos sin pagar y sin cobro agrupado: si el monto cierra con el del último live, o con todos juntos, se marca eso
      const fq = (r: any) => String(r.datos?.web ? r.datos.web.creado : lives.get(r.live_id)?.fecha || ''); // 23/11: el pedido web, por cuándo se hizo
      const ult = [...sp].sort((x, y) => fq(y).localeCompare(fq(x)) || (y.datos.num - x.datos.num))[0];
      const cierra = (ps: any[]) => { const b = ps.reduce((s, r) => s + calcTotal(r.datos, lives.get(r.live_id)), 0); return [b, b + tar, Math.round(b * (1 + mp / 100)), Math.round((b + tar) * (1 + mp / 100))].some((e) => monto >= e - 2 && monto <= e + 30); };
      // 30/12: con cobra todo acordado puede pagar entero uno solo (el resto se lo paga al cadete): vale el monto justo de un pedido,
      // el que sea. Si cierra con más de uno (mismo valor), no se adivina: va al equipo (antes que la regla del último vivo).
      const ct = sp.some((r) => r.datos.cadeteCobraTodo), unos = ct ? sp.filter((r) => cierra([r])) : [];
      // 23/12 (caso Jazz): sin cobra todo, si no cierra con el último ni con todos pero cierra justo con UNA sola combinación (ej. un solo pedido), se marca esa
      const combos: any[][] = [];
      if (!ct && !cierra([ult]) && !cierra(sp) && sp.length <= 8) for (let m = 1; m < (1 << sp.length); m++) { const ps = sp.filter((_: any, i: number) => (m >> i) & 1); if (cierra(ps)) combos.push(ps); }
      if (ct && cierra(sp)) objetivo = sp;
      else if (ct && unos.length === 1) objetivo = unos;
      else if (!ct && cierra([ult])) objetivo = [ult];
      else if (!ct && cierra(sp)) objetivo = sp;
      else if (!ct && combos.length === 1) objetivo = combos[0];
      else {
        const mot = `Tiene ${sp.length} pedidos sin pagar (${sp.map((r) => '#' + r.datos.num).join(', ')}) y el comprobante de $${monto} ${ct && unos.length > 1 ? 'coincide con más de uno (' + unos.map((r) => '#' + r.datos.num).join(', ') + ') y no sé cuál pagó' : 'no coincide ni con el último ni con todos juntos'}`;
        await guardarSinAplicar(ctx, { cuenta, monto, lectura: lecE(), nota: a.nota, motivo: mot, deben: sp.map((r) => ({ num: +r.datos.num, falta: Math.max(0, calcTotal(r.datos, lives.get(r.live_id)) - parcialDe(r.datos)) })).sort((x, y) => x.num - y.num) });
        return enRevision(mot + ' (quedó a cuenta en su ficha: repartir desde Pagos)');
      }
    }
  }
  // 19/12 (pago de dos pedidos, uno guardado): si el monto no cierra con lo elegido pero cierra justo con otra combinación de sus pedidos sin pagar
  // (pendientes o guardados), se marca esa combinación en vez de dejar lo que sobra a favor. Si cierran varias, sigue como antes.
  if (!cobro && objetivo.length) {
    const totDe = (ps: any[]) => ps.reduce((t, r) => t + calcTotal(r.datos, lives.get(r.live_id)), 0);
    const okCon = (ps: any[]) => { const b = totDe(ps); return [b, b + tar, Math.round(b * (1 + mp / 100)), Math.round((b + tar) * (1 + mp / 100))].some((e) => monto >= e - 2 && monto <= e + 30); };
    if (!okCon(objetivo) && monto > totDe(objetivo) + 30) {
      const ant2 = filas.filter((r) => esAnteriorAMabel(r, lives.get(r.live_id), cfg));
      const sp2 = filas.filter((r) => !pagado(r.datos) && !parcialDe(r.datos) && ['pendiente', 'guardado'].includes(r.datos.estado) && (r.datos.prendas || []).length && !ant2.includes(r)).slice(0, 8);
      const hits: any[][] = [];
      for (let m = 1; m < (1 << sp2.length); m++) { const ps = sp2.filter((_, i) => (m >> i) & 1); if (okCon(ps)) hits.push(ps); }
      if (hits.length === 1) objetivo = hits[0];
    }
  }
  // 09/12 (Parte B, decisión del 12/11, caso #17): el pedido ya está pago y manda aparte el envío de cadetería ($250, o $375 con cambio).
  let envioAparte: { filas: any[]; deuda: number; salio: boolean } | null = null;
  if (!objetivo.length) {
    // 30/12 (prueba de la reescritura): reenvió el comprobante de un pedido que ya está pago. Si es el MISMO comprobante (mismo archivo,
    // o mismo n° de operación, monto y cuenta), se le dice que ya lo tenemos, sin pase ni "mandó $X aparte".
    { const lec0: any = (ctx.medias || []).find((x: any) => x.path === ctx.media?.path)?.lectura || {};
      const op0 = String(a.numero_operacion || lec0.operacion || '').replace(/\D/g, '');
      const pids = filas.map((r) => r.id);
      const { data: gp } = pids.length ? await sb.from('pagos').select('id,monto,cuenta,datos').in('pedido_id', pids).eq('borrado', false).limit(50) : { data: [] as any[] };
      const mismo = (gp || []).find((g: any) => (ctx.media?.sha256 && g.datos?.sha256 === ctx.media.sha256)
        || (op0.length >= 4 && String(g.datos?.lectura?.operacion || '') === op0 && Math.abs(num(g.monto) - monto) <= 2 && normB(g.cuenta || g.datos?.cuenta) === normB(cuenta)));
      if (mismo) { if (ctx.media) (ctx.usados = ctx.usados || []).push(ctx.media.path); return { ok: false, ya_registrado: true, que_hacer: 'Es el mismo comprobante de un pago que ya está registrado: decile "Sí bella, ese ya lo tengo, está todo pago 🫶". No lo registres de nuevo ni la pases a Yanaina.' }; } }
    const pagos = filas.filter((r) => pagado(r.datos) && !(r.datos.entrega === 'cadeteria' && r.datos.cobroEnvio === 'pago'));
    let cand = pagos.filter((r) => r.datos.entrega !== 'agencia'), salio = false;
    if (!pagos.length) {
      // ya salió hace poco con "cobrar envío": se registra igual y Yanaina le avisa al cadete
      const ids = ctx.clientas.map((c) => c.id), desde = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
      const { data: env } = ids.length ? await sb.from('pedidos').select('*').in('clienta_id', ids).eq('borrado', false).eq('estado', 'enviado') : { data: [] as any[] };
      cand = (env || []).filter((r: any) => !r.datos?.cambio && pagado(r.datos) && r.datos.entrega === 'cadeteria' && r.datos.cobroEnvio !== 'pago' && String(r.datos.fechas?.enviado || '') >= desde);
      salio = cand.length > 0;
    }
    // 09/12 (punto 11): el mismo comprobante leído dos veces (con otro n° de operación): si ya hay un envío aparte registrado por ese monto, no se registra otro ni se deriva
    const yaEnv = filas.map((r) => r.datos.pagoEnvio).find((pe: any) => pe && Math.abs(num(pe.monto) - monto) <= 2);
    if (!cand.length && yaEnv) return { ok: false, ya_registrado: true, que_hacer: 'Ese pago del envío ya quedó registrado (es el mismo comprobante): decile que ya lo tenemos y que el envío está pago. No lo registres de nuevo ni la pases a Yanaina.' };
    // 30/12 (Yoan): envío del retiro de un cambio por cadete que eligió transferir: el comprobante es ese envío, no un pago de pedido ni sobrante.
    if (!cand.length) { const rc = await registrarRetiroCambio(ctx, { cuenta, monto, mp, nota: a.nota, lectura: lecE() }); if (rc) return rc; }
    // 30/12 (prueba): pedido pago que va por Correo a domicilio y manda los $210 aparte: es el envío (decisión del 16/12), no "se paga en destino".
    { const fC = ctx.clienta?.datos || {};
      const corrA = /correo/i.test(String(fC.agencia || '')) && fC.agenciaModo === 'domicilio' ? pagos.filter((r) => r.datos.entrega === 'agencia' && !r.datos.envioCorreoPago) : [];
      if (!cand.length && corrA.length && monto >= CORREO_DOM - 2 && monto - CORREO_DOM <= 30) return registrarCorreoAparte(ctx, corrA, { cuenta, monto, nota: a.nota, lectura: lecE() }); }
    if (!cand.length && pagos.length) return enRevision(`Mandó un comprobante de $${monto} por el envío y su pedido va por agencia (se paga en destino): revisar`);
    if (!cand.length && await esperaPosible(ctx)) return guardarPagoEspera(ctx, { cuenta, monto, lectura: lecE(), nota: a.nota });
    if (!cand.length) {
      const mot = `Mandó un comprobante de $${monto} y no tiene ningún pedido sin pagar ni envío por pagar`;
      await guardarSinAplicar(ctx, { cuenta, monto, lectura: lecE(), nota: a.nota, motivo: mot, deben: [] });
      return enRevision(mot + ' (quedó a cuenta en su ficha: repartir desde Pagos)');
    }
    const conCambio = cand.some((r) => /Con cambio/.test(String(r.datos.notas || '')));
    const parcial = cand.map((r) => r.datos).find((p) => p.entrega === 'cadeteria' && p.cobroEnvio === 'monto' && num(p.cobroMonto) > 0);
    const deuda = parcial ? Math.round(num(parcial.cobroMonto)) : conCambio ? Math.round(tar * 1.5) : tar;
    const espE = esperadoDe(0, deuda, cuenta, mp).total;
    if (Math.abs(monto - deuda) > 2 && Math.abs(monto - espE) > 2) return enRevision(`Mandó $${monto} aparte (el pedido ya figuraba pago) y el envío es $${deuda}: revisar a qué corresponde`);
    envioAparte = { filas: cand, deuda, salio };
  }

  // 19/12 (lector): si Mabel no pasó fecha, hora o n° de operación, se usa lo que leyó el lector al llegar el archivo.
  const lecM: any = (ctx.medias || []).find((x: any) => x.path === ctx.media?.path)?.lectura || {};
  // 19/12: comprobante duplicado o sospechoso → además del pase, aviso aparte al equipo por WhatsApp (clienta, pedido y con qué pago coincide).
  const nomCl = String(ctx.clienta?.datos?.nombre || ctx.clienta?.nombre || 'Sin nombre').trim();
  const numsObj = objetivo.map((r: any) => '#' + r.datos?.num).join(', ');
  const pagoTxt = async (g: any) => {
    try {
      const { data: pe } = await sb.from('pedidos').select('datos,clienta_id').eq('id', String(g?.datos?.pedidoId || '')).maybeSingle();
      const { data: cl } = pe?.clienta_id ? await sb.from('clientas').select('datos').eq('id', pe.clienta_id).maybeSingle() : { data: null };
      return 'el pago de $' + (+g?.datos?.monto || 0).toLocaleString('es-UY') + (g?.datos?.fecha ? ' del ' + fechaCorta(String(g.datos.fecha)) : '') + (pe?.datos?.num ? ' del #' + pe.datos.num : '') + (cl?.datos?.nombre ? ' (' + String(cl.datos.nombre).trim() + ')' : '');
    } catch (_) { return 'otro pago ya registrado'; }
  };
  const sospecha = async (motivo: string, g: any = null) => {
    const otro = g ? await pagoTxt(g) : '';
    await alertarHook('comprobante|' + ctx.telKey + '|' + (ctx.media?.sha256 || ctx.media?.path || monto) + '|' + hoyUY(),
      `⚠️ Comprobante para revisar: ${nomCl}${numsObj ? ' (' + numsObj + ')' : ''} mandó un comprobante de $${monto.toLocaleString('es-UY')}. ${motivo}${otro ? '. Coincide con ' + otro : ''}. No lo marqué pago.`,
      { tk: ctx.telKey, tipo: 'comprobante', inmediata: true });
    return enRevision(motivo + (otro ? ' (coincide con ' + otro + ')' : ''));
  };
  // Fecha del comprobante vs fecha del live
  const f = String(a.fecha_comprobante || '').slice(0, 10) || String(lecM.fecha || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(f)) {
    const fl = objetivo.map((r) => r.datos?.web ? r.datos.fechas?.creado : lives.get(r.live_id)?.fecha).filter(Boolean).sort()[0]; // 23/11: el pedido web cuenta desde que se hizo, no desde el registro del mes
    if (fl && f < String(fl).slice(0, 10)) return sospecha(`Comprobante de fecha ${f}, anterior al live (${String(fl).slice(0, 10)})`);
  }
  // Comprobante ya usado
  if (ctx.media?.sha256) {
    const { data: dup } = await sb.from('pagos').select('id,datos').eq('borrado', false).filter('datos->>sha256', 'eq', ctx.media.sha256).limit(1);
    if (dup?.length) return sospecha('Ese comprobante ya figura en otro pago (es el mismo archivo)', dup[0]);
  }
  // 21/11 (SEG-01 paso 3): otra captura del mismo comprobante tiene otra huella. Se compara lo leído: mismo monto, fecha y cuenta,
  // y además la misma hora o el mismo número de operación (sin hora ni número no se compara, para no frenar dos pagos iguales del mismo día).
  const hora = (String(a.hora_comprobante || lecM.hora || '').match(/^(\d{1,2}):(\d{2})/) || []).slice(1, 3).map((x, i) => i ? x : x.padStart(2, '0')).join(':');
  const oper = String(a.numero_operacion || lecM.operacion || '').replace(/\D/g, '');
  // 19/12: el n° de operación se compara contra los pagos de todas las clientas, aunque no se vea la fecha (captura recortada) ni coincida el monto.
  if (oper.length >= 6) {
    const { data: igo } = await sb.from('pagos').select('id,datos').eq('borrado', false).filter('datos->lectura->>operacion', 'eq', oper).limit(10);
    const repO = (igo || []).find((g: any) => normB(g.datos?.cuenta) === normB(cuenta));
    if (repO) return sospecha('Ese comprobante ya figura en otro pago (mismo n° de operación y cuenta)', repO);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(f) && (hora || oper.length >= 4)) {
    const { data: igu } = await sb.from('pagos').select('id,datos').eq('borrado', false).filter('datos->lectura->>fecha', 'eq', f).filter('datos->lectura->>monto', 'eq', String(monto)).limit(20);
    const rep = (igu || []).find((g: any) => normB(g.datos?.cuenta) === normB(cuenta) && ((hora && g.datos?.lectura?.hora === hora) || (oper.length >= 4 && g.datos?.lectura?.operacion === oper)));
    if (rep) return sospecha(`Ese comprobante ya figura en otro pago (mismo monto, fecha${hora ? ', hora' : ''}${oper.length >= 4 ? ', n° de operación' : ''} y cuenta)`, rep);
  }
  // 19/12: sin fecha a la vista (puede estar recortada) no se marca pago: lo revisa Yanaina.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return sospecha('El comprobante no muestra la fecha (puede estar recortado): revisar que sea de este pedido');
  // 02/01 (prueba): ya pasados los controles de repetido y de fecha, si el monto es justo el envío de un retiro de cambio que eligió
  // transferir, es ese envío y no un pago parcial del otro pedido.
  { const rc0 = await registrarRetiroCambio(ctx, { cuenta, monto, mp, nota: a.nota, lectura: { monto, fecha: f, ...(hora ? { hora } : {}), ...(oper.length >= 4 ? { operacion: oper.slice(0, 30) } : {}) } }); if (rc0) return rc0; }
  if (envioAparte && /^\d{4}-\d{2}-\d{2}$/.test(f)) {
    const pids = [...new Set([...filas, ...envioAparte.filas].map((r: any) => r.id))];
    const { data: ge } = await sb.from('pagos').select('id,datos').in('pedido_id', pids).eq('borrado', false).filter('datos->lectura->>fecha', 'eq', f).filter('datos->lectura->>monto', 'eq', String(monto)).limit(20);
    const rep2 = (ge || []).find((g: any) => normB(g.datos?.cuenta) === normB(cuenta) && (!hora || !g.datos?.lectura?.hora || g.datos.lectura.hora === hora));
    if (rep2) return { ok: false, ya_registrado: true, que_hacer: 'Ese comprobante ya está registrado (mismo monto, fecha, hora y cuenta): decile que ya lo tenemos. No lo registres de nuevo ni la pases a Yanaina.' };
  }
  if (envioAparte) return registrarEnvioAparte(ctx, envioAparte, { cuenta, monto, mp, nota: a.nota, lectura: { monto, ...(f ? { fecha: f } : {}), ...(hora ? { hora } : {}), ...(oper.length >= 4 ? { operacion: oper.slice(0, 30) } : {}), ...(a.destino ? { destino: String(a.destino).slice(0, 80) } : {}), ...(a.banco ? { banco: String(a.banco).slice(0, 40) } : {}), cuenta_dicha: String(a.cuenta || '').slice(0, 40) } });
  // Esperado (sin cadetería, salvo cobro agrupado que ya la trae) y faltante
  let base = objetivo.reduce((s, r) => s + calcTotal(r.datos, lives.get(r.live_id)), 0);
  let esp = esperadoDe(base, envCobro, cuenta, mp);
  // 23/11 (catálogo + vivo sin pagar): en el cobro agrupado, si paga una parte, primero se cubre lo del catálogo (tiene el plazo más corto).
  let parcial: { resto: any[]; totalResto: number } | null = null;
  if (monto < esp.total && cobro) {
    const webs = objetivo.filter((r) => r.datos?.web && !r.datos.web.vencido), resto = objetivo.filter((r) => !webs.includes(r));
    const bw = webs.reduce((s, r) => s + calcTotal(r.datos, lives.get(r.live_id)), 0), ew = esperadoDe(bw, 0, cuenta, mp);
    if (webs.length && resto.length && monto >= ew.total - 2) {
      parcial = { resto, totalResto: esp.total - ew.total };
      objetivo = webs; base = bw; esp = ew; envCobro = 0;
    }
  }
  // 10/12 (caso #15): pagos en partes. Lo que ya pagó en partes se descuenta; si con este no llega, queda como otro pago parcial.
  const ya = parcial ? 0 : objetivo.reduce((s, r) => s + parcialDe(r.datos), 0);
  if (!parcial && !cobro && !envCobro && await antesDelTotal(ctx, objetivo, lives)) return registrarParcial(ctx, objetivo, { cuenta, monto, esperado: esp.total, ya, nota: a.nota, lectura: lecE(), lives, aCuenta: true }); // 10/12 (MAI-05)
  if (!parcial) { if (monto < esp.total - ya - 2) return registrarParcial(ctx, objetivo, { cuenta, monto, esperado: esp.total, ya, nota: a.nota, lectura: lecE(), lives }); }
  else if (monto < esp.total) return enRevision(`Transfirió de menos (faltan $${esp.total - monto}) · esperado $${esp.total}, transfirió $${monto} por ${cuenta}`);

  // Registrar (misma lógica que registrarPagos de la app)
  const ajuste = monto - (esp.total - ya);
  // 15/12 (Yoan, caso del pedido #37): si lo que sobra es la cadetería (tarifa o envío y medio) más un redondeo de hasta $30, es el envío, no saldo a favor.
  // Antes se comparaba exacto (ajuste === tar): $260 = 250 + 10 de redondeo quedaba todo como saldo a favor y el envío además figuraba pago.
  const tar15 = Math.round(tar * 1.5);
  // 30/12 (Auditoría, Yoan 16/12): Correo Uruguayo a domicilio sale con el envío pago desde acá ($210); si lo que sobra es eso, es el envío
  const fichaE = ctx.clienta?.datos || {};
  const correoDom = /correo/i.test(String(fichaE.agencia || '')) && fichaE.agenciaModo === 'domicilio' && objetivo.every((r) => String(r.entrega || r.datos?.entrega || '') === 'agencia');
  const envioCorreo = !envCobro && !cobro && correoDom && ajuste >= CORREO_DOM - 2 && ajuste - CORREO_DOM <= 30 ? CORREO_DOM : 0;
  const envioSobra = envioCorreo || (envCobro || cobro ? 0 : (ajuste >= tar - 2 && ajuste - tar <= 30 ? tar : ajuste >= tar15 - 2 && ajuste - tar15 <= 30 ? tar15 : 0));
  const cadePend = objetivo.some((r) => !['retiro', 'agencia'].includes(String(r.entrega || r.datos?.entrega || '')) && String(r.datos?.cobroEnvio || '') !== 'pago');
  const aFavor = !envioSobra && ajuste > 30 ? ajuste : 0;
  let pagoAFavor = '';
  let ctCid = ''; // 30/12: clienta con cobra todo a recalcular después del pago
  const res = await conReintento(async () => {
    const frescas: any[] = [];
    for (const r of objetivo) { const { data } = await sb.from('pedidos').select('*').eq('id', r.id).single(); frescas.push(data); }
    await cargarModelos(frescas);
    if (frescas.some((r) => pagado(r.datos))) throw new Error('Alguno de los pedidos ya figura pagado');
    const orden = [...frescas].sort(porCreado);
    const hoy = hoyUY(), ahora = new Date().toISOString();
    const gs: any[] = [];
    for (const r of orden) {
      const p = JSON.parse(JSON.stringify(r.datos)); const g: any = { id: uid('g'), pedidoId: p.id, clienteId: p.clienteId, cuenta, medio: medioDe(cuenta), monto: calcTotal(p, lives.get(r.live_id)), fecha: ahora, origen: cobro ? 'cobro' : 'mabel', antes: p.estado };
      if (p.cadeteCobraTodo) ctCid = r.clienta_id;
      p.pago = { id: g.id, cuenta, fecha: ahora };
      if (p.estado === 'pendiente') {
        p.fechas = p.fechas || {};
        // 23/11: lo del catálogo que se sumó a un pedido guardado queda guardado con él (sale cuando lo levante)
        if (p.web?.junto?.modo === 'guardado') { p.estado = 'guardado'; p.fechas.guardado = hoy; }
        else { p.estado = 'listo'; p.fechas.listo = hoy; }
      }
      gs.push({ g, p, r });
    }
    const g0 = gs[gs.length - 1].g; pagoAFavor = g0.id;
    g0.envio = envCobro; g0.recargo = esp.rec; g0.esperado = esp.total; g0.ajuste = ajuste; g0.monto = (+g0.monto || 0) + envCobro + esp.rec + ajuste - ya;
    if (aFavor) g0.aFavor = aFavor; // 15/12: cuánto de este pago se cargó como saldo a favor (si después resulta ser el envío, guardar_entrega lo descuenta)
    if (ya) { g0.parciales = ya; g0.esperado = esp.total - ya; } // 10/12: lo que ya pagó en partes está en sus propias filas de pagos
    g0.origen = cobro ? 'cobro' : 'mabel';
    if (a.nota) g0.nota = String(a.nota).slice(0, 200);
    { // 20/11 (Tanda E, MAI-01): lo que Mabel leyó del comprobante, para revisarlo después
      const lec: any = { monto, ...(f ? { fecha: f } : {}), ...(hora ? { hora } : {}), ...(oper.length >= 4 ? { operacion: oper.slice(0, 30) } : {}), ...(a.destino ? { destino: String(a.destino).slice(0, 80) } : {}), ...(a.titular_destino ? { titular_destino: String(a.titular_destino).slice(0, 80) } : {}), ...(a.banco ? { banco: String(a.banco).slice(0, 40) } : {}), ...(a.ordenante ? { ordenante: String(a.ordenante).slice(0, 80) } : {}), cuenta_dicha: String(a.cuenta || '').slice(0, 40) };
      g0.lectura = lec;
    }
    if (ctx.media) { g0.comprobante = ctx.media.path; g0.sha256 = ctx.media.sha256; (ctx.usados = ctx.usados || []).push(ctx.media.path); }
    if (cobro) gs.forEach(({ g }) => { g.cobroId = cobro.id; });
    if (cobro && envCobro > 0) gs.forEach(({ p }) => { p.pago.conEnvio = true; p.entrega = 'cadeteria'; p.cobroEnvio = 'pago'; p.cobroMonto = 0; });
    if (envioCorreo) gs.forEach(({ p }) => { p.envioCorreoPago = envioCorreo; const n = '📮 Correo a domicilio: envío pago ($' + envioCorreo + ')'; p.avisoDespacho = String(p.avisoDespacho || '').includes('Correo a domicilio') ? p.avisoDespacho : (p.avisoDespacho ? n + ' · ' + p.avisoDespacho : n).slice(0, 200); });
    // 30/12: primero las filas de pagos y después los pedidos; si un pedido falla a mitad (conflicto), se deshace lo ya guardado y se
    // borran esas filas, así nunca queda un pedido marcado pago sin su fila (ni una fila sin pedido) y el reintento arranca limpio.
    if (await hayPagoAtomico()) await pagoAtomico(gs.map(({ g }) => filaPago(g)), gs.map(({ p, r }) => ({ r, p })));
    else {
    const { error } = await sb.from('pagos').insert(gs.map(({ g }) => ({ id: g.id, pedido_id: g.pedidoId, cuenta: g.cuenta, monto: g.monto, fecha: g.fecha, comprobante: g.comprobante || null, datos: g, borrado: false })));
    if (error) throw new Error('No se pudo guardar el pago: ' + error.message);
    const hechos: any[] = [];
    try { for (const { p, r } of gs) { await guardarPedido(r, p, { sinCT: true }); hechos.push(r); } }
    catch (e) {
      const ids = gs.map(({ g }) => g.id);
      for (const r of hechos) {
        try { const { data: f2 } = await sb.from('pedidos').select('*').eq('id', r.id).single(); if (f2 && ids.includes(String(f2.datos?.pago?.id || ''))) await guardarPedido(f2, r.datos, { sinCT: true }); } catch (_) { /* sigue */ }
      }
      await sb.from('pagos').update({ borrado: true }).in('id', ids);
      throw e;
    }
    }
    if (cobro && parcial) {
      // Pagó solo lo del catálogo: el cobro sigue con lo del vivo (o se anula si queda un solo pedido)
      const quedan = (cobro.datos.pedidos || []).filter((id: string) => !gs.some(({ p }) => p.id === id));
      const k = quedan.length > 1 ? { ...cobro.datos, pedidos: quedan, pagosParciales: [...(cobro.datos.pagosParciales || []), ...gs.map(({ g }) => g.id)] } : { ...cobro.datos, estado: 'anulado', anulado: ahora, motivo: 'Pagó solo lo del catálogo (' + gs.map(({ g }) => g.id).join(', ') + ')' };
      await sb.from('cobros').update({ datos: k, actualizado: ahora }).eq('id', cobro.id);
    } else if (cobro) {
      const k = { ...cobro.datos, estado: 'pagado', pagos: gs.map(({ g }) => g.id), pagado: ahora };
      await sb.from('cobros').update({ datos: k, actualizado: ahora }).eq('id', cobro.id);
    }
    return gs.map(({ p }) => p.num);
  });
  if (ctCid) await recalcCobraTodo(ctCid);
  // 23/11: lo del catálogo que sale junto con un pedido del vivo: la entrega ya está cargada (la del vivo)
  const wj = objetivo.find((r) => r.datos?.web?.junto)?.datos;
  const webJunto = wj ? { con: wj.web.junto.nums, entrega_cargada: !!(wj.entrega && wj.entrega !== 'sin_definir'),
    que_decir: wj.web.junto.modo === 'guardado' ? 'Lo del catálogo quedó pago y guardado junto con su pedido guardado: sale cuando lo levante. No preguntes la entrega.'
      : (wj.entrega && wj.entrega !== 'sin_definir') ? 'Sale junto con su pedido del vivo, con la misma entrega que ya tiene cargada (' + wj.entrega + '): no la preguntes de nuevo; confirmale corto que sale todo junto.' : 'Sale junto con su pedido del vivo: preguntale cómo lo recibe (se carga en los dos).' } : null;
  // 26/11 (Parte A): si había pedidos guardados esperando a este, vuelven a Despacho y salen juntos. Si pagó el viejo y tiene otro sin pagar de otro vivo, se le pregunta si lo guarda.
  let juntosTxt = '';
  try {
    const marcados = objetivo.map((r) => r.id);
    const esp = filas.filter((r) => r.datos.estado === 'guardado' && marcados.includes(r.datos.esperaPedido));
    if (esp.length) {
      await revisarEsperas(ctx.clientas.map((k) => k.id), ctx.clienta?.datos?.nombre || '');
      const ns = [...esp.map((r) => r.datos.num), ...objetivo.map((r) => r.datos.num)];
      juntosTxt = `Primero decile "Recibido ✅ Te mandamos los ${ns.length === 2 ? 'dos' : ns.length} pedidos juntos (${ns.slice(0, -1).map((n) => '#' + n).join(', ')} y #${ns[ns.length - 1]})." y en el mismo mensaje seguí con la entrega (si figura como_la_otra_vez, ofrecé esa). `;
    } else {
      const otro = wj ? null : filas.filter((r) => !marcados.includes(r.id) && r.datos.estado === 'pendiente' && !pagado(r.datos) && (r.datos.prendas || []).length && !objetivo.some((o) => o.live_id === r.live_id)).sort((a, b) => b.datos.num - a.datos.num)[0];
      if (otro) juntosTxt = `Tiene otro pedido sin pagar (#${otro.datos.num}). En vez de preguntar la entrega, preguntale "¿Te lo guardamos para mandarlo junto con el #${otro.datos.num}?". Si dice que sí, llamá guardar_pedido con junto_con=${otro.datos.num}; si dice que no, seguí con la entrega. `;
    }
  } catch (e) { console.error('esperas (pago):', (e as Error).message || e); }
  if (parcial) {
    const nums = parcial.resto.map((r) => '#' + r.datos.num).join(', '), sobra = Math.max(0, ajuste), falta = Math.max(0, parcial.totalResto - sobra);
    const plazoV = parcial.resto.map((r) => String(lives.get(r.live_id)?.datos?.fechaPago || lives.get(r.live_id)?.datos?.fechaPagoISO || '')).filter(Boolean)[0] || '';
    if (sobra > 30) await registrarDerivado(ctx.telKey, ctx.clienta, `Pagó $${monto} por ${cuenta}: cubrió lo del catálogo ($${esp.total}) y sobran $${sobra} a cuenta del vivo ${nums} (faltan $${falta}). Aplicar lo que sobró`, 'pago', true, 'mabel', ctx.inicio);
    return { ok: true, pago_parcial: true, pedidos_marcados: res, cuenta, cubrio: 'lo del catálogo', esperado_catalogo: esp.total, transferido: monto, falta_del_vivo: falta,
      que_hacer: `Con lo que transfirió quedó pago lo del catálogo (el total junto era $${esp.total + parcial.totalResto}). Decile que lo del catálogo ya quedó pago y que del pedido del vivo le faltan $${falta}${plazoV ? ', a pagar ' + plazoV : ''}; cuando lo pague salen juntos.${sobra > 30 ? ' Lo que sobró ya lo ve Yanaina (no lo expliques).' : ''} No le preguntes la entrega si ya está cargada.` };
  }
  // 10/12 (Yoan): lo que pagó de más (que no es el envío de la cadetería) queda como saldo a favor de la clienta, con una nota para el equipo.
  // 30/12 (Auditoría): con el pago ya registrado, si pagó a tiempo en 2 vivos seguidos se le saca sola la marca 💳
  await import('./liberar.ts').then((m) => m.revisarMarcaSola(String(ctx.clienta?.id || ''))).catch(() => false);
  const saldoCli = num(ctx.clienta?.datos?.saldoFavor);
  if (aFavor) {
    await anotarSaldoPend(ctx, ajuste, `Pagó $${monto} por ${cuenta} y el pedido era $${esp.total - ya} (${res.map((x: any) => '#' + x).join(', ')})${saldoCli > 0 ? '; ya tenía $' + saldoCli + ' a favor' : ''}`, pagoAFavor);
    return { ok: true, pedidos_marcados: res, cuenta, esperado: esp.total - ya, transferido: monto, diferencia: ajuste, a_favor: ajuste, ...(webJunto ? { sale_junto: webJunto } : {}),
      que_hacer: juntosTxt + (webJunto ? webJunto.que_decir + ' ' : '') + (cadePend && ajuste > tar ? `Quedó pagado y sobran $${ajuste}. Si en la conversación dijo que incluía el envío o pide cadetería, guardá la entrega con tipo cadetería y envio_transferido=${tar} (se descuenta solo del saldo) y decile "Recibido ✅ El envío quedó pago y te sobraron $${ajuste - tar}, el equipo lo revisa y te confirma 🫶". Si no se sabe, preguntale "¿$${tar} de los $${ajuste} de más son para la cadetería?". No la pases a Yanaina.`
        // 18/12 (Yoan, tanda 4): si sobra menos que la cadetería, se le ofrece usarlo para el envío y pagar solo la diferencia (ej.: sobran $200 → paga $50)
        : cadePend && ajuste < tar ? `Quedó pagado y sobran $${ajuste}, menos que la cadetería ($${tar}). Si ya eligió cadetería o la pide, ofrecele usar lo que sobró para el envío: "Recibido ✅ Te sobraron $${ajuste}. Si querés, los usamos para la cadetería y pagás solo $${tar - ajuste} del envío. Si no, el equipo lo revisa y te confirma 🫶" Si dice que sí, guardá la entrega con tipo cadetería y envio_transferido=${ajuste} (se descuenta solo del saldo y el cadete cobra $${tar - ajuste}). Si todavía no eligió cómo recibe, decile "Recibido ✅ Te sobraron $${ajuste}: si elegís cadetería los usamos para el envío y pagás solo $${tar - ajuste}; si no, el equipo lo revisa y te confirma". Si elige retiro o agencia, o no quiere usarlos, le quedan a favor. No la pases a Yanaina.`
        : `Quedó pagado y le sobraron $${ajuste}: decile "Recibido ✅ Te sobraron $${ajuste}, el equipo lo revisa y te confirma 🫶". No digas que quedó a favor (eso lo aprueba el equipo), no le preguntes por la diferencia ni la pases a Yanaina.`) + (webJunto?.entrega_cargada ? '' : ' Seguí con cómo recibe el pedido.') };
  }
  const fin: any = {
    ok: true, pedidos_marcados: res, cuenta, esperado: esp.total - ya, transferido: monto, diferencia: ajuste,
    ...(ya ? { completo_pagos_en_partes: true, pagado_antes: ya } : {}),
    ...(webJunto ? { sale_junto: webJunto } : {}),
    que_hacer: juntosTxt + (webJunto ? webJunto.que_decir + ' ' : '') + (ya ? `Con este pago completó el pedido (antes había pagado $${ya}): decile "Recibido ✅ Ya quedó pago todo". ` : '') + (ajuste <= 30 ? 'Es redondeo o exacto: no digas nada de la diferencia.' + (webJunto?.entrega_cargada ? '' : ' Seguí con cómo recibe el pedido.')
      : objetivo.some((r) => String(r.datos.avisoDespacho || '').includes(AVISO_TRANSFIERE)) ? `Sobran $${ajuste} (el envío de $${envioSobra}${ajuste !== envioSobra ? ' más redondeo' : ''}) y ya había dicho que transfería el envío: guardá la entrega con tipo cadetería y envio_transferido=${envioSobra} sin preguntar, y confirmale que el envío quedó pago.`
      : `Sobran $${ajuste} (el envío de $${envioSobra}${ajuste !== envioSobra ? ' más redondeo' : ''}). Si ya dijo que incluía el envío, guardá la entrega con tipo cadetería y envio_transferido=${envioSobra} sin preguntar y confirmale que el envío quedó pago. Si no, preguntale "¿los $${ajuste} de más son para la cadetería?". Si dice que sí, guardá la entrega con tipo cadetería y envio_transferido=${envioSobra}. Si dice que no, pasalo a Yanaina con la diferencia.`),
  };
  if (envioCorreo) fin.que_hacer = juntosTxt + `Quedó pago el pedido y el envío por Correo a domicilio ($${envioCorreo}): decile "Recibido ✅ Quedó pago el pedido y el envío por Correo 🫶". No preguntes por la cadetería.`;
  return fin;
}
// 09/12 (Parte B): registra el envío de cadetería que pagó aparte (pedido ya pago). Queda como otro pago del pedido (envio = lo del envío)
// y el envío pasa a transferido en todos los pedidos que salen juntos (el cadete cobra el mayor de ellos). Retiro → pasa a cadetería.
/** 30/12 (prueba): el envío por Correo a domicilio ($210) pagado aparte de un pedido ya pago. Fila de pago primero; si un pedido no se guarda, vuelve atrás. */
/** 30/12 (Yoan): el envío del retiro de un cambio por cadete, transferido antes (retiroCadete.pago = 'transferencia'). Fila de pago soloEnvio
 *  con cambioRetiro; el retiro queda pago (cobro 0 en la fila de Grisal). Devuelve null si no corresponde (sigue el camino de siempre). */
/** 02/01: motivo del pase de un cambio por cadete. Sin número o sin prenda no se inventan (no queda "prenda a confirmar" como prenda). */
export const motivoCambioRetiro = (c: any) => 'Cambio: ' + (c?.num ? 'pedido #' + c.num + ', ' : '') + (c?.prenda ? c.prenda + ', ' : '') + 'devuelve por cadete';
async function registrarRetiroCambio(ctx: Ctx, o: { cuenta: string; monto: number; mp: number; nota?: string; lectura: any }) {
  const cid = ctx.clienta?.id; if (!cid) return null;
  const l0: any[] = Array.isArray(ctx.clienta?.datos?.cambiosPend) ? ctx.clienta.datos.cambiosPend : [];
  const c0 = l0.filter((x) => x && x.estado === 'esperando' && x.retiroCadete?.pago === 'transferencia' && !x.retiroCadete?.pagado).pop();
  if (!c0) return null;
  const tar = num(c0.retiroCadete.monto) || 250, conMp = esperadoDe(0, tar, o.cuenta, o.mp).total;
  if (Math.abs(o.monto - tar) > 2 && Math.abs(o.monto - conMp) > 2) return null;
  // 02/01 (prueba): comprobante repetido o sin fecha no marca el retiro como pago (mismos controles que un pago de pedido).
  if (ctx.media?.sha256) { const { data: dup } = await sb.from('pagos').select('id').eq('borrado', false).filter('datos->>sha256', 'eq', ctx.media.sha256).limit(1); if (dup?.length) return derivar(ctx, `Mandó un comprobante de $${o.monto} por el envío del retiro del cambio que ya figura en otro pago (mismo archivo): revisar`, 'pago'); }
  const opR = String(o.lectura?.operacion || ''), fR = String(o.lectura?.fecha || ''), hR = String(o.lectura?.hora || '');
  // 02/01 (prueba): mismo monto, fecha y cuenta, con la misma hora o el mismo n° de operación de 4 o más cifras (igual que un pago de pedido)
  if (/^\d{4}-\d{2}-\d{2}$/.test(fR) && (hR || opR.length >= 4)) { const { data: igu } = await sb.from('pagos').select('id,datos').eq('borrado', false).filter('datos->lectura->>fecha', 'eq', fR).filter('datos->lectura->>monto', 'eq', String(o.monto)).limit(20); if ((igu || []).some((g: any) => normB(g.datos?.cuenta) === normB(o.cuenta) && ((hR && g.datos?.lectura?.hora === hR) || (opR.length >= 4 && g.datos?.lectura?.operacion === opR)))) return derivar(ctx, `Mandó un comprobante de $${o.monto} por el envío del retiro del cambio que ya figura en otro pago (mismo monto, fecha y cuenta): revisar`, 'pago'); }
  if (opR.length >= 6) { const { data: igo } = await sb.from('pagos').select('id,datos').eq('borrado', false).filter('datos->lectura->>operacion', 'eq', opR).limit(10); if ((igo || []).some((g: any) => normB(g.datos?.cuenta) === normB(o.cuenta))) return derivar(ctx, `Mandó un comprobante de $${o.monto} por el envío del retiro del cambio que ya figura en otro pago (mismo n° de operación): revisar`, 'pago'); }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(o.lectura?.fecha || ''))) return derivar(ctx, `Comprobante de $${o.monto} del envío del retiro del cambio sin fecha a la vista: revisar`, 'pago');
  const ahora = new Date().toISOString();
  const g: any = { id: uid('g'), cuenta: o.cuenta, medio: medioDe(o.cuenta), monto: o.monto, fecha: ahora, origen: 'mabel', soloEnvio: true, envio: tar, cambioRetiro: c0.id, esperado: Math.abs(o.monto - tar) <= 2 ? tar : conMp, ajuste: 0, lectura: o.lectura, clienteId: cid };
  if (o.nota) g.nota = String(o.nota).slice(0, 200);
  if (ctx.media) { g.comprobante = ctx.media.path; g.sha256 = ctx.media.sha256; (ctx.usados = ctx.usados || []).push(ctx.media.path); }
  { const { error } = await sb.from('pagos').insert([{ id: g.id, pedido_id: c0.pid || null, cuenta: g.cuenta, monto: g.monto, fecha: g.fecha, comprobante: g.comprobante || null, datos: g, borrado: false }]);
    if (error) throw new Error('No se pudo guardar el pago: ' + error.message); }
  try {
    await conReintento(async () => {
      const { data: row } = await sb.from('clientas').select('*').eq('id', cid).single();
      const d = JSON.parse(JSON.stringify(row!.datos || {}));
      const c = (Array.isArray(d.cambiosPend) ? d.cambiosPend : []).find((x: any) => x && x.id === c0.id);
      if (!c?.retiroCadete) throw new Error('El cambio ya no está');
      c.retiroCadete.pagado = { id: g.id, cuenta: o.cuenta, fecha: ahora, monto: o.monto };
      await guardarClienta(row, d); if (ctx.clienta) ctx.clienta.datos = d;
    });
  } catch (e) { await sb.from('pagos').update({ borrado: true }).eq('id', g.id); throw e; }
  // 02/01 (prueba): con transferencia, el pase del cambio al equipo se hace recién acá, con el envío pago (antes Mabel quedaba callada
  // para el comprobante que acababa de pedir). El aviso del retiro ya salió al anotarlo.
  await pasarAYanaina(ctx, motivoCambioRetiro(c0), true, 'cambio').catch((e) => console.error('pase del retiro:', (e as Error).message));
  return { ok: true, envio_retiro_cambio_pago: true, transferido: o.monto, que_hacer: 'Quedó pago el envío del retiro del cambio: el cadete no le cobra nada. Decile "Recibido bella, el envío del retiro ya quedó pago 🫶". No la pases a Yanaina.' };
}
async function registrarCorreoAparte(ctx: Ctx, filas: any[], o: { cuenta: string; monto: number; nota?: string; lectura: any }) {
  const ahora = new Date().toISOString(), orden = [...filas].sort(porCreado);
  const g: any = { id: uid('g'), cuenta: o.cuenta, medio: medioDe(o.cuenta), monto: o.monto, fecha: ahora, origen: 'mabel', soloEnvio: true, envio: CORREO_DOM, envioCorreo: CORREO_DOM, esperado: CORREO_DOM, ajuste: o.monto - CORREO_DOM, lectura: o.lectura };
  if (o.nota) g.nota = String(o.nota).slice(0, 200);
  if (ctx.media) { g.comprobante = ctx.media.path; g.sha256 = ctx.media.sha256; (ctx.usados = ctx.usados || []).push(ctx.media.path); }
  g.pedidoId = orden[0]?.id; g.clienteId = orden[0]?.datos?.clienteId;
  const atom = await hayPagoAtomico(), juntos: { r: any; p: any }[] = [];
  if (!atom) { const { error } = await sb.from('pagos').insert([{ id: g.id, pedido_id: g.pedidoId, cuenta: g.cuenta, monto: g.monto, fecha: g.fecha, comprobante: g.comprobante || null, datos: g, borrado: false }]);
    if (error) throw new Error('No se pudo guardar el pago: ' + error.message); }
  const origen = new Map<string, any>(); const nums: number[] = [];
  try {
    for (const r0 of orden) {
      const { data: r } = await sb.from('pedidos').select('*').eq('id', r0.id).single();
      const p = JSON.parse(JSON.stringify(r.datos)); origen.set(r.id, r.datos);
      p.envioCorreoPago = CORREO_DOM; p.pagoEnvio = { id: g.id, cuenta: o.cuenta, fecha: ahora, monto: o.monto, envio: CORREO_DOM, correo: true };
      const n0 = '📮 Correo a domicilio: envío pago ($' + CORREO_DOM + ')';
      p.avisoDespacho = String(p.avisoDespacho || '').includes('Correo a domicilio') ? p.avisoDespacho : (p.avisoDespacho ? n0 + ' · ' + p.avisoDespacho : n0).slice(0, 200);
      if (atom) juntos.push({ r, p }); else await guardarPedido(r, p);
      nums.push(p.num);
    }
    if (atom) await pagoAtomico([filaPago(g)], juntos);
  } catch (e) {
    for (const [id, datos] of origen) { try { const { data: f2 } = await sb.from('pedidos').select('*').eq('id', id).single(); if (f2 && String(f2.datos?.pagoEnvio?.id || '') === g.id) await guardarPedido(f2, datos); } catch (_) { /* queda para el equipo */ } }
    await sb.from('pagos').update({ borrado: true }).eq('id', g.id); throw e;
  }
  return { ok: true, envio_correo_pago: true, pedidos: nums, transferido: o.monto, que_hacer: 'Quedó pago el envío por Correo a domicilio. Decile "Recibido ✅ Quedó pago el envío por Correo a domicilio 🫶" y, si la entrega ya está cargada, el cierre de siempre de Correo. No la pases a Yanaina.' };
}
async function registrarEnvioAparte(ctx: Ctx, ea: { filas: any[]; deuda: number; salio: boolean }, o: { cuenta: string; monto: number; mp: number; nota?: string; lectura: any }) {
  const ahora = new Date().toISOString(), rec = Math.abs(o.monto - ea.deuda) <= 2 ? 0 : esperadoDe(0, ea.deuda, o.cuenta, o.mp).rec; // pagó la tarifa justa (sin recargo): no hay recargo
  let sinEntrega = false, eraRetiro = false;
  // 30/12 (prueba de la reescritura): primero la fila de pagos y después los pedidos; si un pedido no se guarda, se vuelven atrás
  // los que ya se guardaron y la fila se borra. Antes quedaba "envío pago" sin fila y al reenviar decía "ya registrado".
  const orden = [...ea.filas].sort(porCreado), g: any = { id: uid('g'), cuenta: o.cuenta, medio: medioDe(o.cuenta), monto: o.monto, fecha: ahora, origen: 'mabel', soloEnvio: true, envio: ea.deuda, recargo: rec, esperado: ea.deuda + rec, ajuste: o.monto - ea.deuda - rec, lectura: o.lectura };
  if (o.nota) g.nota = String(o.nota).slice(0, 200);
  if (ctx.media) { g.comprobante = ctx.media.path; g.sha256 = ctx.media.sha256; }
  g.pedidoId = orden[0]?.id; g.clienteId = orden[0]?.datos?.clienteId; g.antes = orden[0]?.datos?.estado || orden[0]?.estado;
  const atom = await hayPagoAtomico();
  if (!atom) { const { error } = await sb.from('pagos').insert([{ id: g.id, pedido_id: g.pedidoId, cuenta: g.cuenta, monto: g.monto, fecha: g.fecha, comprobante: g.comprobante || null, datos: g, borrado: false }]);
    if (error) throw new Error('No se pudo guardar el pago: ' + error.message); }
  const origen = new Map<string, any>();
  let nums: number[];
  try { nums = await conReintento(async () => {
    const out: number[] = [], juntos: { r: any; p: any }[] = [];
    for (const r0 of orden) {
      const { data: r } = await sb.from('pedidos').select('*').eq('id', r0.id).single();
      const p = JSON.parse(JSON.stringify(r.datos)); if (!origen.has(r.id)) origen.set(r.id, r.datos);
      if (!pagado(p)) throw new Error('El pedido #' + p.num + ' ya no figura pago');
      if (!p.entrega || p.entrega === 'sin_definir') sinEntrega = true;
      if (p.entrega === 'retiro') eraRetiro = true;
      p.entrega = 'cadeteria'; p.cobroEnvio = 'pago'; p.cobroMonto = 0; p.tipoEnvio = p.tipoEnvio || 'comun';
      p.pagoEnvio = { id: g.id, cuenta: o.cuenta, fecha: ahora, monto: o.monto, envio: ea.deuda };
      delete p.pagaAlRetirar; delete p.retiroCuando;
      const av = String(p.avisoDespacho || '').split(' · ').map((t: string) => t.trim()).filter((t: string) => t && t !== AVISO_TRANSFIERE).join(' · ');
      if (av) p.avisoDespacho = av; else delete p.avisoDespacho;
      if (atom) juntos.push({ r, p }); else await guardarPedido(r, p);
      out.push(p.num);
    }
    if (atom) await pagoAtomico([filaPago(g)], juntos);
    return out;
  }); } catch (e) {
    for (const [id, datos] of origen) { try { const { data: f2 } = await sb.from('pedidos').select('*').eq('id', id).single(); if (f2 && String(f2.datos?.pagoEnvio?.id || '') === g.id) await guardarPedido(f2, datos); } catch (_) { /* queda para el equipo */ } }
    await sb.from('pagos').update({ borrado: true }).eq('id', g.id); throw e;
  }
  const lista = nums.map((n: number) => '#' + n).join(', ');
  if (ea.salio) {
    await registrarDerivado(ctx.telKey, ctx.clienta, `Pagó aparte el envío de ${lista} ($${o.monto} por ${o.cuenta}) y el paquete ya salió con COBRAR ENVÍO: avisarle al cadete que no cobre`, 'entrega', true, 'mabel', ctx.inicio);
    return { ok: true, envio_pagado_aparte: true, pedidos: nums, transferido: o.monto, que_hacer: 'Quedó registrado el envío pago. El paquete ya salió: Yanaina le avisa al cadete (no lo expliques). Decile solo "Recibido bella, el envío ya quedó pago 🫶". No la pases a Yanaina.' };
  }
  const fc = ctx.clienta?.datos || {};
  const pedirDir = sinEntrega || eraRetiro || !String(fc.direccion || '').trim();
  return { ok: true, envio_pagado_aparte: true, pedidos: nums, transferido: o.monto, cadete_no_cobra: true, ...(eraRetiro ? { paso_de_retiro_a_cadeteria: true } : {}),
    que_hacer: (pedirDir ? 'Quedó registrado el envío pago y el pedido pasó a cadetería. En el mismo mensaje pedile la dirección y el barrio: "Recibido bella, el envío ya quedó pago 🫶 Pasame la dirección y el barrio así sale". Cuando los dé, llamá guardar_entrega con tipo cadeteria (el envío ya figura pago).'
      : 'Quedó registrado el envío pago: el cadete no le cobra nada. Decile "Recibido bella, el envío ya quedó pago, el cadete no te cobra nada 🫶".') + ' No la pases a Yanaina.' };
}
async function derivar(ctx: Ctx, motivo: string, categoria?: string, frase = '') { const r = await pasarAYanaina(ctx, motivo, false, categoria || categoriaDe(motivo), false, frase); return { ...r, ok: false, motivo }; }
// 26/11: lo que mandó la clienta y quedó para que Yanaina lo revise (conversaciones.datos.pagoRevision). Lo lee atender (PAGO EN REVISIÓN).
async function anotarRevision(ctx: Ctx, r: { monto: number; destino: string }) {
  try {
    let fecha = new Date().toISOString();
    if (ctx.media?.path) { const { data: mm } = await sb.from('mabel_mensajes').select('creado').eq('tel_key', ctx.telKey).eq('direccion', 'in').filter('media->>path', 'eq', ctx.media.path).limit(1); if (mm?.[0]?.creado) fecha = new Date(mm[0].creado).toISOString(); }
    const { data: cv } = await sb.from('conversaciones').select('datos').eq('id', ctx.telKey).maybeSingle();
    const d = { ...(cv?.datos || { id: ctx.telKey, estado: 'agente' }), pagoRevision: { fecha, monto: r.monto || 0, destino: r.destino } };
    await sb.from('conversaciones').upsert({ id: ctx.telKey, datos: d, borrado: false, actualizado: new Date().toISOString() }, { onConflict: 'id' });
  } catch (e) { console.error('pagoRevision:', (e as Error).message || e); }
}

// ─── guardar_entrega ───────────────────────────────────────────
const AVISO_BARRIO = 'Falta el barrio de la cadetería';
// 09/12 (Parte B): dijo que transfiere el envío y todavía no mandó el comprobante (el cadete cobra hasta que llegue).
const AVISO_TRANSFIERE = 'Dijo que transfiere el envío (falta el comprobante)';
// 15/11 (Yoan, caso del 15/11): para agencia el nombre de quien retira es obligatorio (va en la etiqueta). Si falta, se carga igual, queda el aviso en Despacho y Mabel lo pregunta.
const AVISO_NOMBRE = 'Falta el nombre de quien retira';
// 09/12 (Grisal diciembre, caso #40): insistió en recibir en esa dirección con un horario fuera de la franja de su zona.
const AVISO_FRANJA = 'Pidió horario fuera de la franja: ';
// 09/12 (Parte B, caso #40): las notas y avisos de Despacho que deja Mabel quedan anotados (p.notasMabel, p.avisosMabel) para poder sacarlos
// cuando cambia el tipo de entrega. Lo que escribió el equipo a mano no se toca.
export function marcarNotaMabel(p: any, linea: string) { const l: string[] = Array.isArray(p.notasMabel) ? p.notasMabel : []; if (!l.includes(linea)) l.push(linea); p.notasMabel = l.slice(-20); }
const RE_ENTREGA_AVISO: Record<string, RegExp> = { retiro: /retir|local/i, agencia: /agencia/i, cadeteria: /cadete|cadeter/i };
export function limpiarEntregaAnterior(p: any, antes: string) {
  const deMabel = new Set<string>(Array.isArray(p.notasMabel) ? p.notasMabel : []);
  // las de antes de esta marca: 📦 (nota interna, solo la escribe Mabel), 🕒 "(le dijo a Mabel)" y 🔄 con cambio
  const vieja = (t: string) => t.startsWith('📦 ') || (/^🕒 Pasa a retirar:/.test(t) && /\(le dijo a Mabel\)$/.test(t)) || t.startsWith('🔄 Con cambio: el cadete cobra');
  const notas = String(p.notas || '').split('\n').filter((t: string) => !(deMabel.has(t) || vieja(t.trim())));
  p.notas = notas.join('\n').replace(/\n{2,}/g, '\n').trim();
  delete p.notasMabel;
  const avM = new Set<string>(Array.isArray(p.avisosMabel) ? p.avisosMabel : []);
  const re = RE_ENTREGA_AVISO[antes];
  const av = String(p.avisoDespacho || '').split(' · ').map((t: string) => t.trim()).filter((t: string) => t && !avM.has(t) && !(t === AVISO_TRANSFIERE || t === AVISO_BARRIO || t === AVISO_NOMBRE) && !(re && re.test(t) && !t.startsWith('🛒') && !t.startsWith('⏳')));
  if (av.length) p.avisoDespacho = av.join(' · '); else delete p.avisoDespacho;
  delete p.avisosMabel; delete p.retiroCuando; delete p.pagaAlRetirar; delete p.horarioEnvio; delete p.horarioPreguntado; delete p.barrioPreguntado; delete p.barrioOpciones; delete p.barrioDesconocido;
}
export async function guardarEntrega(ctx: Ctx, a: any) {
  if (!ctx.clienta) { if (!a?.desde_espera && await esperaPosible(ctx)) return guardarEntregaEspera(ctx, a); return derivar(ctx, 'No hay ficha de clienta para este número (eligió entrega)', 'entrega'); }
  const cfg = await leerConfig(), tar = tarifaDe(cfg);
  const tipo = String(a.tipo || '');
  if (!['retiro', 'cadeteria', 'agencia'].includes(tipo)) return { error: 'tipo tiene que ser retiro, cadeteria o agencia' };
  const { filas, cobros, lives } = await abiertos(ctx);
  let objetivo = filas.filter((r) => ['pendiente', 'listo'].includes(r.datos.estado));
  if (!objetivo.length && !cobros.length) objetivo = filas.filter((r) => r.datos.estado === 'guardado' && pagado(r.datos)); // guardado con pago: se le puede dejar anotada la entrega
  if (cobros.length) { const ids = cobros[0].datos.pedidos || []; objetivo = filas.filter((r) => ids.includes(r.id)); }
  // 10/12 (retiros): el pago que pasó a Guardado porque no vino a retirar (p.noVino) vuelve con la entrega que elija ahora
  if (!cobros.length) for (const r of filas) if (r.datos.estado === 'guardado' && r.datos.noVino && pagado(r.datos) && !objetivo.includes(r)) objetivo.push(r);
  // 11/12 (#40, #34): confirma envío (cadetería o agencia) → TODOS sus guardados pagos salen juntos (pasan a Listo y aparecen en Despacho).
  // Un guardado que espera a propósito a otro pedido (esperaPedido / "espera el pedido #X") o "para el próximo vivo" no se saca solo: va al resumen del equipo.
  const salenDeGuardado = new Set<string>(), retenidos: any[] = [];
  let cargoCadeteAhora = false; // 29/12: la cadetería se cargó en esta llamada (cuenta para el día de salida)
  if (!cobros.length && tipo !== 'retiro') {
    const guar = filas.filter((r) => r.datos.estado === 'guardado' && pagado(r.datos) && !r.datos.noVino);
    for (const r of guar) if (!objetivo.includes(r)) objetivo.push(r);
    for (let vuelta = 0; vuelta < 3; vuelta++) for (const r of guar) {
      if (!objetivo.includes(r)) continue;
      const esp = esperaDe(r.datos), sale = (x: any) => objetivo.some((o) => o !== r && (o.id === x || +o.datos.num === +x) && pagado(o.datos));
      if (esp.proximoVivo || (esp.pedido && !sale(esp.pedido))) { objetivo.splice(objetivo.indexOf(r), 1); retenidos.push({ r, esp }); }
    }
    for (const r of guar) if (objetivo.includes(r)) salenDeGuardado.add(r.id);
    if (retenidos.length) {
      const nom = String(ctx.clienta?.datos?.nombre || ctx.clienta?.nombre || 'Sin nombre').trim();
      const det = retenidos.map(({ r, esp }) => '#' + r.datos.num + (esp.proximoVivo ? ' (guardado para el próximo vivo)' : ' (espera el #' + (filas.find((o) => o.id === esp.pedido)?.datos?.num || esp.pedido) + ')')).join(', ');
      const pend = objetivo.filter((o) => salenDeGuardado.has(o.id)).map((o) => '#' + o.datos.num);
      await alertarHook('guardado|' + ctx.telKey + '|' + retenidos.map(({ r }) => r.datos.num).join('-') + '|' + hoyUY(),
        `📦 ${nom} pidió ${tipo === 'cadeteria' ? 'cadetería' : 'agencia'} y tiene guardados que esperan a propósito: ${det}. No los saqué de Guardado${pend.length ? ' (sí salen ' + pend.join(', ') + ')' : ''}: decidí si salen ahora.`,
        { tk: ctx.telKey, tipo: 'entrega' });
    }
    if (!objetivo.length && retenidos.length) return { ok: false, guardados_en_espera: retenidos.map(({ r }) => r.datos.num), mensaje_para_la_clienta: 'Dale bella, lo reviso con el equipo y te confirmo cuándo sale 🫶', que_hacer: 'Sus pedidos están guardados esperando a propósito (a otro pedido o al próximo vivo): no se cargó la entrega. Decile solo mensaje_para_la_clienta; el equipo ya quedó avisado. No la pases a Yanaina.' };
  }
  // 4/11: con varios pedidos abiertos la entrega se carga en todos (salen juntos)
  if (!objetivo.length && !a?.desde_espera && await esperaPosible(ctx)) return guardarEntregaEspera(ctx, a); // 10/12 (caso #15): datos que manda antes del total
  if (!objetivo.length) return { error: 'No hay pedido abierto al que cargarle la entrega. Pasalo a Yanaina.' };

  const s = (v: any) => String(v ?? '').trim();
  // 18/12 (tanda 3): el usuario de TikTok nunca va como nombre de quien recibe (una sola palabra igual al usuario o a un alias).
  const esUsuarioTk = (v: any) => { const t = s(v).replace(/^@/, ''); if (!t || /\s/.test(t)) return false; const f = ctx.clienta?.datos || {}; return [f.nombre, ...(f.alias || [])].some((u: any) => !!normD(u) && normD(u) === normD(t)); };
  const nombreEsUsuario = esUsuarioTk(a?.nombre_retira);
  if (nombreEsUsuario) a = { ...a, nombre_retira: '' };
  const cambiosCli: Record<string, string> = {};
  const extraCli: any = { ultimaEntrega: { tipo, fecha: hoyUY() } }; // 26/11: cómo pidió que le llegue la última vez
  const hint: any = {};
  // 11/11 (Yoan, caso del 11/11): el barrio ya no frena la carga. Si falta o no se reconoce, la cadetería se carga igual con la dirección,
  // queda el aviso "Falta el barrio" en Despacho y Mabel lo pregunta una sola vez; si la clienta contesta, se vuelve a llamar con el barrio.
  let faltaBarrio = false, faltaNombre = false, opBarrio: string[] = [];
  let modoAg: "" | "domicilio" = "";
  let horarioSet: string | null = null, preguntarHorario = false; // 24/11: horario de ESTE envío ('' = sin horario)
  const dic = enDiciembre(hoyUY());
  if (tipo === 'cadeteria') {
    if (!s(a.direccion)) return { error: 'Falta la dirección.' };
    // 9/12 (condiciones de GrisalExpress del 9/12 al 6/1): sin Canelones, con número de puerta (o cómo llegar). Si no cumple, NO se carga.
    if (dic) {
      if (zonaDe(s(a.barrio), s(a.direccion)) === 'canelones') return { error: 'Es en Canelones: la cadetería no llega. No se guardó nada.', no_canelones: true, que_hacer: 'Decile que a Canelones no llegamos con cadetería y ofrecé DAC a su casa, agencia (DAC, Núñez o Correo Uruguayo) o retiro.' };
      const rv = revisarDireccion(s(a.direccion));
      if (!rv.ok && !(a.sin_numero_de_puerta === true && s(a.nota_cadete).length >= 8)) return { error: (rv.dosCalles ? 'Es solo una esquina (dos calles)' : 'Falta el número de puerta') + '. No se guardó nada: la cadetería no acepta direcciones sin número.', falta_numero: true, que_hacer: (rv.dosCalles ? 'Pedile el número de puerta ("¿Me pasás el número de puerta? La cadetería no acepta solo la esquina"). ' : 'Pedile el número de puerta (y el apartamento si tiene). ') + 'Si no tiene número, pedile cómo llegar (frente a qué, color de la casa…) y volvé a llamar con sin_numero_de_puerta=true y eso en nota_cadete.' };
      // 9/12 (caso #40): pidió un horario fuera de la franja de su zona → no se carga hasta que elija (otra dirección, retiro, agencia o insistir).
      const zH = zonaDe(s(a.barrio) || s(ctx.clienta?.datos?.barrio), s(a.direccion));
      if (s(a.horario_envio) && a.confirma_fuera_de_franja !== true && horarioEnFranja(s(a.horario_envio), zH as any) === false) return { error: 'El horario que pide queda fuera de la franja de la cadetería. No se guardó nada.', horario_fuera_de_franja: true, pidio: s(a.horario_envio), franja_de_su_zona: franjaTxt(zH as any), que_hacer: `Explicale que en su zona la cadetería entrega de ${franjaTxt(zH as any)}, sin horario puntual, así que "${s(a.horario_envio)}" no se puede. Ofrecele: otra dirección donde haya alguien en ese horario (casa, trabajo, un familiar), retiro con día y hora coordinados, o agencia. NO digas que se lo dejamos al cadete. Cuando elija, volvé a llamar guardar_entrega con eso. Si insiste en esa misma dirección igual, volvé a llamar con confirma_fuera_de_franja=true.` };
    }
    const barrio = barrioCanon(s(a.barrio));
    if (!barrio) { faltaBarrio = true; opBarrio = s(a.barrio) ? barrioOpciones(s(a.barrio)) : []; }
    cambiosCli.direccion = s(a.direccion); if (barrio) cambiosCli.barrio = barrio;
    if (s(a.nombre_retira)) cambiosCli.nombreEnvio = s(a.nombre_retira);
    // 26/11 (caso #17): la ficha no queda mezclada. La agencia de antes pasa a agenciaAnterior (no se pierde) y se vacía.
    { const f0 = ctx.clienta?.datos || {}; if (s(f0.agencia) || s(f0.ciudad)) { extraCli.agenciaAnterior = { agencia: s(f0.agencia), ciudad: s(f0.ciudad), depto: s(f0.depto), ...(f0.agenciaModo === 'domicilio' ? { agenciaModo: 'domicilio', direccion: s(f0.direccion), refEnvio: s(f0.refEnvio) } : {}) }; cambiosCli.agencia = ''; cambiosCli.ciudad = ''; cambiosCli.depto = ''; cambiosCli.agenciaModo = ''; cambiosCli.refEnvio = ''; } }
    // 24/11 (caso #85): la nota del cadete es solo lo fijo (timbre, portón, apto). Si Mabel reenvía lo que ya está en la ficha
    // (o el horario guardado), no se toca: el horario va aparte y nunca sale solo.
    const fichaC = ctx.clienta?.datos || {}, nc = s(a.nota_cadete);
    if (nc && normD(nc) !== normD(fichaC.notaCadete) && normD(nc) !== normD(fichaC.horarioPref)) cambiosCli.notaCadete = nc;
    if (a.sin_horario === true) { cambiosCli.horarioPref = ''; horarioSet = ''; }
    else if (s(a.horario_envio)) { cambiosCli.horarioPref = s(a.horario_envio).slice(0, 120); horarioSet = cambiosCli.horarioPref; }
    preguntarHorario = !!s(fichaC.horarioPref) && horarioSet === null && !objetivo.some((r) => s(r.datos.horarioEnvio) || r.datos.horarioPreguntado); // se pregunta una sola vez por envío
  } else if (tipo === 'agencia') {
    // 10/12 (tanda 3): departamento deducido de la lista de localidades, "¿cadete o agencia?" solo en Montevideo y DAC a domicilio.
    const fichaV = ctx.clienta?.datos || {};
    const rA = resolverAgencia(a, fichaV);
    if ('error' in rA) return rA;
    a = { ...a, ciudad: rA.ciudad, departamento: rA.depto, direccion: rA.direccion, referencia: rA.referencia };
    modoAg = rA.modo; if (rA.deducido) hint.departamento = rA.depto;
    const mismaCiudad = normD(fichaV.ciudad) === normD(a.ciudad);
    cambiosCli.agencia = s(a.agencia); cambiosCli.ciudad = s(a.ciudad);
    if (s(a.nombre_retira)) cambiosCli.nombreEnvio = s(a.nombre_retira);
    if (s(a.ci)) cambiosCli.ci = s(a.ci);
    // 24/11 (caso del 24/11): si cambia la ciudad, la dirección se reemplaza entera; lo que no venga queda vacío (no se arrastra la de la ficha).
    if (!mismaCiudad) { cambiosCli.depto = ''; cambiosCli.direccion = ''; cambiosCli.barrio = ''; cambiosCli.notaCadete = ''; }
    if (s(a.departamento)) cambiosCli.depto = s(a.departamento);
    // 24/11 (caso esquina 33 y Río Negro): la calle o esquina va en direccion, no solo en la nota.
    if (s(a.direccion)) cambiosCli.direccion = s(a.direccion);
    if (s(a.barrio)) cambiosCli.barrio = s(a.barrio);
    cambiosCli.agenciaModo = modoAg; cambiosCli.refEnvio = modoAg === 'domicilio' ? s(a.referencia).slice(0, 200) : '';
    hint.agencia_habitual = esHabitual(cambiosCli.agencia);
    faltaNombre = !s(a.nombre_retira) && (!s(ctx.clienta?.datos?.nombreEnvio) || esUsuarioTk(ctx.clienta?.datos?.nombreEnvio));
  }
  // 20/11 (Tanda D, D-13): retiro sin pagar, como máximo hasta la fecha de pago del vivo (salvo clientas con la marca de confianza).
  let retiroLejos = '', retiroDiaSig = '';
  if (tipo === 'retiro' && /^\d{4}-\d{2}-\d{2}$/.test(s(a.retiro_fecha)) && !ctx.clienta?.datos?.puedeGuardarSinPagar) {
    const sinPago = objetivo.filter((r) => !pagado(r.datos));
    const tope = sinPago.map((r) => String(lives.get(r.live_id)?.datos?.fechaPagoISO || '')).filter(Boolean).sort().pop() || '';
    // 30/12 (Auditoría, caso agustina.o 29/12): el día siguiente a la fecha de pago, antes de las 17, puede retirar y pagar sin pase.
    const diaSig = tope ? new Date(Date.parse(tope + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10) : '';
    const horaR = s(a.retiro_hora);
    // 30/12 (chats reales #30 del 23/12): "a la noche" o una hora después de las 17 sin retiro_hora tampoco entra en el día siguiente: va al pase.
    const tardeTxt = /noche|despu[eé]s de las? (1[7-9]|2\d)|a las? (1[89]|2[0-3])(?!\d)|(?<!\d)(1[89]|2[0-3]) ?(h|hs|horas)(?![\p{L}])/iu.test(s(a.horario_retiro));
    const tarde = (/^\d{1,2}:\d{2}$/.test(horaR) && horaR.padStart(5, '0') > '17:00') || (!horaR && tardeTxt);
    if (sinPago.length && tope && s(a.retiro_fecha) === diaSig && !tarde) retiroDiaSig = diaSig;
    else if (sinPago.length && tope && s(a.retiro_fecha) > tope) retiroLejos = tope;
  }
  // 20/11 (Tanda D, pregunta 9): pasa de cadetería con el envío transferido a otra entrega: el envío queda como saldo a favor.
  let envioASaldo = 0;
  if (tipo !== 'cadeteria') for (const r of objetivo) { const p0 = r.datos; if (p0.entrega === 'cadeteria' && p0.cobroEnvio === 'pago' && p0.pago) { envioASaldo = tar; break; } }
  const cambio = !!a.con_cambio, tarE = cambio ? Math.round(tar * 1.5) : tar; // 4/11: si el cadete además lleva/retira un cambio, cobra un envío y medio
  // 30/12: pagarle todo al cadete, solo clientas habilitadas en la ficha (pagaTodoCadete). Sigue si ya estaba acordado, salvo cobra_todo=false.
  const habCadete = !!ctx.clienta?.datos?.pagaTodoCadete;
  if (tipo === 'cadeteria' && a.cobra_todo === true && !habCadete) return { no_habilitada: true, que_hacer: 'Esta clienta NO está habilitada para pagarle todo al cadete y no se cargó nada. Decile "Dale bella, lo consulto con el equipo y te confirma 🫶" y pasá con derivar_a_yanaina (pago, con_frase_propia=true) con "Pide pagarle todo a la cadetería: autorizar".' };
  const sinPagarCT = objetivo.filter((r) => !pagado(r.datos));
  const deudaCT = sinPagarCT.reduce((t, r) => t + Math.max(0, calcTotal(r.datos, lives.get(r.live_id)) - parcialDe(r.datos)), 0);
  const cobraTodo = tipo === 'cadeteria' && habCadete && deudaCT > 0 && a.cobra_todo !== false && (a.cobra_todo === true || sinPagarCT.some((r) => r.datos.cadeteCobraTodo));
  const extraCT = extraCobroCadete(cfg), montoCT = cobraTodo ? deudaCT + tarE + extraCT : 0;
  const pedido_x = Math.max(0, Math.min(tarE, Math.round(num(a.envio_transferido))));
  // 21/11 (MAI-01): el envío cuenta como transferido solo si sobra en un pago ya registrado (lo de más del pago, o lo que ya se le había asignado al envío).
  // Sin pago registrado, o si el pago vino justo, el cadete cobra la tarifa: decirlo no alcanza.
  let x = 0, pagoEnvio: any = null;
  if (tipo === 'cadeteria' && pedido_x > 0) {
    const ids = [...new Set(objetivo.map((r) => r.datos.pago?.id).filter(Boolean))];
    if (ids.length) {
      const { data: gs } = await sb.from('pagos').select('*').in('id', ids).eq('borrado', false);
      const disp = (g: any) => Math.max(0, num(g.datos?.ajuste)) + Math.max(0, num(g.datos?.envio));
      pagoEnvio = (gs || []).sort((u: any, v: any) => disp(v) - disp(u))[0] || null;
      if (pagoEnvio) x = Math.min(pedido_x, disp(pagoEnvio));
    }
  }
  // 18/12 (Yoan, tanda 4): eligió cadetería sin decir nada del envío y a su pago le sobró menos que la tarifa (quedó a favor): se le ofrece usarlo
  let sobraChico = 0;
  if (tipo === 'cadeteria' && pedido_x === 0 && s(a.envio_transferido) === '') {
    const ids0 = [...new Set(objetivo.filter((r) => r.datos.cobroEnvio !== 'pago').map((r) => r.datos.pago?.id).filter(Boolean))];
    if (ids0.length) {
      const { data: gs0 } = await sb.from('pagos').select('datos').in('id', ids0).eq('borrado', false);
      sobraChico = Math.max(0, ...(gs0 || []).map((g: any) => Math.min(num(g.datos?.aFavor), num(g.datos?.ajuste))));
      if (!(sobraChico > 0 && sobraChico < tarE && num(ctx.clienta?.datos?.saldoFavor) + pendTotal(ctx.clienta) >= sobraChico)) sobraChico = 0;
    }
  }
  // 09/12 (Parte B): lo que ya pagó aparte por el envío (registrado por marcar_pagado) cuenta como transferido
  const xa = tipo === 'cadeteria' ? Math.max(0, ...objetivo.map((r) => Math.round(num(r.datos.pagoEnvio?.envio)))) : 0;
  const envioNoFigura = tipo === 'cadeteria' && pedido_x > Math.max(x, xa);
  let pedirBarrio = false;
  const vaATransferir = envioNoFigura && x === 0 && xa === 0;
  // "lo transfiero" con el pedido todavía sin pagar: lo transfiere junto con el total
  const sinPagarObj = objetivo.filter((r) => !pagado(r.datos)), totalSinPagar = sinPagarObj.reduce((t, r) => t + calcTotal(r.datos, lives.get(r.live_id)), 0);
  // 09/12 (Parte B, caso #40): el barrio se pregunta UNA sola vez por pedido (barrioPreguntado). Si no lo sabe (barrio_desconocido), no se pregunta más.
  // Excepción: si contestó un barrio que da varias opciones, se le pregunta una vez cuál es (barrioOpciones).
  const desconocido = a.barrio_desconocido === true;
  const yaPreguntado = objetivo.some((r) => r.datos.barrioPreguntado);
  const yaOpciones = objetivo.some((r) => r.datos.barrioOpciones);
  const ahoraB = new Date().toISOString();
  await conReintento(async () => {
    {
      const { data } = await sb.from('clientas').select('*').eq('id', ctx.clienta.id).single();
      if (tipo === 'cadeteria' && !cambiosCli.barrio) {
        // Sin barrio nuevo: si es la misma dirección de la ficha y ya tenía barrio, vale ese; si es otra dirección, el barrio viejo no corresponde
        const guardada = (Array.isArray(data.datos.direcciones) ? data.datos.direcciones : []).find((x: any) => normD(x.direccion) === normD(cambiosCli.direccion));
        const conocido = (normD(data.datos.direccion) === normD(cambiosCli.direccion) && s(data.datos.barrio)) || s(guardada?.barrio);
        if (conocido) { cambiosCli.barrio = conocido; faltaBarrio = false; } else cambiosCli.barrio = '';
      }
      pedirBarrio = faltaBarrio && !desconocido && (!yaPreguntado || (opBarrio.length > 0 && !!s(a.barrio) && !yaOpciones));
      const extra: any = tipo === 'cadeteria' ? { direcciones: sumarDireccion(data.datos, cambiosCli.direccion, cambiosCli.barrio, s(a.etiqueta).toLowerCase()) } : {};
      await guardarClienta(data, { ...data.datos, ...cambiosCli, ...extraCli, ...extra });
    }
    for (const r of objetivo) {
      const { data } = await sb.from('pedidos').select('*').eq('id', r.id).single();
      const p = JSON.parse(JSON.stringify(data.datos));
      const entregaAntes = String(p.entrega || '');
      if (['retiro', 'cadeteria', 'agencia'].includes(entregaAntes) && entregaAntes !== tipo) limpiarEntregaAnterior(p, entregaAntes);
      if (entregaAntes !== tipo) { p.entregaDesde = new Date().toISOString(); if (tipo === 'cadeteria') cargoCadeteAhora = true; } // 29/12: cuándo quedó cargada esta entrega
      p.entrega = tipo;
      if (s(a.nota_interna) && !String(p.notas || '').includes(s(a.nota_interna))) { const n = '📦 ' + s(a.nota_interna).slice(0, 150); p.notas = p.notas ? String(p.notas) + '\n' + n : n; marcarNotaMabel(p, n); }
      if (tipo === 'retiro') { if (!pagado(p)) p.pagaAlRetirar = true; else delete p.pagaAlRetirar; if (s(a.horario_retiro)) { const f = s(a.retiro_fecha), hh = s(a.retiro_hora).match(/^(\d{1,2}):(\d{2})$/); p.retiroCuando = { texto: s(a.horario_retiro).slice(0, 80), ...(/^\d{4}-\d{2}-\d{2}$/.test(f) ? { fecha: f } : {}), ...(hh && +hh[1] < 24 && +hh[2] < 60 ? { hora: hh[1].padStart(2, '0') + ':' + hh[2] } : {}) }; if (!p.retiroCuando.fecha) delete p.retiroCuando.hora; } if (s(a.horario_retiro)) { const n = '🕒 Pasa a retirar: ' + s(a.horario_retiro).slice(0, 80) + ' (le dijo a Mabel)'; p.notas = p.notas ? String(p.notas).replace(/🕒 Pasa a retirar:[^\n]*/, '').trim() + (String(p.notas).replace(/🕒 Pasa a retirar:[^\n]*/, '').trim() ? '\n' : '') + n : n; marcarNotaMabel(p, n); } }
      else { delete p.pagaAlRetirar; delete p.retiroCuando; }
      if (salenDeGuardado.has(r.id) && p.estado === 'guardado') {
        p.estado = 'listo'; p.fechas = p.fechas || {}; p.fechas.listo = hoyUY(); delete p.esperaPedido;
        p.salioDeGuardado = { ts: new Date().toISOString(), como: tipo, por: 'Mabel' };
        notaMas(p, `↩️ Sale de guardado: eligió ${tipo === 'cadeteria' ? 'cadetería' : 'agencia'} (le dijo a Mabel)`); marcarNotaMabel(p, `↩️ Sale de guardado: eligió ${tipo === 'cadeteria' ? 'cadetería' : 'agencia'} (le dijo a Mabel)`);
      }
      // 10/12 (retiros): no vino a retirar y ahora dice qué día pasa (o elige envío) → sale de Guardado
      if (p.estado === 'guardado' && p.noVino && (tipo !== 'retiro' || p.retiroCuando?.fecha)) {
        p.estado = ['pendiente', 'listo'].includes(p.noVino.estadoAntes) ? p.noVino.estadoAntes : 'pendiente';
        p.noVinoAntes = [...(Array.isArray(p.noVinoAntes) ? p.noVinoAntes : []), { ...p.noVino, volvio: new Date().toISOString(), como: tipo }].slice(-5); delete p.noVino;
        const n = tipo === 'retiro' ? `↩️ Vuelve a retiro: ${String(p.retiroCuando.texto || p.retiroCuando.fecha)} (le dijo a Mabel)` : `↩️ Sale de guardado: eligió ${tipo === 'cadeteria' ? 'cadetería' : 'agencia'} (le dijo a Mabel)`;
        p.notas = p.notas ? String(p.notas) + '\n' + n : n; marcarNotaMabel(p, n);
      }
      if (tipo !== 'cadeteria' && envioASaldo) { delete p.cobroEnvio; delete p.cobroMonto; if (p.pago) p.pago.conEnvio = false; }
      if (tipo !== 'cadeteria') soltarCobraTodo(p); // 30/12
      { // aviso de Despacho por el barrio: se pone si falta y se saca cuando se completa o cambia la entrega
        const partes = String(p.avisoDespacho || '').split(' · ').map((t: string) => t.trim()).filter((t: string) => t && t !== AVISO_BARRIO && t !== AVISO_NOMBRE && !(t === AVISO_TRANSFIERE && (tipo !== 'cadeteria' || xa > 0 || x > 0 || (s(a.envio_transferido) !== '' && pedido_x === 0))));
        if (tipo === 'cadeteria' && vaATransferir && !partes.includes(AVISO_TRANSFIERE)) partes.push(AVISO_TRANSFIERE);
        if (tipo === 'cadeteria' && faltaBarrio) partes.unshift(AVISO_BARRIO);
        if (tipo === 'cadeteria' && faltaBarrio) { p.barrioPreguntado = p.barrioPreguntado || ahoraB; if (desconocido) p.barrioDesconocido = true; if (opBarrio.length && s(a.barrio)) p.barrioOpciones = p.barrioOpciones || ahoraB; }
        else { delete p.barrioPreguntado; delete p.barrioOpciones; delete p.barrioDesconocido; }
        if (tipo === 'agencia' && faltaNombre) partes.unshift(AVISO_NOMBRE);
        for (let k = partes.length - 1; k >= 0; k--) if (partes[k].startsWith(AVISO_FRANJA)) partes.splice(k, 1); // 9/12: se rehace en cada guardado
        if (tipo === 'cadeteria' && dic && a.confirma_fuera_de_franja === true && horarioSet) partes.push((AVISO_FRANJA + horarioSet).slice(0, 90));
        const av = partes.join(' · ').slice(0, 200); if (av) p.avisoDespacho = av; else delete p.avisoDespacho;
      }
      if (tipo !== 'cadeteria' || horarioSet === '') delete p.horarioEnvio; else if (horarioSet) p.horarioEnvio = horarioSet;
      if (preguntarHorario && !pedirBarrio) p.horarioPreguntado = true; else if (tipo !== 'cadeteria') delete p.horarioPreguntado;
      if (tipo === 'cadeteria') {
        p.tipoEnvio = p.tipoEnvio || 'comun';
        const xp = Math.max(x, xa);
        if (xp >= tarE) { p.cobroEnvio = 'pago'; p.cobroMonto = 0; } else if (xp > 0 || cambio) { p.cobroEnvio = 'monto'; p.cobroMonto = tarE - xp; } else { p.cobroEnvio = 'cobrar'; p.cobroMonto = 0; }
        // 30/12: cobra todo → el mismo monto en todos los pedidos del viaje (la app toma el mayor) y aviso de Despacho
        if (cobraTodo) {
          p.cobroEnvio = 'monto'; p.cobroMonto = montoCT;
          p.cadeteCobraTodo = { ts: p.cadeteCobraTodo?.ts || new Date().toISOString(), monto: montoCT, pedido: deudaCT, envio: tarE, extra: extraCT, por: 'Mabel', ...(Math.max(x, xa) > 0 ? { envioPagado: Math.min(tarE, Math.max(x, xa)) } : {}) };
          const partes = String(p.avisoDespacho || '').split(' · ').map((t: string) => t.trim()).filter((t: string) => t && !t.startsWith(AVISO_COBRA_TODO));
          partes.unshift(AVISO_COBRA_TODO + ' $' + montoCT + ' (pedido $' + deudaCT + ' + envío $' + tarE + ' + cobro $' + extraCT + ')');
          p.avisoDespacho = partes.join(' · ').slice(0, 200);
        } else if (p.cadeteCobraTodo) { const keep = { cobroEnvio: p.cobroEnvio, cobroMonto: p.cobroMonto }; soltarCobraTodo(p); p.cobroEnvio = keep.cobroEnvio; p.cobroMonto = keep.cobroMonto; }
        if (cambio) { const n = '🔄 Con cambio: el cadete cobra un envío y medio ($' + tarE + ')'; if (!String(p.notas || '').includes('Con cambio')) { p.notas = p.notas ? String(p.notas) + '\n' + n : n; marcarNotaMabel(p, n); } }
        if (p.pago && x > 0) p.pago.conEnvio = x >= tarE;
      }
      if (dic && tipo === 'cadeteria') p.franjaDicha = hoyUY(); // 11/12: la franja se dice una sola vez
      await guardarPedido(data, p);
      // El envío ya transferido va a la fila de pago más nueva del pedido (misma convención que la app: envio, ajuste)
      if (tipo === 'cadeteria' && x > 0 && pagoEnvio && p.pago?.id === pagoEnvio.id) {
        const { data: g } = await sb.from('pagos').select('*').eq('id', pagoEnvio.id).single();
        const prev = Math.max(0, num(g?.datos?.envio)), aj = num(g?.datos?.ajuste);
        if (g && aj + prev >= x && prev !== x) {
          const d: any = { ...g.datos, envio: x, ajuste: aj + prev - x, esperado: num(g.datos.esperado) - prev + x };
          // 15/12 (Yoan, caso del pedido #37): si esa plata se había cargado como saldo a favor, se descuenta del saldo (si no, queda contada dos veces)
          const af = Math.max(0, num(g.datos.aFavor)), baja = Math.min(af, x - prev);
          if (baja > 0) { d.aFavor = af - baja; const bp = await bajarSaldoPend(ctx, g.id, baja); if (baja - bp > 0) await restarSaldo(ctx, baja - bp); }
          await sb.from('pagos').update({ datos: d, actualizado: new Date().toISOString() }).eq('id', g.id);
        }
      }
    }
  });
  // 30/12: el monto final sale del cálculo de cero sobre todo el viaje de la clienta (también los pedidos que no estaban en esta entrega)
  let montoFin = montoCT, pedFin = deudaCT, envFin = tarE, exFin = extraCT;
  if (ctx.clienta?.id && (cobraTodo || objetivo.some((r) => r.datos?.cadeteCobraTodo))) { const m = await recalcCobraTodo(ctx.clienta.id); if (cobraTodo && m?.monto) { montoFin = m.monto; pedFin = m.pedido; envFin = m.envio; exFin = m.extra; } }
  const cadete = tipo === 'cadeteria' ? (Math.max(x, xa) >= tarE ? 0 : tarE - Math.max(x, xa)) : null;
  // 9/12: del 9/12 al 6/1 no se dice "te manda un WhatsApp para confirmar": se dice la franja de la zona (sin horario puntual).
  const zonaC = tipo === 'cadeteria' ? zonaDe(s(a.barrio) || s(ctx.clienta?.datos?.barrio), s(a.direccion)) : '';
  // 11/12: "Sale mañana jueves 11/12 y la cadetería entrega de 17 a 22 hs…" (día de salida solo si ya está pago y el día es seguro).
  const pagosF = objetivo.map((r) => r.datos).filter((p: any) => pagado(p) && p.pago?.fecha).map((p: any) => String(p.pago.fecha)).sort();
  // 11/12: lo que sale de Guardado (o un pago viejo) sale con el próximo corte desde ahora, no desde la fecha del pago.
  // 29/12: si la cadetería se cargó recién (después del pago), la salida cuenta desde ahora.
  // 30/12: cobra todo (sin pago): sale con el corte de las 20 contado desde ahora, cuando quedó acordado.
  let salC: any = cobraTodo ? salidaPrevista('cadeteria', '', new Date().toISOString(), cfg) : tipo === 'cadeteria' && pagosF.length === objetivo.length && pagosF.length ? salidaPrevista('cadeteria', '', salenDeGuardado.size || cargoCadeteAhora ? new Date().toISOString() : pagosF[pagosF.length - 1], cfg) : null;
  if (salC?.iso && salC.iso < hoyUY()) salC = salidaPrevista('cadeteria', '', new Date().toISOString(), cfg);
  const saleTxt = saleCuandoTxt(salC);
  // 30/12 (prueba): pagó pedido + $210 antes de elegir Correo a domicilio: lo que quedó a favor es el envío (no se le piden otra vez).
  let correoDeSobra = 0;
  if (tipo === 'agencia' && modoAg === 'domicilio' && /correo/i.test(s(a.agencia))) {
    const pendC = objetivo.filter((r: any) => pagado(r.datos) && !r.datos.envioCorreoPago && r.datos.pago?.id);
    const idsC = [...new Set(pendC.map((r: any) => r.datos.pago.id))];
    if (idsC.length) {
      const { data: gsC } = await sb.from('pagos').select('*').in('id', idsC).eq('borrado', false);
      const gC: any = (gsC || []).find((g: any) => num(g.datos?.aFavor) >= CORREO_DOM - 2 && num(g.datos?.aFavor) - CORREO_DOM <= 30);
      if (gC) {
        const baja = num(gC.datos.aFavor);
        const bp = await bajarSaldoPend(ctx, gC.id, baja); if (baja - bp > 0) await restarSaldo(ctx, baja - bp);
        await sb.from('pagos').update({ datos: { ...gC.datos, aFavor: 0, envio: num(gC.datos.envio) + CORREO_DOM, envioCorreo: CORREO_DOM }, actualizado: new Date().toISOString() }).eq('id', gC.id);
        for (const r0 of pendC.filter((r: any) => r.datos.pago.id === gC.id)) {
          const { data: rr } = await sb.from('pedidos').select('*').eq('id', r0.id).single(); if (!rr) continue;
          const pp = JSON.parse(JSON.stringify(rr.datos)); pp.envioCorreoPago = CORREO_DOM;
          const n0 = '📮 Correo a domicilio: envío pago ($' + CORREO_DOM + ')'; pp.avisoDespacho = String(pp.avisoDespacho || '').includes('Correo a domicilio') ? pp.avisoDespacho : (pp.avisoDespacho ? n0 + ' · ' + pp.avisoDespacho : n0).slice(0, 200);
          await guardarPedido(rr, pp); r0.datos.envioCorreoPago = CORREO_DOM;
        }
        correoDeSobra = CORREO_DOM;
      }
    }
  }
  const frC = dic && tipo === 'cadeteria' ? (saleTxt ? 'Sale ' + saleTxt + ' y la cadetería' : 'La cadetería') + ' entrega de ' + franjaTxt(zonaC as any, (salC as any)?.iso || '') + ', sin horario puntual: fijate que haya alguien para recibir 🚚' : 'Fijate que haya alguien para recibir 🚚';
  const telMal = dic && tipo === 'cadeteria' && !telValido(ctx.clienta?.datos?.tel);
  if (envioASaldo) {
    await anotarSaldoPend(ctx, envioASaldo, `Pasó de cadetería (envío ya transferido) a ${tipo}: los $${envioASaldo} del envío`);
  }
  if (retiroLejos) {
    const d = await derivar(ctx, `Quiere retirar y pagar el ${s(a.retiro_fecha)}, después del plazo de pago (${retiroLejos}): autorizar`, 'pago');
    return { ...d, entrega_guardada: true, que_hacer: 'El retiro quedó anotado, pero pagar después del plazo lo autoriza Yanaina: no le confirmes la fecha. Decile solo mensaje_para_la_clienta.' };
  }
  return {
    ...(envioASaldo ? { envio_a_saldo: envioASaldo, que_hacer_saldo: `Decile que los $${envioASaldo} del envío que transfirió le quedan como saldo a favor para la próxima compra.` } : {}),
    ok: true, tipo, pedidos: objetivo.map((r) => r.datos.num), ...hint, ...(nombreEsUsuario ? { nombre_es_usuario: 'Eso es su usuario de TikTok, no un nombre: no lo uses como nombre de quien recibe.' } : {}),
    ...(salenDeGuardado.size ? { salen_de_guardado: objetivo.filter((r) => salenDeGuardado.has(r.id)).map((r) => r.datos.num) } : {}),
    ...(retenidos.length ? { siguen_guardados: retenidos.map(({ r }) => r.datos.num), que_hacer_guardados: 'Esos pedidos siguen guardados esperando a propósito (a otro pedido o al próximo vivo): NO le digas que salen; si pregunta, "lo reviso con el equipo y te confirmo". El equipo ya quedó avisado.' } : {}),
    ...(cadete !== null ? { el_cadete_cobra: cobraTodo ? montoFin : cadete } : {}),
    ...(cobraTodo ? { cobra_todo: { total: montoFin, pedido: pedFin, envio: envFin, cobro: exFin }, que_hacer_cobro: `Queda acordado: le paga TODO al cadete al recibir, $${montoFin} (pedido $${pedFin}${envFin ? ' + envío $' + envFin : ' (el envío ya está pago)'} + $${exFin} del cobro). Decile el total con ese desglose después del mensaje_de_cierre, y cómo pagarle: efectivo justo o transferencia, mostrándosela al cadete. NO le pidas comprobante, no le recuerdes plazo de pago y no la pases a Yanaina.` } : {}),
    ...(sobraChico ? { sobra_del_pago: sobraChico, que_hacer_sobra: `De su pago le sobraron $${sobraChico}. Ofrecele usarlos para la cadetería y pagar solo $${tarE - sobraChico} del envío. Si dice que sí, volvé a guardar la entrega igual pero con envio_transferido=${sobraChico}. Si no, le quedan a favor.` } : {}),
    ...(envioNoFigura && !cobraTodo ? { envio_no_figura_en_el_pago: true, que_hacer_envio: vaATransferir && sinPagarObj.length ? `Va a transferir el envío junto con el pedido: queda pendiente de transferencia. NO le digas que el cadete cobra. Decile que transfiera $${totalSinPagar + (cadete || 0)} en total (pedido + envío) y que mande el comprobante.` : !vaATransferir ? `En lo que ya pagó hay solo $${Math.max(x, xa)} para el envío: el cadete cobra $${cadete}. Decile cuánto le cobra el cadete, sin discutir.` : `Dijo que el envío lo transfiere y todavía no llegó ese comprobante: queda pendiente de transferencia. NO le digas que el cadete cobra. Decile "Dale bella, cuando transfieras los $${cadete} mandame el comprobante" (si dice que ya lo transfirió, pedile la captura). Cuando llegue el comprobante, registralo con marcar_pagado: queda pago el envío. No la pases a Yanaina.` } : {}),
    ...(tipo === 'retiro' ? { paga_al_retirar: objetivo.some((r) => !pagado(r.datos)) } : {}),
    ...(retiroDiaSig ? { retiro_dia_siguiente_al_plazo: true, que_hacer_retiro: 'Retira y paga el día siguiente a la fecha de pago: está bien, sin pase. Decile "Dale bella, tenés tiempo hasta las 17 para pasar" y contestale lo que haya preguntado (en el local hay POS: efectivo, débito o crédito). Si después dice que va más tarde de las 17, pasá al equipo.' } : {}),
    ...(telMal ? { telefono_dudoso: true, que_hacer_telefono: 'El teléfono de la ficha no parece un celular válido y la cadetería lo necesita: preguntale a qué celular la llama el cadete y pasá a Yanaina (entrega) con el número.' } : {}),
    ...(dic && tipo === 'cadeteria' ? { franja_de_la_zona: franjaTxt(zonaC as any) } : {}),
    ...(tipo === 'cadeteria' && faltaBarrio && !pedirBarrio ? { falta_barrio: true, barrio_ya_preguntado: true, que_hacer: 'La cadetería YA quedó cargada y sale igual sin barrio (el equipo lo completa). ' + (desconocido || objetivo.some((r) => r.datos.barrioDesconocido) ? 'Dijo que no sabe el barrio' : 'Ya se le preguntó el barrio') + ': NO lo vuelvas a pedir ni lo menciones. Usá el mensaje_de_cierre tal cual.' } : {}),
    ...(tipo === 'cadeteria' && pedirBarrio ? { falta_barrio: true, ...(opBarrio.length ? { opciones: opBarrio } : {}), que_hacer: 'La cadetería YA quedó cargada con la dirección y sale igual. ' + (opBarrio.length ? 'El barrio no es exacto: preguntale cuál de estas opciones es (sin decir que es una lista).' : s(a.barrio) ? 'Ese barrio no está en la lista de GrisalExpress: preguntáselo una vez más (puede estar mal escrito).' : 'Preguntale el barrio.') + ' Una sola vez y en el mismo mensaje del cierre. Si lo contesta, volvé a llamar guardar_entrega con la misma dirección y el barrio. Si no contesta, no insistas ni lo repitas en otro mensaje: el equipo lo completa.' } : {}),
    ...(tipo === 'cadeteria' && !pedirBarrio && preguntarHorario ? { horario_guardado: s(ctx.clienta?.datos?.horarioPref), que_hacer_horario: 'Tiene un horario guardado de otra vez, pero NO va en este envío hasta que lo confirme. Preguntáselo una vez con mensaje_de_cierre. Si lo confirma o da otro, volvé a llamar guardar_entrega con horario_envio; si dice que no hay restricción, con sin_horario=true. Si no contesta eso, no insistas: sale sin horario.' } : {}),
    ...(tipo === 'agencia' && faltaNombre ? { falta_nombre: true, que_hacer: 'La agencia YA quedó cargada. Falta el nombre y apellido de quien retira en la agencia (va en la etiqueta): preguntáselo una vez, en este mismo mensaje. Cuando lo diga, volvé a llamar guardar_entrega con nombre_retira.' } : {}),
    ...(tipo === 'agencia' && !faltaNombre && !s(a.nombre_retira) ? { nombre_guardado: s(ctx.clienta?.datos?.nombreEnvio), que_hacer: 'Se usó el nombre guardado: preguntale solo si lo mandamos a ese nombre (mensaje_de_cierre), sin cerrar todavía. Cuando lo confirme o dé otro, volvé a llamar guardar_entrega con nombre_retira y usá el mensaje_de_cierre que devuelva.' } : {}),
    mensaje_de_cierre: tipo === 'agencia' && !faltaNombre && !s(a.nombre_retira) ? `Listo, anotado. ¿Lo mandamos a nombre de ${s(ctx.clienta?.datos?.nombreEnvio)} como la otra vez?` : tipo === 'agencia' && faltaNombre ? (modoAg === 'domicilio' ? 'Listo, anotado. ¿A nombre de quién lo mandamos? Pasame nombre y apellido de quien lo recibe en tu casa.' : 'Listo, anotado. ¿A nombre de quién lo mandamos? Pasame nombre y apellido de quien lo retira en la agencia.') : tipo === 'agencia' && modoAg === 'domicilio' ? `Listo bella, queda por ${/correo/i.test(s(a.agencia)) ? 'Correo' : 'DAC'} a tu casa en ${s(a.ciudad)}${normD(a.departamento) !== normD(a.ciudad) ? ', ' + s(a.departamento) : ''}, a nombre de ${s(a.nombre_retira)}. Cuando salga te mandamos la foto del comprobante de envío.` : tipo === 'cadeteria' && pedirBarrio ? 'Listo, ya lo tenemos anotado. ¿Me pasás el barrio así queda completo? ' + frC : tipo === 'cadeteria' && preguntarHorario ? `Listo, ya lo tenemos anotado. La otra vez nos dijiste "${s(ctx.clienta?.datos?.horarioPref)}", ¿sigue igual para este envío?` : tipo === 'cadeteria' && horarioSet && dic && a.confirma_fuera_de_franja === true ? 'Listo, queda en esa dirección. Acordate que la cadetería entrega de ' + franjaTxt(zonaC as any) + ', sin horario puntual: si no hay nadie, el cadete te llama o te escribe 🚚' : tipo === 'cadeteria' && horarioSet ? 'Listo bella, lo anoto para el envío. ' + frC : tipo === 'cadeteria' ? 'Listo bella, ya lo tenemos anotado. ' + frC : tipo === 'agencia' ? 'Listo, anotado. Cuando salga te mandamos la foto del comprobante de envío.' : 'Listo, anotado. ¡Te esperamos!',
    // 30/12: Correo a domicilio sale con el envío pago desde acá; hasta que transfiera los $210 no se da el cierre
    // 30/12 (prueba): en Correo a domicilio sin el envío pago, el mensaje armado es UNO solo: el pedido de los $210 (el cierre va cuando transfiera).
    ...(tipo === 'agencia' && modoAg === 'domicilio' && /correo/i.test(s(a.agencia)) && !objetivo.every((r: any) => r.datos?.envioCorreoPago) ? { correo_prepago: CORREO_DOM,
      mensaje_de_cierre: 'Bella, por Correo a domicilio el envío tiene que salir pago desde acá: son $' + CORREO_DOM + ' que nos transferís antes de mandarlo 🫶',
      que_decir_correo: 'Decí solo el mensaje_de_cierre (pide los $' + CORREO_DOM + '): el cierre de la entrega va cuando llegue esa transferencia. Si dice que no, guardá la entrega en la agencia de Correo de su ciudad (sin domicilio).' } : {}),
    ...(correoDeSobra ? { envio_correo_ya_pago: true, mensaje_de_cierre: 'Listo bella, los $' + CORREO_DOM + ' que te sobraron son el envío por Correo a domicilio: ya quedó todo pago 🫶' } : {}),
  };
}

// ─── dejar_aviso_despacho (7/11) ──────────────────────────────
// Un aviso corto para quien cierra el paquete en Despacho ("tiene paquete de Yharol, enviar junto"). Va en los pedidos abiertos de la clienta
// y la app lo muestra arriba mientras el pedido no salió; cuando sale, se olvida con el pedido.
export async function dejarAvisoDespacho(ctx: Ctx, a: any) {
  if (!ctx.clienta) return { error: 'No hay ficha de clienta para este número.' };
  const texto = String(a?.texto ?? '').trim().slice(0, 120);
  if (!texto) return { error: 'Falta el texto del aviso.' };
  const { filas } = await abiertos(ctx);
  const objetivo = filas.filter((r) => ['pendiente', 'listo', 'guardado'].includes(r.datos.estado));
  if (!objetivo.length) return { ok: false, error: 'No hay pedido abierto para dejarle el aviso.' };
  await conReintento(async () => {
    for (const r of objetivo) {
      const { data } = await sb.from('pedidos').select('*').eq('id', r.id).single();
      const p = JSON.parse(JSON.stringify(data.datos));
      const previo = String(p.avisoDespacho || '').trim();
      if (previo.toLowerCase().includes(texto.toLowerCase())) continue;
      p.avisoDespacho = (previo ? previo + ' · ' : '') + texto;
      if (p.avisoDespacho.length > 200) p.avisoDespacho = p.avisoDespacho.slice(0, 200);
      p.avisosMabel = [...(Array.isArray(p.avisosMabel) ? p.avisosMabel : []), texto].slice(-10); // 09/12: para sacarlo si cambia la entrega
      await guardarPedido(data, p);
    }
  });
  return { ok: true, pedidos: objetivo.map((r) => r.datos.num) };
}

// ─── vincular_pedido (4/11) ───────────────────────────────────
// La clienta escribe desde un número que no está en ningún pedido ("soy Ale, te pedí una remera", "confirmo el pedido 34").
// Busca en los lives de hoy y ayer un pedido sin teléfono que coincida con el número de pedido y/o el nombre (TikTok),
// y le pone este teléfono. Si el pedido que coincide ya tiene OTRO teléfono, no lo toca y avisa a Yanaina.
const EMOJI_PAL: Record<string, string> = { '🦋': 'mariposa', '🌸': 'flor', '🌺': 'flor', '🌷': 'flor', '🌹': 'rosa', '❤': 'corazon', '❤️': 'corazon', '💖': 'corazon', '💕': 'corazon', '⭐': 'estrella', '🌟': 'estrella', '✨': 'brillo', '🌙': 'luna', '☀️': 'sol', '🌞': 'sol', '🐱': 'gato', '🐶': 'perro', '🦄': 'unicornio', '👑': 'reina', '🍒': 'cereza', '🍓': 'frutilla', '🐝': 'abeja', '🌻': 'girasol', '🐼': 'panda', '🦁': 'leon' };
const VACIAS = new Set(['la', 'el', 'los', 'las', 'de', 'del', 'soy', 'usuario', 'usuaria', 'user', 'un', 'una', 'que', 'te', 'mi', 'tiktok', 'con']);
// Normaliza nombres de TikTok: emojis a palabra, sin tildes, como suena (z=s, v=b, ll=y, sin h), sin letras repetidas, sin palabras vacías
const normN = (v: any) => {
  let s = String(v || '');
  for (const [e, w] of Object.entries(EMOJI_PAL)) s = s.split(e).join(' ' + w + ' ');
  s = s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ');
  s = s.replace(/z/g, 's').replace(/c([ei])/g, 's$1').replace(/v/g, 'b').replace(/ll/g, 'y').replace(/qu/g, 'k').replace(/c/g, 'k').replace(/h/g, '').replace(/([a-z])\1+/g, '$1');
  return s.split(/\s+/).filter((w) => w && !VACIAS.has(w)).join(' ').trim();
};
function edRatio(sa: string, sb2: string) {
  const m = sa.length, n = sb2.length; if (!m || !n) return 0;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (sa[i - 1] === sb2[j - 1] ? 0 : 1));
  return 1 - d[m][n] / Math.max(m, n);
}
function parecido(a: string, b: string) {
  a = normN(a); b = normN(b); if (!a || !b) return 0;
  if (a === b) return 1;
  const sa = a.replace(/ /g, ''), sb2 = b.replace(/ /g, '');
  if (sa.length >= 4 && sb2.length >= 4 && (sa.includes(sb2) || sb2.includes(sa))) return 0.9;
  const ta = a.split(' ').filter((x) => x.length >= 4), tb = b.split(' ').filter((x) => x.length >= 4);
  let mejor = edRatio(sa, sb2);
  for (const x of ta) for (const y of tb) { const r = x === y ? 0.9 : edRatio(x, y) * 0.95; if (r > mejor) mejor = r; }
  return mejor;
}
// Si no aparece y hoy hay vivo, puede que el pedido todavía no esté cargado: queda en espera y el repaso (cada 5 min) lo vuelve a buscar.
// 20/11 (D-7): una sola secuencia para el pedido que no aparece.
export const CORREO_DOM = 210; // 16/12 (Yoan): Correo Uruguayo a domicilio, el envío sale pago desde acá
const NO_ENC = 'No aparece. Si todavía no le preguntaste el usuario de TikTok o el número de pedido, preguntáselo una vez con esta frase: "Si es para confirmar tu pedido, dejame tu usuario de TikTok así lo encuentro 🫶". Si ya lo dijo, pasá a Yanaina (pedido) con lo que dijo.';
// 11/12 (vivo del 10/12): la hora en que se cargó un pedido sale de su id (p + Date.now() en base 36, como uid de la app).
// En el banco, datos.creadoTs manda.
export const creadoPedido = (r: any) => { const t = Date.parse(String(r?.datos?.creadoTs || '')); if (Number.isFinite(t)) return t; const n = parseInt(String(r?.id || '').slice(1, 9), 36); return n > 1.5e12 && n < 4e12 ? n : 0; };
// Nombres que pone TikTok cuando no hay usuario: "usuario no encontrado", "usuario de TikTok". No se buscan por parecido.
const sinTildes = (v: any) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
export const nombreGenerico = (v: any) => { const t = sinTildes(v); return !!t && /^(usuari[oa]|user)( de)?( tik ?tok)?( no encontrad[oa])?( de)?( tik ?tok)?$/.test(t); };
// 11/12: "¿hay un vivo en curso o terminó hace menos de 3 horas?" → fecha del vivo, o null. Terminó = el botón ya se apagó y el último
// pedido del live actual (Config liveActualId, de hoy o ayer, no 'ventas') se cargó hace menos de 3 h.
export async function vivoReciente(ctx?: Ctx | null, cfg?: Record<string, any>): Promise<string | null> {
  const enCurso = await vivoEnCurso(ctx, cfg); if (enCurso) return enCurso;
  const pv = pruebaDe('vivoRecientePrueba'); if (pv !== undefined) return pv ? hoyUY() : null;
  if (pruebaDe('vivoPrueba') === false) return null;
  const c = cfg || await leerConfig(), id = String(c.liveActualId || ''); if (!id) return null;
  const { data: lv } = await sb.from('lives').select('datos').eq('id', id).eq('borrado', false).maybeSingle();
  const f = String(lv?.datos?.fecha || ''), ayer = new Date(Date.now() - 36 * 3600e3).toISOString().slice(0, 10);
  if (!f || f < ayer || lv?.datos?.tipo === 'ventas') return null;
  const { data: ps } = await sb.from('pedidos').select('id,datos').eq('live_id', id).eq('borrado', false);
  const ult = Math.max(0, ...(ps || []).map(creadoPedido));
  return ult && Date.now() - ult < 3 * 3600e3 ? f : null;
}
// 11/12: el nombre que da la clienta al presentarse ("Hola chicas, soy Paula" → "Paula"; "Soy Luciana de tiktok" → "Luciana").
// Sin "soy", solo un mensaje corto que parece un nombre (1 a 3 palabras, sin pregunta). null si no se presenta.
const SALUDO_RE = /^(hola+s?|holis|holi|buen[oa]s (tardes|noches|dias)|buen[oa]s?|buen dia|que tal|como (estan|andan|va)|chic[oa]s|bell[ao]s?|hermos[ao]s?|amig[ao]s|gente|emma|mabel|perdon|disculpa(n|me)?|y)\b[\s,.!¡:;-]*/;
// 27/12 (caso del vivo 27/12): 'soy clienta' no es un nombre
const NO_NOMBRE = new Set(['clienta', 'cliente', 'clientas', 'clientes', 'si', 'no', 'dale', 'ok', 'oka', 'okey', 'okay', 'gracias', 'graciass', 'mil', 'confirmo', 'confirmado', 'listo', 'lista', 'perfecto', 'genial', 'bien', 'joya', 'ya', 'pague', 'pago', 'transferi', 'amo', 'divino', 'divina', 'precioso', 'preciosa', 'consulta', 'pregunta', 'quiero', 'queria', 'tengo', 'pedido', 'pedi', 'total', 'cuanto', 'precio', 'talle', 'hay', 'stock', 'envio', 'retiro', 'agencia', 'cadete', 'estoy', 'esta', 'vivo', 'live', 'link', 'entro', 'me', 'te', 'que', 'cuando', 'donde', 'como', 'tienen', 'tenes', 'quedo', 'queda', 'mio', 'mia', 'lo', 'la', 'el', 'un', 'una', 'mi', 'tu', 'su', 'para', 'por', 'con', 'buenisimo', 'barbaro', 'super', 'claro', 'obvio', 'hola', 'buenas', 'besos', 'beso', 'saludos', 'chau', 'jaja', 'jajaja', 'ahi', 'aca', 'voy', 'paso', 'sale', 'mando', 'mande', 'compre', 'compro', 'llevo',
  // 18/12 (tanda 2, vivo del 17/12): saludos, días, lugares, colores y adjuntos que se tomaban como nombre ("Hola buenas tardes" → "tardes")
  'sii', 'siii', 'sip', 'este', 'ese', 'esa', 'es', 'tardes', 'noches', 'dias', 'dia', 'buenos', 'buen', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo', 'hoy', 'manana', 'muchacha', 'chica', 'interior', 'montevideo', 'canelones', 'maldonado', 'colonia', 'rocha', 'florida', 'durazno', 'salto', 'paysandu', 'rivera', 'artigas', 'tacuarembo', 'soriano', 'flores', 'lavalleja', 'treinta', 'cerro', 'largo', 'negro', 'rio', 'san', 'jose', 'pando', 'piriapolis', 'minas', 'mercedes', 'melo', 'trinidad', 'blanco', 'blanca', 'negra', 'rojo', 'roja', 'azul', 'verde', 'rosa', 'rosado', 'beige', 'gris', 'marron', 'chocolate', 'nude', 'celeste', 'lila', 'bordo', 'video', 'sticker', 'audio', 'imagen', 'foto', 'documento', 'ubicacion', 'contacto']);
// 18/12 (tanda 2): el nombre se corta antes de lo que viene después ("Gladys les encargué…", "Carolina la del short…")
const CORTE_NOMBRE = / (?:les|la del|el del|la de la|encargu[eé]|ped[ií]|compr[eé]|x el|por el|cargo|confirmo|quiero confirmar|hace|estoy)\b/i;
// 18/12 (tanda 2): el usuario dicho explícito: "@lokita", "@ lokita", "estoy x 444", "estoy por 444", "usuario 444", "mi usuario es 444"
const USUARIO_EXPL = /(?:^|[\s,.!¡(])(?:@\s?|estoy (?:x|por)\s+|(?:mi )?usuari[oa](?: de tik ?tok| en tik ?tok)?(?: es)?:?\s+)@?([\p{L}\p{N}._]{2,30})/iu;
const sinEmoji = (v: string) => String(v || '').replace(/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u200d\uFE0F]/gu, ' ').replace(/\s+/g, ' ').trim();
// 30/12 (Auditoría, sección 17): sin "soy", "me llamo", @usuario o "estoy x", una frase suelta solo cuenta como nombre si suelto=true
// (primer mensaje de la charla o respuesta a la pregunta del usuario). Nunca palabras comunes ni nombres del equipo.
const NO_NOMBRE_SUELTO = /^(ahora|llegar|llego|tipo( asi)?|estilo|barrio|villa|de (los|las|la|el|otro|otra)|qe|que|re|sisis?|yo|hola+|buenas|lindo|linda|hermos[oa]|divin[oa]|precios[oa])\b/;
const NOMBRES_EQUIPO = /\b(yana|yanaina|janaina|yharol|emma|mabel)\b/;
export function nombreCandidato(texto: string, op: { suelto?: boolean } = {}): string | null {
  let t = String(texto || '').replace(/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u200d\uFE0F]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 160) return null;
  if (/^\[[^\]]*\]$/.test(t)) return null; // 18/12: "[sticker]", "[video]", "[audio]" solos nunca son un nombre
  // 18/12 (tanda 2): el usuario explícito va primero ("soy Carolina la del short cargo estoy x 444" → "444")
  const ux = USUARIO_EXPL.exec(t);
  if (ux && !NO_NOMBRE.has(sinTildes(ux[1])) && !/^(no|de|en|del|el|la)$/i.test(ux[1])) return ux[1];
  const m = /(?:^|[\s,.!¡])(?:soy|me llamo|mi nombre es|mi usuario(?: de tik ?tok| en tik ?tok)? es|mi user es|mi usuario)\s+(.+)$/i.exec(t);
  let nom = '';
  if (m) nom = m[1];
  else {
    if (op.suelto === false) return null;
    if (/[?¿]/.test(t)) return null;
    if (NO_NOMBRE_SUELTO.test(sinTildes(t).toLowerCase().trim())) return null;
    let r = sinTildes(t), prev = '';
    while (r && r !== prev) { prev = r; r = r.replace(SALUDO_RE, '').trim(); }
    const n0 = r.split(' ').filter(Boolean).length;
    r = (' ' + r).split(CORTE_NOMBRE)[0].trim(); // 18/12: "gladys les encargue hace minutos" → "gladys"
    const w = r.split(' ').filter(Boolean);
    if (!w.length || w.length > 3 || w.some((x) => NO_NOMBRE.has(x) || x.length < 2 || /^\d+$/.test(x))) return null;
    // el nombre tal como lo escribió (con tildes), sin el saludo ni lo que sigue
    const orig = sinEmoji(t).split(/\s+/).filter((x) => sinTildes(x)); const ini = Math.max(0, orig.length - n0); nom = orig.slice(ini, ini + w.length).join(' ');
  }
  nom = (' ' + nom).split(CORTE_NOMBRE)[0].trim();
  nom = nom.split(/[,.!?¿;:\n]| y | que | te | por | quer[ií]a| compr| ped[ií]| mi pedido| del (vivo|live)| de(l)? tik ?tok| en tik ?tok| en el (vivo|live)| del tik ?tok/i)[0];
  nom = nom.replace(/\s+(de )?tik ?tok$/i, '').replace(/^[\s"'“”-]+|[\s"'“”-]+$/g, '').trim();
  const pal = nom.split(/\s+/).filter(Boolean).slice(0, 5);
  nom = pal.join(' ');
  if (NOMBRES_EQUIPO.test(sinTildes(nom).toLowerCase())) return null;
  if (nom.length < 2 || NO_NOMBRE.has(sinTildes(nom)) || sinTildes(nom).split(' ').every((x) => NO_NOMBRE.has(x)) || /^(yo|ella|la clienta|nueva|nuevo|(la|el|una|un) (de|que|del)\b|((la|una|el|un) )?client[ae]s?\b)/.test(sinTildes(nom))) return null;
  return nom;
}
async function dejarEnEspera(ctx: Ctx, a: any) {
  // 25/11: vivo en curso = botón de la app (vivo.ts). La primera respuesta se calla: el repaso (cada minuto) lo vuelve a buscar
  // y, si a los 2 minutos sigue sin aparecer, le manda "apenas aparezca te aviso" (avisarEn / avisado).
  // 11/12: también si el vivo terminó hace menos de 3 h (vivoReciente): la clienta que escribe al final del vivo.
  if (a?.reintento || !(await vivoReciente(ctx))) return null;
  const { data: cv } = await sb.from('conversaciones').select('datos').eq('id', ctx.telKey).maybeSingle();
  const buscar = { nombre: String(a?.nombre || ''), num: a?.num || null, prenda: String(a?.prenda || ''), ts: String(a?.ts || new Date().toISOString()), confirmar: !!a?.confirmar, hasta: new Date(Date.now() + 3 * 3600e3).toISOString(), avisarEn: new Date(Date.now() + 2 * 60e3).toISOString(), avisado: false };
  const datos = { ...(cv?.datos || { id: ctx.telKey, tel: '0' + ctx.telKey, estado: 'agente' }), buscar };
  if (cv) await sb.from('conversaciones').update({ datos }).eq('id', ctx.telKey); else await sb.from('conversaciones').insert({ id: ctx.telKey, datos });
  return { ok: false, no_encontrado: true, en_espera: true, que_hacer: 'Todavía no aparece (lo están cargando en el vivo). El sistema lo vuelve a buscar cada minuto y le escribe solo cuando aparece (o, si en 2 minutos no aparece, le avisa que la vas a avisar). Si su mensaje era solo para identificarse o confirmar el pedido, tu respuesta final tiene que ser exactamente: silencio. Si además preguntó otra cosa, contestá solo eso, sin hablar del pedido. No pases a Yanaina ni le vuelvas a pedir el usuario.' };
}
async function limpiarEspera(ctx: Ctx) {
  const { data: cv } = await sb.from('conversaciones').select('datos').eq('id', ctx.telKey).maybeSingle();
  if (cv?.datos?.buscar) { const d = { ...cv.datos }; delete d.buscar; await sb.from('conversaciones').update({ datos: d }).eq('id', ctx.telKey); }
}
export async function vincularPedido(ctx: Ctx, a: any) {
  const num = parseInt(String(a?.num ?? '').replace(/\D/g, ''), 10) || 0, nombre = String(a?.nombre || '').trim(), prenda = String(a?.prenda || '').trim();
  if (!num && !nombre && !prenda) return { ok: false, que_hacer: 'Pedile el número de pedido o su usuario de TikTok.' };
  // 18/12 (tanda 2, pedido de Yoan): sin usuario ni número de pedido no se busca por la prenda (dos clientas pueden haber comprado lo mismo)
  if (!num && !nombre) return { ok: false, falta_usuario: true, que_hacer: 'Sin su usuario de TikTok no se busca por la prenda, el precio ni la hora. Preguntale una sola vez: "Si es para confirmar tu pedido, dejame tu usuario de TikTok así lo encuentro 🫶". Si ya se lo preguntaste y no lo dio, pasá a Yanaina (pedido) con lo que dijo.' };
  if (!ctx.clienta) await cargarClienta(ctx); // 11/12: el reintento del repaso llega sin la ficha cargada (el número puede ya tener ficha)
  const ayer = new Date(Date.now() - 36 * 3600e3).toISOString().slice(0, 10);
  const { data: lvs0 } = await sb.from('lives').select('id,datos').gte('datos->>fecha', ayer).eq('borrado', false);
  // 11/12: un número de prueba (099000xxx) solo ve su propio live del banco (lbanco-<tel>…), y las clientas reales nunca ven los del banco
  const deBanco = /^99000\d{3}$/.test(ctx.telKey);
  const lvs = (lvs0 || []).filter((l: any) => (deBanco ? String(l.id).startsWith('lbanco-' + ctx.telKey) : !String(l.id).startsWith('lbanco-')) && l.datos?.tipo !== 'ventas');
  const lids = lvs.map((l: any) => l.id);
  if (!lids.length) return (await dejarEnEspera(ctx, a)) || { ok: false, no_encontrado: true, que_hacer: NO_ENC };
  const { data: ps } = await sb.from('pedidos').select('*').in('live_id', lids).eq('borrado', false).in('estado', ['pendiente', 'listo']);
  const cids = [...new Set((ps || []).map((p: any) => p.clienta_id))];
  const { data: cls } = cids.length ? await sb.from('clientas').select('*').in('id', cids) : { data: [] as any[] };
  const cl = new Map((cls || []).map((c: any) => [c.id, c]));
  const cand = (ps || []).map((p: any) => {
    const c: any = cl.get(p.clienta_id) || { datos: {} };
    const nombres = [c.datos.nombre, c.datos.nombreEnvio, ...(c.datos.alias || [])].filter(Boolean);
    const sim = nombre ? Math.max(0, ...nombres.map((x: string) => parecido(x, nombre))) : 0;
    return { p, c, sim, porNum: !!num && Number(p.datos.num) === num };
  });
  let elegido: any = null;
  const telDe = (x: any) => String(x.c.datos.tel || '').replace(/\D/g, '');
  const conPrendaDe = (xs: any[]) => { const pw = normN(prenda).split(' ').filter((w) => w.length >= 4); return pw.length ? xs.filter((x) => pw.some((w) => (x.p.datos.prendas || []).some((pr: any) => normN(pr.nombre).split(' ').some((y) => y === w || edRatio(y, w) >= 0.8)))) : xs; };
  // 11/12: nombre genérico de TikTok ("usuario no encontrado"): solo si hay UN pedido sin teléfono con ese nombre cargado ±10 min del mensaje
  if (!num && nombre && nombreGenerico(nombre)) {
    const t0 = Date.parse(String(a?.ts || '')) || Date.now();
    const xs = cand.filter((x) => !telDe(x) && [x.c.datos.nombre, ...(x.c.datos.alias || [])].some(nombreGenerico) && Math.abs(creadoPedido(x.p) - t0) <= 10 * 60e3);
    const cp = prenda ? conPrendaDe(xs) : xs;
    if (cp.length === 1) elegido = cp[0];
    else if (xs.length > 1) return { ok: false, varios_genericos: true, que_hacer: 'En el vivo hay más de un pedido a nombre de "' + nombre + '". Preguntale una sola vez qué compró: "¿Qué prendas pediste en el vivo, bella? Así encuentro tu pedido 🫶". Con lo que conteste, llamá vincular_pedido con nombre y prenda. No digas "estamos en vivo, conectate".' };
    else return (await dejarEnEspera(ctx, { ...a, ts: new Date(t0).toISOString() })) || { ok: false, no_encontrado: true, que_hacer: NO_ENC };
  }
  if (!elegido && num) {
    const xs = cand.filter((x) => x.porNum).sort((x, y) => y.sim - x.sim);
    if (xs.length === 1 && (!nombre || xs[0].sim >= 0.6)) elegido = xs[0];
    else if (xs.length > 1 && nombre && xs[0].sim >= 0.6 && xs[0].sim - (xs[1]?.sim || 0) >= 0.2) elegido = xs[0];
  }
  if (!elegido && nombre && !nombreGenerico(nombre)) {
    const xs = cand.filter((x) => x.sim >= 0.8 && ![x.c.datos.nombre].some(nombreGenerico)).sort((x, y) => y.sim - x.sim);
    // Si hay varias con ese nombre, se descartan las que tienen otro teléfono y, si dijo la prenda, las que no la compraron
    const libres = xs.filter((x) => { const tl = String(x.c.datos.tel || '').replace(/\D/g, ''); return !tl || telKeyDe(tl) === ctx.telKey; });
    const pwN = normN(prenda).split(' ').filter((w) => w.length >= 4);
    const conPrenda = pwN.length ? libres.filter((x) => pwN.some((w) => (x.p.datos.prendas || []).some((pr: any) => normN(pr.nombre).split(' ').some((y) => y === w || edRatio(y, w) >= 0.8)))) : libres;
    if (xs.length === 1 || (xs.length > 1 && xs[0].sim - xs[1].sim >= 0.15)) elegido = xs[0];
    else if (conPrenda.length === 1) elegido = conPrenda[0];
    else if (libres.length === 1) elegido = libres[0];
    else if (xs.length > 1) return derivar(ctx, 'Escribe desde un número sin pedido (' + (nombre || '') + (num ? ', pedido #' + num : '') + '): coincide con varios pedidos: ' + xs.slice(0, 4).map((x) => '#' + x.p.datos.num + ' ' + x.c.datos.nombre).join(', '), 'pedido');
  }
  // Por la prenda que dice que compró, entre los pedidos SIN teléfono (ej. "soy Paola, por el conjunto chocolate")
  if (!elegido && prenda) {
    const pw = normN(prenda).split(' ').filter((w) => w.length >= 4);
    const xs = cand.filter((x) => !String(x.c.datos.tel || '').replace(/\D/g, '') && pw.some((w) => (x.p.datos.prendas || []).some((pr: any) => normN(pr.nombre).split(' ').some((y) => y === w || edRatio(y, w) >= 0.8))));
    const conNombre = nombre ? xs.filter((x) => x.sim >= 0.5) : []; // 30/12 (Auditoría, vivo 5): la prenda solo desempata entre nombres parecidos, nunca busca sola
    if (conNombre.length === 1) elegido = conNombre[0];
  }
  if (!elegido) return (await dejarEnEspera(ctx, a)) || { ok: false, no_encontrado: true, que_hacer: NO_ENC };
  const telC = String(elegido.c.datos.tel || '').replace(/\D/g, '');
  if (telC && telKeyDe(telC) === ctx.telKey) { await limpiarEspera(ctx); return { ok: true, ya_vinculado: true, pedido: elegido.p.datos.num, que_hacer: 'Ese pedido ya está a su número.' }; }
  if (telC && telKeyDe(telC) !== ctx.telKey) return derivar(ctx, 'Escribe desde el 0' + ctx.telKey + ' y dice ser ' + (nombre || 'la clienta') + (num ? ' (pedido #' + num + ')' : '') + '. Puede ser el pedido #' + elegido.p.datos.num + ' de ' + elegido.c.datos.nombre + ', pero esa ficha tiene otro teléfono (' + elegido.c.datos.tel + '). Verificar.', 'pedido');
  if (ctx.clienta && ctx.clienta.id !== elegido.c.id) {
    // Este número ya tiene ficha: el pedido pasa a esa ficha y el nombre del live queda como alias
    await conReintento(async () => {
      const { data: r } = await sb.from('pedidos').select('*').eq('id', elegido.p.id).single();
      const d = { ...r.datos, clienteId: ctx.clienta.id };
      const { error } = await sb.from('pedidos').update({ clienta_id: ctx.clienta.id, datos: d, actualizado: new Date().toISOString() }).eq('id', r.id).eq('actualizado', r.actualizado);
      if (error) throw new Error(error.message);
    });
    await conReintento(async () => {
      const { data: c } = await sb.from('clientas').select('*').eq('id', ctx.clienta.id).single();
      // 30/12 (Auditoría, Yoan 29/12, caso martii/111): al unir queda el nombre del vivo (el nuevo) y el viejo pasa a "antes".
      // Si el del vivo es genérico, queda el viejo (sí de Yoan 30/12). Sin alias repetidos ni el nombre actual como alias.
      const nuevo = String(elegido.c.datos.nombre || '').trim(), viejo = String(c.datos.nombre || '').trim();
      const cambia = !!nuevo && !nombreGenerico(nuevo) && normD(nuevo) !== normD(viejo);
      const nombre = cambia ? nuevo : viejo;
      const alias = [...new Set([...(c.datos.alias || []), cambia ? viejo : (nombreGenerico(nuevo) ? '' : nuevo)].filter((x: any) => !!x && normD(x) !== normD(nombre)))];
      await guardarClienta(c, { ...c.datos, nombre, alias });
      if (cambia) await sb.from('clientas').update({ nombre }).eq('id', c.id);
    });
    // 11/12: la ficha que se creó en el vivo (sin teléfono) queda vacía → se marca borrada, si no tiene otros pedidos ni plata a favor
    try {
      const { count } = await sb.from('pedidos').select('id', { count: 'exact', head: true }).eq('clienta_id', elegido.c.id).eq('borrado', false);
      const { data: cv0 } = await sb.from('clientas').select('*').eq('id', elegido.c.id).maybeSingle();
      const dv = cv0?.datos || {};
      if (cv0 && !count && !String(dv.tel || '').replace(/\D/g, '') && !(+dv.saldoFavor > 0) && !(dv.pagosSinAplicar || []).length)
        await sb.from('clientas').update({ borrado: true, datos: { ...dv, borrado: true, unidaA: ctx.clienta.id }, actualizado: new Date().toISOString() }).eq('id', cv0.id).eq('actualizado', cv0.actualizado);
    } catch (e) { console.error('vincular (ficha vacía):', (e as Error).message || e); }
  } else {
    await conReintento(async () => {
      const { data: c } = await sb.from('clientas').select('*').eq('id', elegido.c.id).single();
      const { data, error } = await sb.from('clientas').update({ tel_key: ctx.telKey, datos: { ...c.datos, tel: '0' + ctx.telKey, telKey: ctx.telKey }, actualizado: new Date().toISOString() }).eq('id', c.id).eq('actualizado', c.actualizado).select('id');
      if (error) throw new Error(error.message);
      if (!data?.length) throw new Error('conflicto');
    });
  }
  await cargarClienta(ctx);
  await limpiarEspera(ctx);
  // Si es del vivo de hoy, escribir para identificarse ya cuenta como confirmación (4/11)
  const lvHoy = lvs.find((l: any) => l.id === elegido.p.live_id && l.datos?.fecha === hoyUY());
  if (lvHoy) {
    const rc: any = await confirmarPedido(ctx).catch(() => null);
    return { ok: true, pedido: elegido.p.datos.num, confirmado: !!rc?.ok, que_hacer: 'Quedó con su número y confirmado. Contestá corto: "¡Gracias por confirmar tu pedido bella! 🫶" (con la presentación si es tu primer mensaje). No digas que lo buscaste ni que lo encontraste, y no le pases el total (puede seguir sumando en el vivo).' };
  }
  return { ok: true, pedido: elegido.p.datos.num, nombre_en_el_live: elegido.c.datos.nombre, que_hacer: 'Listo, el pedido quedó con su número. Seguí con lo que pidió (si quería confirmar, llamá confirmar_pedido; si pregunta el total, buscar_pedido).' };
}

// ─── guardar_pedido (3/11) ────────────────────────────────────
// Pagado → Guardado (con pago). Sin pagar → solo si la ficha tiene puedeGuardarSinPagar, hasta 7 días. Si no, Yanaina.
export async function guardarPedidoCli(ctx: Ctx, a: any) {
  if (!ctx.clienta) return derivar(ctx, 'Pide guardar el pedido pero no hay ficha de clienta para este número', 'especial');
  const { filas, cobros } = await abiertos(ctx);
  // 26/11 (Parte A): "¿Te lo guardamos para mandarlo junto con el #N?" → se guardan solo los pagados, esperando ese pedido.
  const jc = parseInt(String(a?.junto_con ?? '').replace(/\D/g, ''), 10) || 0;
  if (jc) {
    const t = filas.find((r) => +r.datos.num === jc && r.datos.estado === 'pendiente' && !pagado(r.datos));
    const pag = filas.filter((r) => r.datos.estado === 'listo' && pagado(r.datos) && r.id !== t?.id);
    if (!t) return { error: `No encuentro el pedido #${jc} sin pagar. Revisá el número en el ESTADO ACTUAL.` };
    if (!pag.length) return { ok: true, nada: true, que_hacer: 'No hay pedidos pagados para guardar: seguí normal.' };
    for (const r0 of pag) await conReintento(async () => {
      const { data: r } = await sb.from('pedidos').select('*').eq('id', r0.id).single();
      const p = JSON.parse(JSON.stringify(r.datos)); p.estado = 'guardado'; p.fechas = p.fechas || {}; p.fechas.guardado = hoyUY(); p.esperaPedido = t.id; delete p.preguntaEnvio;
      notaMas(p, `⏸️ Guardado: espera el pedido #${jc} para salir junto (le dijo a Mabel)`); await guardarPedido(r, p);
    });
    return { ok: true, pedidos: pag.map((r) => r.datos.num), espera: jc, mensaje_de_cierre: `Dale bella, te lo guardamos y sale junto con el #${jc} cuando lo pagues 🫶` };
  }
  let objetivo = filas.filter((r) => ['pendiente', 'listo'].includes(r.datos.estado));
  if (cobros.length) { const ids = cobros[0].datos.pedidos || []; objetivo = filas.filter((r) => ids.includes(r.id)); }
  if (!objetivo.length) return { ok: true, ya_guardado: true, que_hacer: 'Sus pedidos ya están guardados: confirmale corto que siguen guardados.' };
  const hoy = hoyUY(), max = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  const pagos = objetivo.map((r) => pagado(r.datos));
  if (pagos.some((x) => !x) && pagos.some((x) => x)) return derivar(ctx, 'Pide guardar: tiene pedidos pagos y otros sin pagar', 'especial');
  const sinPagar = !pagos[0];
  const { data: cli } = await sb.from('clientas').select('datos').eq('id', ctx.clienta.id).single();
  // 30/12 (chats reales #44 del 28/12): sin la marca, primero se le ofrece pagarlo y guardarlo; al equipo pasa solo si insiste en no pagar.
  if (sinPagar && !cli?.datos?.puedeGuardarSinPagar && !a?.insiste) return { ok: false, no_habilitada: true, que_hacer: 'No está habilitada para guardar sin pagar y no se guardó nada. Decile tal cual: "Si querés, pagás este pedido, te lo guardamos y en el próximo vivo pedís lo que quieras sumar: salen juntos 🫶". Si después insiste en guardarlo sin pagar, llamá guardar_pedido otra vez con insiste: true.' };
  if (sinPagar && !cli?.datos?.puedeGuardarSinPagar) return derivar(ctx, 'Pide guardar el pedido sin pagar' + (a?.hasta ? ' hasta el ' + a.hasta : '') + ' (no está autorizada a guardar sin pagar; insiste)', 'especial');
  let hasta = /^\d{4}-\d{2}-\d{2}$/.test(String(a?.hasta || '')) ? String(a.hasta) : max;
  if (hasta < hoy) hasta = max;
  if (sinPagar && hasta > max) return derivar(ctx, 'Pide guardar sin pagar hasta el ' + hasta + ' (más de 7 días)', 'especial');
  const nums: number[] = [];
  for (const r0 of objetivo) {
    await conReintento(async () => {
      const { data: r } = await sb.from('pedidos').select('*').eq('id', r0.id).single();
      const p = JSON.parse(JSON.stringify(r.datos));
      p.estado = 'guardado'; p.fechas = p.fechas || {}; p.fechas.guardado = hoy;
      if (sinPagar) p.guardadoSinPagar = { desde: hoy, hasta, porMabel: true };
      const n = '⏸️ Pidió guardarlo' + (a?.hasta ? ' hasta el ' + a.hasta : '') + ' (le dijo a Mabel)';
      p.notas = p.notas ? String(p.notas) + '\n' + n : n;
      await guardarPedido(r, p); nums.push(p.num);
    });
  }
  return { ok: true, pedidos: nums, sin_pagar: sinPagar, ...(sinPagar ? { hasta } : {}), mensaje_de_cierre: sinPagar ? 'Dale bella, te lo guardamos 🫶' : 'Dale bella, te lo guardamos. Cuando quieras que salga, avisanos 🫶' };
}

// ─── confirmar_pedido (3/11) ──────────────────────────────────
// La clienta confirma ("sí", "confirmo mi pedido"): marca confirmado el/los pedidos abiertos del live más reciente (últimos 3 días). No toca pagos.
export async function confirmarPedido(ctx: Ctx) {
  await cargarClienta(ctx);
  const { filas, lives } = await abiertos(ctx);
  const desde = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
  const cand = filas.filter((r) => r.datos?.estado !== 'guardado' && !r.datos?.guardadoSinPagar && (lives.get(r.live_id)?.fecha || '') >= desde);
  if (!cand.length) return { ok: false, motivo: 'No hay pedido abierto de un live de los últimos 3 días a este número' };
  const ultimo = cand.map((r) => lives.get(r.live_id)?.fecha || '').sort().pop();
  const rs = cand.filter((r) => (lives.get(r.live_id)?.fecha || '') === ultimo);
  const ahora = new Date().toISOString(), nums: number[] = [];
  for (const r0 of rs) {
    await conReintento(async () => {
      const { data: r } = await sb.from('pedidos').select('*').eq('id', r0.id).single();
      if (!r || r.datos?.confirmado) { if (r) nums.push(r.datos.num); return; }
      await guardarPedido(r, { ...r.datos, confirmado: ahora, confirmadoPor: 'mabel' });
      nums.push(r.datos.num);
    });
  }
  return { ok: true, pedidos_confirmados: nums, live: lives.get(rs[0].live_id)?.nombre || '' };
}

// ─── crear_pedido_web (23/11, Paso 2: catálogo web) ──────────────
// La clienta arma la bolsa en el catálogo y manda por WhatsApp un mensaje con una línea por prenda:
//   "• RP39 Remera promo · talle Único · $390"  (código del modelo TAL CUAL se ve en Stock de Gestión + talle + precio).
//   El código es el de numTxt(m) de Gestión: el número del modelo si tiene (ej. "142"), si no su código viejo (alias[0], ej. "RP39"). Sin "E" adelante.
//   Solo cifras → número del modelo; con letras → alias del modelo (sin distinguir mayúsculas). NUNCA se toma como código de prenda de 4 cifras.
//   Precio: el que muestra el catálogo = "precio para la clienta" de las fotos (m.web.precio) o, vacío, el precio de venta del modelo.
//   Si el mensaje trae otro precio (la clienta pudo editarlo), vale el de la base.
// Es la ÚNICA excepción a "vendemos solo en los vivos". La herramienta lee el mensaje tal como llegó (ctx.textos, nunca lo que
// transcribe el modelo), revisa el stock en la base, aparta cada prenda con su movimiento (mover_stock, motivo 'venta', ref = pedido)
// y crea el pedido en el registro "Ventas · mes" (live con tipo 'ventas', como ventas.js de Distrito).
// Precio: manda el de la base (si el mensaje dice otro, se avisa). Lo que no tiene stock se informa y sigue con el resto.
// Plazo para pagar: 2 horas; si el pedido llega desde las 21 h (o de madrugada, antes de las 6), hasta las 11 h de la mañana siguiente.
// Si no paga, el pedido queda marcado "para liberar" (vencerPedidosWeb): aviso en Despacho + pendiente en la bandeja. Liberar lo hace el equipo.
// Durante un vivo no se crea (el catálogo está pausado).
export const esVentas = (d: any) => !!(d && d.tipo === 'ventas');
const esNumPrueba = (telKey: string) => /^99000\d{3}$/.test(telKey);
const MESES_V = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
/** Hora actual (el modo prueba puede simularla con ahoraPrueba, solo para el plazo del pedido web). */
export const ahoraMs = () => { const v = pruebaDe('ahoraPrueba'); const t = v ? Date.parse(String(v)) : NaN; return Number.isFinite(t) ? t : Date.now(); };
const partesUY = (ms: number) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value])); return { fecha: `${p.year}-${p.month}-${p.day}`, h: +p.hour, mi: +p.minute }; };
const sumarDiaF = (f: string, n = 1) => new Date(new Date(f + 'T12:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
/** Hasta cuándo paga un pedido web hecho en `ms`. */
export function plazoPedidoWeb(ms: number): number {
  const p = partesUY(ms);
  if (p.h >= 21) return Date.parse(sumarDiaF(p.fecha) + 'T11:00:00-03:00');
  if (p.h < 6) return Date.parse(p.fecha + 'T11:00:00-03:00');
  return ms + 2 * 3600e3;
}
/** "el lunes 23/11 a las 15:40" (nunca "hoy" ni "mañana"). */
export function horaPlazoTxt(iso: any) {
  const t = Date.parse(String(iso || '')); if (!Number.isFinite(t)) return '';
  const p = partesUY(t), d = new Date(p.fecha + 'T12:00:00Z');
  return 'el ' + DIAS_NOM[d.getUTCDay()] + ' ' + d.getUTCDate() + '/' + (d.getUTCMonth() + 1) + ' a las ' + String(p.h).padStart(2, '0') + ':' + String(p.mi).padStart(2, '0');
}
/** ¿Hay un vivo en curso? 26/11: lo dice el botón 🔴 Vivo en curso de la app (vivo.ts, fechaVivo), igual que app.ts.
 *  Devuelve la fecha del vivo o null. El registro de ventas del mes nunca es un vivo.
 *  Si atender ya hizo la cuenta en este turno (ctx.vivoFecha), usa esa: una sola cuenta del vivo por turno.
 *  Modo prueba: vivoPrueba true/false fuerza el resultado (si no, sale de cfg.vivoEnCurso simulado del banco). */
export async function vivoEnCurso(ctx?: Ctx | null, cfg?: Record<string, any>): Promise<string | null> {
  if (ctx && ctx.vivoFecha !== undefined) return ctx.vivoFecha;
  const pv = pruebaDe('vivoPrueba'); if (pv === true) return hoyUY(); if (pv === false) return null;
  return await fechaVivo(sb, cfg || await leerConfig());
}
const normTalle = (t: string) => { const x = String(t || '').trim().toUpperCase(); return /^([UÚ]NIC[OA]|U|TU|T\.?U\.?)$/.test(x) ? 'U' : x; };
const plataNum = (v: string) => { const t = String(v || '').replace(/\s/g, ''); const n = /[.,]\d{3}(?!\d)/.test(t) ? t.replace(/[.,](?=\d{3}(?!\d))/g, '').replace(',', '.') : t.replace(',', '.'); const r = Math.round(+n); return Number.isFinite(r) && r > 0 ? r : null; };
/** Lee el mensaje del catálogo: una línea por prenda con código, talle y precio. Lo que no se entiende queda en `raras`. */
export function leerMensajeCatalogo(texto: string) {
  const t = String(texto || ''), cabecera = /quiero pedir/i.test(t);
  const lineas: { codigo: string; talle: string; precio: number | null; nombre: string; linea: string }[] = [], raras: string[] = [];
  for (const l0 of t.split(/\r?\n/)) {
    const l = l0.trim(); if (!l || /quiero pedir/i.test(l) || /^total\b/i.test(l.replace(/^[^a-z]+/i, ''))) continue;
    // 23/11: el código va tal cual (letras + número, ej. RP39, o solo número): no se separa la letra del número
    const m = l.match(/^[•\-*·▪●◦]*\s*#?([a-z]{0,4}\d{1,6})(?![a-z0-9])\s*(.*)$/i);
    const tl = l.match(/talle\s*:?\s*([úu]nic[oa]|[a-z0-9]{1,5})\b/i);
    if (m && tl) {
      const pr = l.match(/\$\s*([\d.,]+)/);
      const nombre = m[2].split(/[·|]?\s*talle\b/i)[0].replace(/^[\s·|\-–]+|[\s·|\-–]+$/g, '').slice(0, 60);
      const cod = m[1].toUpperCase();
      lineas.push({ codigo: cod, talle: normTalle(tl[1]), precio: pr ? plataNum(pr[1]) : null, nombre, linea: l.slice(0, 120) });
    } else if (/^[•\-*·▪●◦]/.test(l) || /talle|\$/i.test(l)) raras.push(l.slice(0, 120));
  }
  return { lineas, raras, esCatalogo: lineas.length > 0 && (cabecera || lineas.every((x) => x.precio !== null)) };
}
export const pareceCatalogo = (texto: string) => leerMensajeCatalogo(texto).esCatalogo;
const stockNum = (d: any) => { const n = Math.floor(+d?.stock); return Number.isFinite(n) ? n : 0; };
/** 23/11: ¿el modelo está publicado en el catálogo? Mismo campo que Gestión (fotos.js: m.web.pub con al menos una foto). */
export const publicado = (md: any) => !!(md && md.activo !== false && md.web && md.web.pub === true && Array.isArray(md.web.fotos) && md.web.fotos.some((f: any) => f && f.u));
/** Registro "Ventas · mes" (lo crea si no existe). En el modo prueba (099000xxx) es un registro propio del número (lbventas-…), nunca el real
 *  ni el live de prueba del vivo (lbanco-…), para poder probar una clienta con pedido del vivo + catálogo. */
async function registroVentas(telKey: string) {
  const hoy = hoyUY(), ym = hoy.slice(0, 7), ahora = new Date().toISOString();
  if (esNumPrueba(telKey)) {
    const id = 'lbventas-' + telKey;
    const { data: ya } = await sb.from('lives').select('*').eq('id', id).maybeSingle();
    if (ya) return ya;
    const d = { id, tipo: 'ventas', mes: ym, nombre: 'BANCO MABEL (prueba, no tocar)', fecha: hoy, fechaPago: '', fechaPagoISO: '', descuento: 0, pedidoCounter: 0 };
    await sb.from('lives').upsert({ id, nombre: d.nombre, fecha: hoy, datos: d, borrado: false, actualizado: ahora });
    return (await sb.from('lives').select('*').eq('id', id).single()).data;
  }
  const buscar = async () => (await sb.from('lives').select('*').eq('borrado', false).eq('datos->>tipo', 'ventas').eq('datos->>mes', ym).order('actualizado', { ascending: true }).limit(1)).data?.[0] || null;
  const ya = await buscar(); if (ya) return ya;
  const id = 'lventas-' + ym, nombre = 'Ventas · ' + MESES_V[+ym.slice(5) - 1] + ' ' + ym.slice(0, 4);
  const d = { id, tipo: 'ventas', mes: ym, nombre, fecha: hoy, fechaPago: '', fechaPagoISO: '', descuento: 0, pedidoCounter: 0 };
  const { error } = await sb.from('lives').upsert({ id, nombre, fecha: hoy, datos: d, borrado: false, actualizado: ahora }, { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw new Error('No se pudo crear el registro de ventas: ' + error.message);
  return await buscar();
}
export async function moverUno(stockId: string, cantidad: number, motivo: string, ref: string) {
  const { error } = await sb.rpc('mover_stock', { p_stock: stockId, p_cantidad: cantidad, p_motivo: motivo, p_ref: ref });
  if (error) throw new Error('mover_stock: ' + error.message);
}
export async function crearPedidoWeb(ctx: Ctx, a: any = {}) {
  const textos = (ctx.textos || []).map((x) => String(x || '')).filter((x) => x.trim());
  const texto = textos.find(pareceCatalogo) || textos.join('\n');
  const leido = leerMensajeCatalogo(texto);
  if (!leido.lineas.length) return { ok: false, no_es_catalogo: true, que_hacer: 'Este mensaje no es una lista del catálogo (código, talle y precio por prenda): no se creó ningún pedido. Seguí las reglas de siempre (vendemos solo en los vivos).' };
  const cfg = await leerConfig();
  // Durante un vivo el catálogo está pausado: no se crea el pedido ni se aparta nada.
  const vivo = !!(await vivoEnCurso(ctx, cfg)); // atender ya hizo la cuenta (ctx.vivoFecha)
  if (vivo) { const lk = String(cfg.linkVivo || 'tiktok.com/@emma_indumentaria/live'); return { ok: false, vivo_en_curso: true, mensaje_para_la_clienta: 'Bella, estamos en vivo ahora 🔴 Conectate en TikTok y pedilo ahí: ' + lk, que_hacer: 'Ahora hay un vivo y el catálogo está pausado: NO se creó el pedido ni se apartó nada. Decile mensaje_para_la_clienta tal cual (con el link). No le pases total ni cuentas.' }; }
  await cargarClienta(ctx);
  const firma = leido.lineas.map((x) => x.codigo + '|' + x.talle).sort().join(',');
  // Mismo mensaje dos veces (reintento o lo mandó de nuevo): si ya hay un pedido web abierto con esas prendas, es ese.
  const msgId = (ctx.mensajeIds || []).slice(-1)[0] || '';
  if (ctx.clientas.length) {
    const { data: ws } = await sb.from('pedidos').select('*').in('clienta_id', ctx.clientas.map((k) => k.id)).eq('borrado', false).in('estado', ['pendiente', 'listo']).not('datos->web', 'is', null);
    const ya = (ws || []).find((r: any) => (msgId && r.datos.web?.mensaje === msgId) || (r.datos.web?.firma === firma && Date.parse(r.datos.web?.creado || '') > ahoraMs() - 24 * 3600e3));
    if (ya) {
      await cargarModelos([ya]);
      const { total } = calcPedido(ya.datos, null);
      return { ok: true, ya_existia: true, pedido: ya.datos.num, total, pagado: pagado(ya.datos), pagar_hasta: horaPlazoTxt(ya.datos.web.pagarHasta), que_hacer: pagado(ya.datos) ? 'Ese pedido ya está hecho y pagado: no se creó otro. Seguí con la entrega si falta.' : 'Ese pedido ya estaba hecho: no se creó otro ni se apartó nada de nuevo. Recordale el total por transferencia y hasta cuándo paga, sin repetir todo el detalle.' };
    }
  }
  // Prendas: código del modelo tal cual Stock + talle. Solo cifras → número del modelo; con letras → alias (sin mayúsculas). Nunca código de prenda.
  const nums = [...new Set(leido.lineas.map((x) => x.codigo).filter((c) => /^\d+$/.test(c)).map((c) => +c).filter((n) => n > 0))];
  const alfa = [...new Set(leido.lineas.map((x) => x.codigo).filter((c) => /[A-Z]/.test(c)))];
  const [{ data: md1 }, ...md2] = await Promise.all([
    nums.length ? sb.from('modelos').select('id,num,datos').in('num', nums).eq('borrado', false) : Promise.resolve({ data: [] as any[] }),
    // el código es solo letras y cifras (lo garantiza leerMensajeCatalogo): se busca dentro de la lista de alias, sin distinguir mayúsculas
    ...alfa.map((c) => sb.from('modelos').select('id,num,datos').eq('borrado', false).ilike('datos->>alias', '%"' + c + '"%')),
  ]);
  const mds = [...new Map([...(md1 || []), ...md2.flatMap((r: any) => r.data || [])].map((m: any) => [m.id, m])).values()];
  const modelos = new Map<string, any>(mds.map((m: any) => [m.id, m]));
  const aliasDe = (m: any) => (m?.datos?.alias || []).map((a: any) => String(a).toUpperCase());
  const modeloDeCodigo = (c: string) => /^\d+$/.test(c) ? (mds.find((m: any) => +m.num === +c) || null)
    : (mds.find((m: any) => !(+m.num > 0) && aliasDe(m)[0] === c) || mds.find((m: any) => aliasDe(m).includes(c)) || null); // el código de Stock primero, después uno viejo
  const { data: s2 } = modelos.size ? await sb.from('stock').select('id,codigo,datos').in('datos->>modeloId', [...modelos.keys()]).eq('borrado', false) : { data: [] as any[] };
  const filasStock = new Map<string, any>((s2 || []).map((s: any) => [s.id, s]));
  const grupos = new Map<string, { fila: any; modelo: any; qty: number; precioDicho: number | null; linea: string }>();
  const noExisten: string[] = [], noPublicadas: string[] = [];
  for (const x of leido.lineas) {
    let fila: any = null;
    const md = modeloDeCodigo(x.codigo);
    if (md) fila = [...filasStock.values()].find((s: any) => s.datos?.modeloId === md.id && normTalle(s.datos?.talle) === x.talle) || null;
    if (!fila) { noExisten.push(x.linea); continue; }
    // Solo modelos publicados en el catálogo (con fotos y 🌐 publicado en Gestión)
    if (!publicado(modelos.get(fila.datos?.modeloId)?.datos)) { noPublicadas.push(x.linea); continue; }
    const g = grupos.get(fila.id);
    if (g) g.qty++; else grupos.set(fila.id, { fila, modelo: modelos.get(fila.datos?.modeloId) || null, qty: 1, precioDicho: x.precio, linea: x.linea });
  }
  // Precio que muestra el catálogo (igual que precioWeb de Gestión): el "precio para la clienta" de las fotos; vacío, el de venta del modelo (o de la fila).
  const precioCatalogo = (g: any) => Math.round(+g?.modelo?.datos?.web?.precio || +g?.modelo?.datos?.precioVenta || +g?.fila?.datos?.precioVenta || 0);
  const nombreDe = (g: any) => String(g.fila.datos?.descripcion || g.modelo?.datos?.nombre || g.linea).slice(0, 60);
  const sinRef = { no_existen: [...noExisten, ...noPublicadas], no_entendidas: leido.raras };
  if (!grupos.size) return { ok: false, nada_valido: true, ...sinRef, que_hacer: 'Ninguna prenda del mensaje coincide con el catálogo (código o talle que no existe, o la prenda ya no está publicada): no se creó pedido. Decile que no encontramos esas prendas y que las vuelva a elegir desde el catálogo (sin cambiar el mensaje). No pases a Yanaina.' };
  // Apartar: un movimiento por prenda. Si en el medio se vendió (vivo, mostrador), la base compensa con 'sin_stock' y esa unidad no entra.
  const pid = esNumPrueba(ctx.telKey) ? 'pw' + ctx.telKey + '-' + Date.now().toString(36) : uid('p');
  const apartadas = new Map<string, number>(), noQuedan: { prenda: string; pedidas: number; quedaban: number }[] = [];
  const devolver = async () => { for (const [sid, n] of apartadas) for (let k = 0; k < n; k++) await moverUno(sid, 1, 'devolucion', pid).catch((e) => console.error('pedido web (devolver):', e.message)); };
  try {
    for (const [sid, g] of grupos) {
      const activa = g.fila.datos?.activo !== false && g.modelo?.datos?.activo !== false;
      const hay = activa ? Math.max(0, stockNum(g.fila.datos)) : 0;
      const n = Math.min(g.qty, hay);
      for (let k = 0; k < n; k++) {
        const sim = pruebaDe('ventaSimultanea'); // modo prueba: el vivo vende esa prenda justo antes de apartarla
        if (sim && k === 0 && (String(sim) === sid || String(sim) === String(g.fila.codigo))) await moverUno(sid, -1, 'venta', 'prueba-vivo-' + pid);
        await moverUno(sid, -1, 'venta', pid);
      }
      let ok = n;
      if (n) {
        const { data: mv } = await sb.from('movimientos').select('id').eq('ref', pid).eq('stock_id', sid).eq('motivo', 'venta');
        const ids = (mv || []).map((m: any) => m.id + '-sin');
        const { data: sin } = ids.length ? await sb.from('movimientos').select('id').in('id', ids) : { data: [] as any[] };
        ok = Math.max(0, n - (sin || []).length);
      }
      if (ok) apartadas.set(sid, ok);
      if (ok < g.qty) noQuedan.push({ prenda: nombreDe(g), pedidas: g.qty, quedaban: ok });
    }
  } catch (e) {
    await devolver();
    console.error('pedido web (apartar):', (e as Error).message);
    return derivar(ctx, 'Pedido del catálogo web: no se pudo apartar el stock (' + String((e as Error).message).slice(0, 80) + ')', 'pedido');
  }
  const baseNoQueda = { ...sinRef, no_quedan: noQuedan };
  if (!apartadas.size) return { ok: false, nada_con_stock: true, ...baseNoQueda, que_hacer: 'No queda ninguna de las prendas que pidió (se vendieron): no se creó pedido. Decíselo con tacto, nombrando las prendas, y que puede elegir otras en el catálogo. No pases a Yanaina.' };
  // Clienta: la de este número o una ficha nueva.
  try {
    if (!ctx.clienta) {
      const ahora = new Date().toISOString(), id = esNumPrueba(ctx.telKey) ? 'cb' + ctx.telKey : uid('c');
      const datos = { id, nombre: 'Web 0' + ctx.telKey, ref: 'catálogo web', alias: [], tel: '0' + ctx.telKey, telKey: ctx.telKey, nombreEnvio: '', ci: '', agencia: '', depto: '', ciudad: '', direccion: '', barrio: '', notaCadete: '', saldoFavor: 0, historialViejo: [], ultimoUso: ahora, creado: ahora, origen: 'catalogo' };
      const { error } = await sb.from('clientas').insert({ id, nombre: datos.nombre, tel_key: ctx.telKey, datos, borrado: false, actualizado: ahora });
      if (error) throw new Error('ficha: ' + error.message);
      await cargarClienta(ctx);
    }
    const c = ctx.clienta;
    const live = await registroVentas(ctx.telKey);
    if (!live) throw new Error('sin registro de ventas');
    const plan = await planJunto(ctx, cfg); // 23/11: ¿ya tiene un pedido del vivo abierto? (sale junto, un solo envío)
    const ahoraT = ahoraMs(), hasta = new Date(plazoPedidoWeb(ahoraT)).toISOString(), hoy = hoyUY();
    const prendas = [...apartadas].map(([sid, qty]) => {
      const g = grupos.get(sid)!, lista = precioCatalogo(g) || (g.precioDicho || 0);
      return { stockId: sid, codigo: g.fila.codigo || g.fila.datos?.codigo || null, nombre: nombreDe(g), precioLista: lista, precio: lista, qty };
    });
    const precioDistinto = [...apartadas.keys()].map((sid) => { const g = grupos.get(sid)!, pr = prendas.find((x) => x.stockId === sid)!; return g.precioDicho && g.precioDicho !== pr.precio ? { prenda: pr.nombre, en_el_mensaje: g.precioDicho, precio_real: pr.precio } : null; }).filter(Boolean);
    // Promos que valen hoy para esas prendas y % VIP (igual que refrescarPromos de la app)
    const mids = new Set(prendas.map((x) => grupos.get(x.stockId)?.fila.datos?.modeloId).filter(Boolean));
    const { data: prs } = await sb.from('promos').select('datos').eq('borrado', false);
    const promos = (prs || []).map((x: any) => x.datos).filter((x: any) => x && x.activa !== false && !x.borrado && !x.liveId && !(x.desde && hoy < x.desde) && !(x.hasta && hoy > x.hasta) && (x.modelos || []).some((m: string) => mids.has(m)));
    const vipPct = c.datos?.vip ? Math.max(0, cfg.vipPct === undefined || cfg.vipPct === null || cfg.vipPct === '' ? 5 : +cfg.vipPct || 0) : 0;
    const modeloDe = (id: string) => grupos.get(id)?.fila.datos?.modeloId || MODELO_DE.get(id);
    const p: any = { id: pid, codigo: '', num: 0, liveId: live.id, clienteId: c.id, prendas, descuento: null, saldoAplicado: 0, estado: 'pendiente', entrega: c.datos?.agencia ? 'agencia' : 'sin_definir', cobroEnvio: null,
      fechas: { creado: hoy }, avisos: [], notas: '🛒 Pedido del catálogo web (lo cargó Mabel). Paga ' + horaPlazoTxt(hasta), promoCalc: { fecha: hoy, promos, vipPct },
      web: { mensaje: msgId, firma, creado: new Date(ahoraT).toISOString(), pagarHasta: hasta, texto: texto.slice(0, 600) } };
    if (plan.modo !== 'solo' && plan.modo !== 'despachado') {
      // Sale junto: se copia la entrega ya cargada en el pedido del vivo (el cadete cobra un solo envío por viaje: la app toma el mayor)
      const ref = plan.ref[plan.ref.length - 1].datos;
      if (ref.entrega && ref.entrega !== 'sin_definir') {
        p.entrega = ref.entrega;
        for (const k of ['tipoEnvio', 'cobroEnvio', 'cobroMonto', 'retiroCuando']) if (ref[k] !== undefined && ref[k] !== null) p[k] = JSON.parse(JSON.stringify(ref[k]));
        if (p.entrega !== 'cadeteria') { delete p.cobroEnvio; delete p.cobroMonto; }
        if (p.entrega !== 'retiro') delete p.retiroCuando;
      }
      p.web.junto = { modo: plan.modo, con: plan.ref.map((r: any) => r.id), nums: plan.ref.map((r: any) => r.datos.num) };
      p.avisoDespacho = (plan.modo === 'guardado' ? '🛒 Web: sale junto con el guardado ' : '🛒 Web: sale junto con ') + plan.ref.map((r: any) => '#' + r.datos.num).join(', ') + ' (un solo envío)';
      p.notas += '\n🛒 Sale junto con ' + plan.ref.map((r: any) => '#' + r.datos.num).join(', ') + (plan.modo === 'guardado' ? ' (guardado: sale cuando lo levante)' : '') + '. No se cobra otro envío.';
    }
    // Saldo a favor (como recalcSaldo de la app)
    const sub = calcPedido(p, live, modeloDe).total, saldo = Math.max(0, num(c.datos?.saldoFavor));
    const ap = Math.min(saldo, sub);
    if (ap > 0) { await conReintento(async () => { const { data } = await sb.from('clientas').select('*').eq('id', c.id).single(); const disp = Math.max(0, num(data.datos.saldoFavor)); p.saldoAplicado = Math.min(disp, sub); await guardarClienta(data, { ...data.datos, saldoFavor: disp - p.saldoAplicado }); }); }
    // Número del pedido en el registro y código de 5 cifras, sin repetir (si choca con otro equipo, se prueba el siguiente)
    const { data: un } = await sb.from('pedidos').select('num').eq('live_id', live.id).order('num', { ascending: false }).limit(1);
    let n = Math.max(+(un?.[0]?.num) || 0, +live.datos?.pedidoCounter || 0) + 1;
    const { data: uc } = await sb.from('pedidos').select('codigo').gte('codigo', '00000').lte('codigo', '99999').order('codigo', { ascending: false }).limit(1);
    let cod = Math.max(parseInt(uc?.[0]?.codigo, 10) || 0, +cfg.codigoCounter || 0) + 1;
    let creado = false;
    for (let i = 0; i < 6 && !creado; i++, n++, cod++) {
      p.num = n; p.codigo = esNumPrueba(ctx.telKey) ? 'W' + ctx.telKey.slice(-3) + n : String(cod).padStart(5, '0');
      const { error } = await sb.from('pedidos').insert({ id: pid, live_id: live.id, clienta_id: c.id, num: p.num, codigo: p.codigo, estado: 'pendiente', entrega: p.entrega, datos: p, borrado: false, actualizado: new Date().toISOString() });
      if (!error) creado = true; else if (error.code !== '23505') throw new Error('pedido: ' + error.message);
    }
    if (!creado) throw new Error('pedido: número repetido');
    if ((+live.datos?.pedidoCounter || 0) < p.num) await sb.from('lives').update({ datos: { ...live.datos, pedidoCounter: p.num }, actualizado: new Date().toISOString() }).eq('id', live.id).eq('actualizado', live.actualizado);
    const { total, detalle } = calcPedido(p, live, modeloDe), mp = mpDe(cfg);
    const junto = plan.modo === 'solo' || plan.modo === 'despachado' ? null : await juntarConVivo(ctx, plan, p, total, hasta);
    if (prendas.some((x) => !precioCatalogo(grupos.get(x.stockId)))) await registrarDerivado(ctx.telKey, c, `Pedido web #${p.num}: hay prendas sin precio en la base (se usó el del mensaje). Revisar el total`, 'pedido', true, 'mabel', ctx.inicio);
    return {
      ok: true, pedido: p.num, prendas: prendas.map((x) => ({ prenda: x.nombre, cantidad: x.qty, precio: x.precio })), total, detalle_del_total: detalle,
      mercado_pago: esperadoDe(total, 0, 'Mercado Pago', mp).total, pagar_hasta: horaPlazoTxt(hasta), ...baseNoQueda, precio_distinto: precioDistinto,
      ...(junto ? { con_pedido_del_vivo: junto.info } : {}),
      ...(plan.modo === 'despachado' ? { pedido_del_vivo_ya_despachado: plan.ref.map((r: any) => r.datos.num) } : {}),
      que_hacer: 'Pedido creado y prendas apartadas. En UN mensaje: ' + (noQuedan.length || sinRef.no_existen.length ? 'primero, con tacto, lo que no entró (no_quedan: se vendieron; no_existen: no las encontramos en el catálogo); ' : '')
        + (precioDistinto.length ? 'que el precio de esa prenda es el del catálogo (precio_real), sin discutir; ' : '')
        + (leido.raras.length ? 'que lo que escribió aparte (no_entendidas) no entra: se pide eligiendo en el catálogo; ' : '')
        + (junto ? junto.que_decir
          : (plan.modo === 'despachado' ? 'que este pedido sale aparte del que ya tiene en camino, con su propio envío (si es cadetería, con su costo; si pide juntarlo igual con el otro, no lo prometas: pasá a Yanaina, entrega); ' : '')
            + 'el total por transferencia (total), que tiene para pagar hasta ' + horaPlazoTxt(hasta) + ' y que si no, la ropa se libera; y las cuentas tal cual FORMAS DE PAGO. ')
        + 'Mercado Pago (con recargo) solo si lo pide. ' + (junto?.entrega_copiada ? 'La entrega ya quedó cargada (la misma del pedido del vivo): no la preguntes. ' : 'No preguntes la entrega todavía: la pedís cuando mande el comprobante. ') + 'No digas número de pedido ni nombres de herramientas.',
    };
  } catch (e) {
    await devolver();
    console.error('pedido web (crear):', (e as Error).message);
    return derivar(ctx, 'Pedido del catálogo web: no se pudo crear (' + String((e as Error).message).slice(0, 80) + ')', 'pedido');
  }
}
// ─── Clienta con pedido del vivo abierto que compra por el catálogo (23/11, decisión de Yoan) ──
// Pedido aparte en "Ventas · mes", pero sale junto: se le copia la entrega del pedido del vivo y se cobra UN solo envío.
// Lo del catálogo se paga en su plazo (2 h / hasta las 11), no se estira a la fecha de pago del vivo.
//  · cobro:      vivo sin pagar → cobro agrupado (vivo + catálogo, un solo pago cierra los dos; si paga una parte, primero el catálogo).
//  · pagado:     vivo ya pago (sin etiqueta) → paga solo lo nuevo, sin envío extra.
//  · guardado:   vivo guardado → lo del catálogo se suma al guardado (al pagarlo queda guardado) y sale cuando lo levante.
//  · despachado: vivo con etiqueta impresa (enviado, últimos 3 días) y nada más abierto → envío nuevo con su costo; juntarlo, Yanaina.
const AVISO_ESPERA_WEB = '🛒 Espera pedido web';
async function planJunto(ctx: Ctx, cfg: Record<string, any>) {
  const { filas, lives, cobros } = await abiertos(ctx);
  const vivos = filas.filter((r) => !r.datos?.web && !esVentas(lives.get(r.live_id)?.datos) && !esAnteriorAMabel(r, lives.get(r.live_id), cfg));
  const sinPagar = vivos.filter((r) => !pagado(r.datos) && r.datos.estado === 'pendiente');
  const guardados = vivos.filter((r) => r.datos.estado === 'guardado');
  const pagos = vivos.filter((r) => pagado(r.datos) && r.datos.estado === 'listo');
  if (sinPagar.length) return { modo: 'cobro', ref: sinPagar, lives, cobros };
  if (guardados.length) return { modo: 'guardado', ref: guardados, lives, cobros };
  if (pagos.length) return { modo: 'pagado', ref: pagos, lives, cobros };
  if (ctx.clientas.length) {
    const desde = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
    const { data: en } = await sb.from('pedidos').select('*').in('clienta_id', ctx.clientas.map((k) => k.id)).eq('borrado', false).eq('estado', 'enviado');
    const rec = (en || []).filter((r: any) => !r.datos?.web && String(r.datos?.fechas?.enviado || r.datos?.fechas?.listo || '') >= desde);
    if (rec.length) return { modo: 'despachado', ref: rec, lives, cobros };
  }
  return { modo: 'solo', ref: [] as any[], lives, cobros };
}
const quitarAviso = (av: any, pre: string) => String(av || '').split(' · ').map((x: string) => x.trim()).filter((x: string) => x && !x.startsWith(pre)).join(' · ');
async function juntarConVivo(ctx: Ctx, plan: any, p: any, totalWeb: number, hasta: string) {
  const ahora = new Date().toISOString(), cuando = horaPlazoTxt(hasta), ids = plan.ref.map((r: any) => r.id);
  // Aviso en el pedido del vivo: que no salga sin el web (se saca si el web vence sin pagar)
  for (const r0 of plan.ref) {
    await conReintento(async () => {
      const { data: r } = await sb.from('pedidos').select('*').eq('id', r0.id).single();
      const d = JSON.parse(JSON.stringify(r.datos));
      d.avisoDespacho = [AVISO_ESPERA_WEB + ' #' + p.num + ' (paga ' + cuando + '): sale junto', quitarAviso(d.avisoDespacho, AVISO_ESPERA_WEB)].filter(Boolean).join(' · ').slice(0, 200);
      await guardarPedido(r, d);
    });
  }
  const totVivo = plan.ref.reduce((s: number, r: any) => s + calcTotal(r.datos, plan.lives.get(r.live_id)), 0);
  const entrega_copiada = !!(p.entrega && p.entrega !== 'sin_definir');
  if (plan.modo === 'cobro') {
    // Cobro agrupado: el abierto de la clienta (si la app ya armó uno, se le suma) o uno nuevo. Sin envío en el cobro: el envío sigue como en el pedido del vivo.
    let k: any = plan.cobros[0]?.datos ? JSON.parse(JSON.stringify(plan.cobros[0].datos)) : null;
    if (k) { k.pedidos = [...new Set([...(k.pedidos || []), p.id])]; k.web = p.id; }
    else k = { id: esNumPrueba(ctx.telKey) ? 'kb' + ctx.telKey + '-' + Date.now().toString(36) : uid('cb'), clienteId: p.clienteId, pedidos: [...ids, p.id], envio: 0, estado: 'abierto', creado: ahora, web: p.id, origen: 'mabel' };
    const enCobro = plan.ref.filter((r: any) => k.pedidos.includes(r.id));
    const totV = enCobro.reduce((s: number, r: any) => s + calcTotal(r.datos, plan.lives.get(r.live_id)), 0);
    k.total = totV + totalWeb + (+k.envio || 0);
    const { error } = await sb.from('cobros').upsert({ id: k.id, datos: k, borrado: false, actualizado: ahora });
    if (error) throw new Error('cobro: ' + error.message);
    const { data: pr } = await sb.from('pedidos').select('*').eq('id', p.id).single();
    await guardarPedido(pr, { ...pr.datos, web: { ...pr.datos.web, junto: { ...pr.datos.web.junto, cobro: k.id } } });
    const tj = k.total;
    return { entrega_copiada, info: { modo: 'cobro_agrupado', pedido_del_vivo_sin_pagar: enCobro.map((r: any) => r.datos.num), total_vivo: totV, total_catalogo: totalWeb, total_junto: tj, ...(k.envio ? { incluye_envio_cadeteria: k.envio } : {}) },
      que_decir: `que como tiene el pedido del vivo sin pagar, le pasás el total junto (pedido del vivo ${plata(totV)} + catálogo ${plata(totalWeb)} = ${plata(tj)}), que salen juntos con un solo envío, y que con un solo pago quedan los dos; que lo del catálogo tiene que estar pago hasta ${cuando} (si no, esa ropa se libera; el pedido del vivo mantiene su fecha de pago). Las cuentas tal cual FORMAS DE PAGO. El total a transferir es total_junto (no digas solo el del catálogo como total). ` };
  }
  if (plan.modo === 'guardado') return { entrega_copiada, info: { modo: 'se_suma_al_guardado', pedido_guardado: plan.ref.map((r: any) => r.datos.num), total_a_pagar_ahora: totalWeb },
    que_decir: `que lo del catálogo se suma a su pedido guardado y sale junto cuando lo levante (no se cobra otro envío); que ahora paga solo lo nuevo, ${plata(totalWeb)} por transferencia, hasta ${cuando} (si no, esa ropa se libera); y las cuentas tal cual FORMAS DE PAGO. ` };
  return { entrega_copiada, info: { modo: 'vivo_ya_pago', pedido_del_vivo: plan.ref.map((r: any) => r.datos.num), total_a_pagar_ahora: totalWeb },
    que_decir: `que como su pedido del vivo ya está pago, este sale junto con ese, sin envío extra; que paga solo lo nuevo, ${plata(totalWeb)} por transferencia, hasta ${cuando} (si no, esa ropa se libera); y las cuentas tal cual FORMAS DE PAGO. ` };
}
/** Pedidos web sin pagar con el plazo vencido: se marcan "para liberar" (aviso en Despacho + pendiente en la bandeja). No se libera solo. */
const AVISO_VENCIDO = '⏳ Web sin pagar: venció el plazo, para liberar';
export async function vencerPedidosWeb(cids?: string[]) {
  if (cids && !cids.length) return 0;
  let q = sb.from('pedidos').select('*').eq('borrado', false).eq('estado', 'pendiente').not('datos->web', 'is', null);
  if (cids) q = q.in('clienta_id', cids);
  const { data } = await q.limit(200);
  const ahora = ahoraMs(); let n = 0;
  for (const r of data || []) {
    const p = r.datos;
    if (pagado(p) || p.pagaAlRetirar || p.web?.vencido || !p.web?.pagarHasta || Date.parse(p.web.pagarHasta) >= ahora) continue;
    try {
      const d = JSON.parse(JSON.stringify(p)); d.web.vencido = new Date(ahora).toISOString();
      d.avisoDespacho = [AVISO_VENCIDO, ...String(d.avisoDespacho || '').split(' · ').map((t: string) => t.trim()).filter((t: string) => t && t !== AVISO_VENCIDO)].join(' · ').slice(0, 200);
      await guardarPedido(r, d);
      // 23/11: si salía junto con un pedido del vivo, el del vivo sigue solo (se anula el cobro agrupado y se saca su aviso de espera)
      const jt = p.web?.junto;
      if (jt?.cobro) {
        const { data: kc } = await sb.from('cobros').select('*').eq('id', jt.cobro).maybeSingle();
        if (kc && kc.datos?.estado === 'abierto') await sb.from('cobros').update({ datos: { ...kc.datos, estado: 'anulado', anulado: new Date().toISOString(), motivo: 'Venció el plazo del pedido web #' + p.num }, actualizado: new Date().toISOString() }).eq('id', kc.id);
      }
      for (const id of (jt?.con || [])) {
        try { await conReintento(async () => { const { data: rv } = await sb.from('pedidos').select('*').eq('id', id).maybeSingle(); if (!rv || !String(rv.datos?.avisoDespacho || '').includes(AVISO_ESPERA_WEB)) return; const dv = JSON.parse(JSON.stringify(rv.datos)); const av = quitarAviso(dv.avisoDespacho, AVISO_ESPERA_WEB); if (av) dv.avisoDespacho = av; else delete dv.avisoDespacho; await guardarPedido(rv, dv); }); } catch (_) { /* sigue */ }
      }
      const { data: cl } = await sb.from('clientas').select('*').eq('id', r.clienta_id).maybeSingle();
      const tk = cl?.tel_key || telKeyDe(cl?.datos?.tel || '');
      if (tk) await registrarDerivado(tk, cl, `Pedido web #${p.num} sin pagar: venció el plazo (${horaPlazoTxt(p.web.pagarHasta)}). Para liberar (la ropa vuelve al stock) o aplazar`, 'pago', true, 'regla');
      n++;
    } catch (e) { console.error('pedido web (vencer):', (e as Error).message || e); }
  }
  return n;
}

// ─── Definición de herramientas para la API de Claude ─────────────
export const HERRAMIENTAS = [
  { name: 'buscar_pedido', description: 'Refresca el ESTADO ACTUAL de la clienta (pedidos abiertos, totales, entrega guardada, nota). Sin parámetros.', input_schema: { type: 'object', properties: {} } },
  { name: 'marcar_pagado', description: 'Registra el pago del comprobante que mandó la clienta (sin comprobante no marca nada). Calcula lo esperado y la diferencia y dice qué hacer; si no cierra, deriva sola a Yanaina. También registra el envío de cadetería pagado aparte cuando el pedido ya está pago, el pago en partes (lo que no llega al total se suma a los siguientes) y el pago que llega antes del total (queda en espera y se descuenta solo). Si mandó varios comprobantes, llamala una vez por cada uno, con el monto de cada uno (la lectura de cada comprobante está en el historial como [comprobante: …]).', input_schema: { type: 'object', properties: {
    cuenta: { type: 'string', description: 'Cuenta de Emma de destino: BROU, Prex, Mi Dinero, OCA, Mercado Pago, o PREX YOAN si es una Prex a nombre de Yoan Piedad. Mi Dinero y PREX YOAN se aceptan si pagó ahí, pero no se ofrecen' },
    monto: { type: 'number', description: 'Monto del comprobante, en pesos' },
    fecha_comprobante: { type: 'string', description: 'Fecha del comprobante AAAA-MM-DD, si se lee' },
    destino_coincide: { type: 'boolean', description: 'false si el destino no es ninguna cuenta de las FORMAS DE PAGO ni PREX YOAN' },
    destino: { type: 'string', description: 'Cuenta o número de destino tal como se lee' }, titular_destino: { type: 'string', description: 'Titular de destino tal como se lee' },
    banco: { type: 'string', description: 'Banco o app del comprobante' }, ordenante: { type: 'string', description: 'Nombre de quien transfirió, si se lee' },
    hora_comprobante: { type: 'string', description: 'Hora del comprobante HH:MM, si se lee' }, numero_operacion: { type: 'string', description: 'Número de operación o referencia, si se lee' },
    nota: { type: 'string', description: 'Nota corta opcional' } }, required: ['cuenta', 'monto', 'destino_coincide'] } },
  { name: 'guardar_entrega', description: 'Carga cómo recibe el pedido (retiro, cadeteria en Montevideo, agencia o DAC a domicilio en el interior) en todos sus pedidos abiertos. Se puede llamar sin barrio o sin nombre: queda cargada y dice qué preguntar.', input_schema: { type: 'object', properties: {
    tipo: { type: 'string', enum: ['retiro', 'cadeteria', 'agencia'] },
    direccion: { type: 'string', description: 'Solo calle y número de puerta (o "Manzana X Solar Y" si no hay número), siempre que la diga (cadetería y DAC a domicilio: obligatoria; agencia: si la dio). Esquina, cooperativa, complejo, apto y cómo llegar van en nota_cadete (cadetería) o en la referencia (DAC). No la pongas solo en nota_interna' }, barrio: { type: 'string', description: 'Barrio tal como lo dijo' }, barrio_desconocido: { type: 'boolean', description: 'true si dijo que no sabe el barrio: no se le pregunta más (el barrio no es obligatorio)' },
    nota_cadete: { type: 'string', description: 'Cadetería: datos fijos para llegar que dijo en esta charla (esquina, cooperativa o complejo, apto, timbre, portón, cómo llegar). Nunca el horario ni lo que ya figura en datos_guardados' }, horario_envio: { type: 'string', description: 'Cadetería: horario para ESTE envío, solo si lo dijo o confirmó en esta charla (ej. "No hay quien reciba de 17 a 20"). Queda guardado como horario de preferencia' }, sin_horario: { type: 'boolean', description: 'Cadetería: true si dijo que ya no tiene restricción de horario (se borra el guardado)' }, sin_numero_de_puerta: { type: 'boolean', description: 'Cadetería: true solo si la casa no tiene número de puerta; entonces nota_cadete lleva cómo llegar (frente a qué, color de la casa…)' }, confirma_fuera_de_franja: { type: 'boolean', description: 'Cadetería: true solo si guardar_entrega devolvió horario_fuera_de_franja y la clienta insiste en esa dirección con ese horario igual' }, nota_interna: { type: 'string', description: 'Nota para el equipo sobre este pedido (no la ve el cadete)' }, etiqueta: { type: 'string', description: 'Cadetería: casa, trabajo, mamá… si lo dijo' }, con_cambio: { type: 'boolean', description: 'Cadetería: true si el cadete además lleva o retira un cambio' },
    cobra_todo: { type: 'boolean', description: 'Cadetería: true si la clienta habilitada (datos_guardados.paga_todo_al_cadete de buscar_pedido) dice que le paga todo al cadete al recibir (pedido + envío). false si cambia y lo va a transferir. Si no está habilitada, no lo mandes' },
    envio_transferido: { type: 'number', description: 'Cadetería: el envío que transfirió o dice que va a transferir (la tarifa); 0 si elige pagárselo al cadete. Cuenta como pago si sobra en un pago registrado o si ya pagó el envío aparte; si no, queda pendiente de transferencia' },
    agencia: { type: 'string' }, ciudad: { type: 'string', description: 'Agencia: ciudad o localidad tal como la dijo' }, departamento: { type: 'string', description: 'Agencia: solo si la clienta lo dijo. Si no lo dijo, no lo pongas: la herramienta lo saca de la lista de localidades o te dice qué confirmar. Si lo cambia, se reemplaza toda la dirección anterior' }, modo: { type: 'string', enum: ['agencia', 'domicilio'], description: 'Agencia: domicilio si pide DAC a su casa ("a mi casa", "a domicilio", "a mi dirección") o da su dirección sin nombrar una agencia y confirma que es a su casa; agencia si la retira en la agencia. Sin decirlo, no lo pongas' }, referencia: { type: 'string', description: 'DAC a domicilio: cómo llegar ("atrás del aeropuerto", "casa verde"), si la dio. Opcional' }, confirma_departamento: { type: 'boolean', description: 'Solo true si guardar_entrega te pidió confirmar la localidad y la clienta dijo que sí (o insistió en lo suyo)' }, ci: { type: 'string', description: 'C.I. de quien retira en la agencia' },
    confirma_agencia: { type: 'boolean', description: 'Solo true si guardar_entrega devolvió no_cierra y la clienta confirmó que lo quiere por agencia' },
    nombre_retira: { type: 'string', description: 'Nombre y apellido de quien recibe o retira (agencia: obligatorio, salvo que ya esté en datos_guardados.nombre_envio)' }, horario_retiro: { type: 'string', description: 'Retiro: cuándo dice que pasa, con día y fecha (ej. "sábado 21/11 a las 18")' }, retiro_fecha: { type: 'string', description: 'Retiro: fecha del día que pasa, AAAA-MM-DD, sacada de HOY. Pasala siempre que diga un día' }, retiro_hora: { type: 'string', description: 'Retiro: hora aproximada, HH:MM en 24 hs' } }, required: ['tipo'] } },
  { name: 'dejar_aviso_despacho', description: 'Aviso de una línea para quien arma el paquete en Despacho (paquete de Yharol para mandar junto, lo retira otra persona…). Va en sus pedidos abiertos.', input_schema: { type: 'object', properties: { texto: { type: 'string', description: 'Ej: "Tiene paquete de Yharol: enviar junto"' } }, required: ['texto'] } },
  { name: 'vincular_pedido', description: 'Busca en los vivos de hoy y ayer el pedido de una clienta que escribe desde un número sin pedido y le pone este número.', input_schema: { type: 'object', properties: { num: { type: 'number', description: 'Número de pedido si lo dijo' }, nombre: { type: 'string', description: 'Nombre o usuario de TikTok tal como lo escribió' }, confirmar: { type: 'boolean', description: 'true si estaba confirmando el pedido' }, prenda: { type: 'string', description: 'Lo que dice que compró, si lo dijo' } } } },
  { name: 'guardar_pedido', description: 'Guarda el pedido (que no salga todavía). Decide sola si se puede; si no, avisa a Yanaina.', input_schema: { type: 'object', properties: { hasta: { type: 'string', description: 'AAAA-MM-DD, solo si dijo una fecha' }, junto_con: { type: 'number', description: 'Número del pedido sin pagar con el que tiene que salir (cuando marcar_pagado te pidió preguntarle si lo guardamos para mandarlo junto)' }, insiste: { type: 'boolean', description: 'true solo si ya le ofreciste pagarlo y guardarlo, y igual insiste en guardarlo sin pagar' } } } },
  { name: 'confirmar_pedido', description: 'Marca confirmados sus pedidos del vivo más reciente (últimos 3 días). Sin parámetros.', input_schema: { type: 'object', properties: {} } },
  { name: 'pasar_a_yanaina', description: 'Deja la conversación para Yanaina con el motivo en una línea. Devuelve la frase para la clienta.', input_schema: { type: 'object', properties: { motivo: { type: 'string' }, categoria: { type: 'string', enum: CATEGORIAS, description: 'Obligatoria. pedido = problema con el pedido (desconoce la compra, prenda de más o de menos, mal anotado, reclamo, cancelar o sacar una prenda, número sin pedido que no se pudo vincular) · pago = comprobantes, faltantes, plazo para pagar, pedidos viejos sin marcar pago · entrega = cadetería, agencia, retiro, día de salida, juntar paquetes · cambio = cambio de talle o de prenda · especial = pide algo aparte que no podés resolver (guardar sin pagar, avisar cuando haya algo) · yharol = emprendimiento de Yharol · otros = no entra en ninguna. Si hay más de un tema, el que frena el pedido.' }, en_silencio: { type: 'boolean', description: 'true = no se le escribe a la clienta. Para cambios y pedidos anteriores a Mabel; en lo demás lo controla la herramienta.' }, con_frase_propia: { type: 'boolean', description: 'true si ya le dijiste la frase propia del caso: no devuelve frase de pase' } }, required: ['motivo', 'categoria'] } },
  { name: 'crear_pedido_web', description: 'SOLO para un mensaje del catálogo web (lista de prendas con código, talle y precio). Lee el mensaje tal como llegó, revisa stock, aparta las prendas y crea el pedido. Devuelve total, plazo y qué no queda. Sin parámetros.', input_schema: { type: 'object', properties: {} } },
  { name: 'actualizar_nota', description: 'Reescribe la nota de la clienta: máximo 3 líneas, solo hechos con fecha, sin opiniones ni datos sensibles.', input_schema: { type: 'object', properties: { texto: { type: 'string' } }, required: ['texto'] } },
];

export async function ejecutar(name: string, input: any, ctx: Ctx) {
  ctx.llamadas.push(name);
  switch (name) {
    case 'buscar_pedido': return await buscarPedido(ctx);
    case 'marcar_pagado': return await marcarPagado(ctx, input || {});
    case 'guardar_entrega': return await guardarEntrega(ctx, input || {});
    case 'confirmar_pedido': return await confirmarPedido(ctx);
    case 'dejar_aviso_despacho': return await dejarAvisoDespacho(ctx, input || {});
    case 'vincular_pedido': return await vincularPedido(ctx, input || {});
    case 'guardar_pedido': return await guardarPedidoCli(ctx, input || {});
    case 'pasar_a_yanaina': return await pasarAYanaina(ctx, input?.motivo, !!input?.en_silencio, CATEGORIAS.includes(String(input?.categoria)) ? String(input.categoria) : categoriaDe(input?.motivo), !!input?.con_frase_propia);
    case 'actualizar_nota': return await actualizarNota(ctx, input?.texto);
    case 'crear_pedido_web': return await crearPedidoWeb(ctx, input || {});
    default: return { error: 'Herramienta desconocida' };
  }
}
// 5/11: horarios de retiro por fecha (cargados en la app, Config → Mabel). Siempre con la fecha real, nunca "hoy/mañana" sueltos.
export function horariosRetiroTexto(c: any) {
  const hoy = hoyUY(), dia = (f: string) => { const d = new Date(f + 'T12:00:00Z'); return ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][d.getUTCDay()] + ' ' + d.getUTCDate() + '/' + (d.getUTCMonth() + 1); };
  const hs = (Array.isArray(c.horariosRetiro) ? c.horariosRetiro : []).filter((x: any) => x?.fecha >= hoy && !sinSalida(c, x.fecha, 'retiro')).sort((a: any, b: any) => a.fecha.localeCompare(b.fecha)).slice(0, 14);
  // 18/12 (tanda 1, caso Giu): sin horario para hoy o mañana no se dice "escribinos un día antes": se guarda el día y pasa a Yanaina.
  const manana = new Date(Date.parse(hoy + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10);
  const sinHorario = (dias: string) => 'Si quiere retirar ' + dias + ' y ese día no tiene horario: no des horario; guardá el día con guardar_entrega (retiro_fecha), pasá a Yanaina (entrega, con_frase_propia=true) con "Quiere retirar el <día con nombre y fecha>, ¿qué horario?" y decile "Dale bella, el equipo te confirma el horario para el <día con nombre y fecha> 🫶". Para un día más adelante sin horario: "Dale bella, escribinos un día antes para coordinar".';
  const hmD = 'hoy (' + dia(hoy) + ') o mañana (' + dia(manana) + ')';
  if (!hs.length) return 'HORARIOS DE RETIRO: no hay ninguno cargado. ' + sinHorario(hmD);
  return 'HORARIOS DE RETIRO CARGADOS (decí siempre el día con nombre y fecha): ' + hs.map((x: any) => (x.fecha === hoy ? 'HOY ' : '') + dia(x.fecha) + ': ' + (x.cerrado ? 'sin retiro' : 'de ' + x.desde + ' a ' + x.hasta + ' hs')).join('; ') + '. Para un día que no está en la lista no des horario. ' + sinHorario(hmD);
}

// ─── Cambios (12/12) ──────────────────────────────────────────
// Plazo de 7 días desde que recibió el pedido: agencia = desde que el equipo le mandó la foto del comprobante de envío;
// cadetería = desde el día siguiente a la salida (Grisal); retiro = desde el día que retiró (marcado enviado).
// Zona: cómo recibió sus últimos 3 pedidos (cadetería/retiro = Montevideo; agencia fuera de Montevideo = interior; mezclado o sin datos = preguntar).
export const PLAZO_CAMBIO = 7;
const diasEntre = (desde: string, hasta: string) => Math.round((Date.parse(hasta + 'T12:00:00Z') - Date.parse(desde + 'T12:00:00Z')) / 864e5);
const masUnDia = (f: string) => new Date(Date.parse(f + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10);
const esMvd = (x: any) => /montevideo/i.test(String(x || ''));
export function zonaDeEntregas(ents: { entrega: string; depto?: string; ciudad?: string }[]): 'montevideo' | 'interior' | 'preguntar' {
  const zs = ents.map((e) => e.entrega === 'cadeteria' || e.entrega === 'retiro' ? 'montevideo'
    : e.entrega === 'agencia' ? (esMvd(e.depto) || (!e.depto && esMvd(e.ciudad)) ? 'montevideo' : (e.depto || e.ciudad) ? 'interior' : '') : '');
  if (!zs.length || zs.some((z) => !z)) return 'preguntar';
  return zs.every((z) => z === zs[0]) ? zs[0] as any : 'preguntar';
}
export function plazoCambio(entrega: string, enviado: string | null, salidaCadete: string | null, fotoEquipo: string | null, hoyF: string) {
  if (!enviado) return { recibido: false };
  let desde: string | null = null;
  if (entrega === 'agencia') desde = fotoEquipo || (diasEntre(enviado, hoyF) > 5 ? enviado : null);   // sin la foto: cuenta desde la salida si ya pasaron más de 5 días (como salida_confirmada)
  else if (entrega === 'cadeteria') desde = masUnDia(salidaCadete || enviado);
  else desde = enviado;
  if (!desde) return { recibido: true, en_plazo: true, plazo_corre_desde_el_comprobante: true };   // agencia sin la foto del comprobante todavía: el plazo no empezó
  const dias = Math.max(0, diasEntre(desde, hoyF));
  return { recibido: true, plazo_desde: desde, dias_desde_que_lo_recibio: dias, en_plazo: dias <= PLAZO_CAMBIO };
}
async function cambiosInfo(ctx: Ctx, c: any, en: any[], fotosEquipo: string[], paqDe: Map<string, any>, hoyF: string, cfg: any = {}) {
  const ids = ctx.clientas.map((k) => k.id);
  const { data: todos } = await sb.from('pedidos').select('id,estado,entrega,datos').in('clienta_id', ids).eq('borrado', false).limit(200);
  const fc = (p: any) => String(p.fechas?.enviado || p.fechas?.creado || '');
  const validos = (todos || []).filter((r: any) => r.datos && !r.datos.cambio && !['liberado', 'abandonado'].includes(r.estado) && (r.datos.prendas || []).length)
    .sort((a: any, b: any) => fc(b.datos).localeCompare(fc(a.datos)) || (+b.datos.num || 0) - (+a.datos.num || 0));
  const ult3 = validos.filter((r: any) => r.entrega && r.entrega !== 'sin_definir').slice(0, 3);
  const agIds = ult3.filter((r: any) => r.entrega === 'agencia').map((r: any) => r.id), agDe = new Map<string, any>();
  if (agIds.length) {
    const { data: ks } = await sb.from('paquetes').select('pedidos,datos').eq('borrado', false).eq('tipo', 'agencia').overlaps('pedidos', agIds).limit(20);
    for (const k of ks || []) for (const id of k.pedidos || []) agDe.set(id, k.datos?.envio || {});
  }
  const fichaD = c?.datos || {};
  const zona = zonaDeEntregas(ult3.map((r: any) => ({ entrega: r.entrega, depto: agDe.get(r.id)?.depto || (r.entrega === 'agencia' ? fichaD.depto : ''), ciudad: agDe.get(r.id)?.ciudad || (r.entrega === 'agencia' ? fichaD.ciudad : '') })));
  // último pedido que ya recibió (enviado), el más nuevo
  const env = (en || []).filter((r: any) => !r.datos?.cambio).sort((a: any, b: any) => fc(b.datos).localeCompare(fc(a.datos)));
  const u = env[0];
  let ultimo: any = null;
  if (u) {
    const p = u.datos, ent = entregaEf(p, c), f = p.fechas?.enviado || p.fechas?.listo || null, k = paqDe.get(u.id);
    const tsK = k?.grisalEnviado || k?.grisalCopiado, salida = tsK ? diaSalidaCadete(tsK, cfg) : null; // 29/12: día real de salida (la cadetería pasa a las 9)
    const foto = f ? fotosEquipo.filter((x) => x >= new Date(f + 'T00:00:00-03:00').toISOString()).sort()[0] : undefined;
    const fotoF = foto ? new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(foto)) : null;
    const prendas = (p.prendas || []).flatMap((x: any) => Array(Math.max(1, +x.qty || 1)).fill(String(x.nombre || '').trim())).filter(Boolean);
    ultimo = { numero: p.num, entrega: ent, prendas, una_sola_prenda: prendas.length === 1 ? prendas[0] : null, ...plazoCambio(ent, f, salida, fotoF, hoyF) };
  }
  // 02/01 (prueba): Mabel ve el retiro del cambio por cadete que está abierto (día previsto, forma de pago, si ya está pago o cargado en Grisal).
  const rets = (Array.isArray(c?.datos?.cambiosPend) ? c.datos.cambiosPend : []).filter((x: any) => x && x.estado === 'esperando' && x.retiroCadete?.confirmado)
    .map((x: any) => ({ numero: x.num || null, prenda: x.prenda || null, dia_previsto: x.retiroCadete.diaPrevisto || null, pago: x.retiroCadete.pago || null, envio_pago: !!x.retiroCadete.pagado, cargado_en_grisal: !!x.retiroCadete.cargado, ...(x.retiroCadete.cargado && x.retiroCadete.dia ? { dia_cargado: x.retiroCadete.dia } : {}) }));
  return { zona, ultimos_pedidos_entregas: ult3.map((r: any) => r.entrega), ultimo_pedido_recibido: ultimo, ...(rets.length ? { retiro_por_cadete: rets, que_decir_del_retiro: 'Si pregunta qué día pasa la cadetería: el día cargado si está; si no, el día previsto mientras no llegó; si ya es ese día y no está cargado, "el equipo te confirma el día 🫶". Si eligió transferir y envio_pago es false, pedile el comprobante de los $' + tarifaDe(cfg) + '.' } : {}) };
}
