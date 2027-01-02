// whatsapp-recordatorios (08/12): los recordatorios R1/R2 en un solo lugar.
// - La lista de a quién le llega la arma colaRecordatorio() y es LA MISMA para la vista previa del botón de la app y para el envío
//   automático (así no hay dos criterios).
// - App (sesión de alguien del equipo): {accion:'cola', t} → la lista sin mandar nada · {accion:'enviar', t, tks} → manda a esas clientas.
// - pg_cron cada 5 minutos (cabecera x-recordatorios-clave = Vault 'recordatorios_clave'; antes mabel_ajustes.RECORDATORIOS_CLAVE): {accion:'auto'} → si pasó la hora
//   automática y quedan clientas sin recR1/recR2, manda solo.
// Config recordatorios = { r1:{aviso:'17:00', auto:'17:30'}, r2:{aviso:'10:00', auto:'10:30'}, activo } (pestaña Mabel → Ajustes).
// Sin la clave en Config, o con activo:false, el automático NO manda (la app igual muestra el cartel).
// Registro: config.recordatoriosLog (últimas 40 corridas) → la app avisa "enviado automáticamente a N clientas".
// Este archivo se importa fijado a un commit desde index.ts (como Mabel), junto con tools.ts de Mabel y filtro.ts de whatsapp-enviar.
import { sb, hoyUY, telKeyDe, leerConfig, calcPedido, cargarModelos, pagado, estadoPago, parcialDe } from '../whatsapp-webhook/tools.ts';
import { excluidos, SKIP_TXT } from '../whatsapp-enviar/filtro.ts';
import { equipoEscribio, sinHistorialViejo } from './nuevas.ts';

const TZ = 'America/Montevideo';
export const HORA_LIBERAR = 16;          // igual que CORTES.horaLiberar (negocio.js) y tools.ts: el R2 no sale desde esta hora
export const TOPE = 100;                 // más que esto en una corrida automática: no manda y avisa en rojo
const TANDA = 15;
export const REC_DEF = { r1: { aviso: '17:00', auto: '17:30' }, r2: { aviso: '10:00', auto: '10:30' }, activo: false };
const PLANTILLA: Record<number, { nombre: string; campo: 'recR1' | 'recR2'; n: number; texto: (v: string[]) => string }> = {
  1: { nombre: 'emma_recordatorio_1', campo: 'recR1', n: 3, texto: (v) => `Hola ${v[0]}! 💛 Este es un mensaje automático de Emma Indumentaria. Hoy es el último día para abonar tu pedido #${v[1]} por $${v[2]}. Si ya pagaste, ignorá este mensaje.` },
  2: { nombre: 'emma_recordatorio_2', campo: 'recR2', n: 2, texto: (v) => `Hola ${v[0]}! Este es un mensaje automático de Emma Indumentaria. Tu pedido #${v[1]} era para abonar hasta ayer. Podés pagarlo hasta hoy a las 16:00; después se libera y no podemos volver a apartarte esas prendas.` },
};

// ─── Horas (siempre en Montevideo) ───────────────────────────────
const hhmm = (s: any, def: string) => /^\d{1,2}:\d{2}$/.test(String(s || '')) ? String(s).padStart(5, '0') : def;
export function recCfg(cfg: Record<string, any>) {
  const c = cfg?.recordatorios && typeof cfg.recordatorios === 'object' ? cfg.recordatorios : {};
  return {
    r1: { aviso: hhmm(c.r1?.aviso, REC_DEF.r1.aviso), auto: hhmm(c.r1?.auto, REC_DEF.r1.auto) },
    r2: { aviso: hhmm(c.r2?.aviso, REC_DEF.r2.aviso), auto: hhmm(c.r2?.auto, REC_DEF.r2.auto) },
    activo: c.activo === true,
  };
}
/** "HH:MM" de ahora en Montevideo (se puede fijar para probar). */
export function horaUY(ms = Date.now()): string {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
  return (p.find((x) => x.type === 'hour')?.value || '00').padStart(2, '0') + ':' + (p.find((x) => x.type === 'minute')?.value || '00');
}
const fechaUY = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(ms));
export const sumarDiasISO = (iso: string, d: number) => { const x = new Date(iso + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };
/** Fecha de pago de los lives de cada recordatorio: R1 = hoy, R2 = ayer. */
export const recFecha = (t: number, hoy: string) => t === 1 ? hoy : sumarDiasISO(hoy, -1);
/** ¿Se puede mandar ahora? El R2 no sale desde las 16:00 (el plazo venció y sería engañoso). */
export function recVentana(t: number, hora: string) {
  if (t === 2 && hora >= String(HORA_LIBERAR).padStart(2, '0') + ':00') return { ok: false, motivo: `Pasaron las ${HORA_LIBERAR}:00: el plazo ya venció, el R2 sería engañoso` };
  return { ok: true, motivo: '' };
}

// ─── La lista (una sola regla para el botón y el automático) ───────
export function nombresPedidos(nums: number[]) {
  const n = [...nums].sort((a, b) => a - b).map((x, i) => i === 0 ? String(x) : '#' + x);
  return n.length < 2 ? n[0] : n.slice(0, -1).join(', ') + ' y ' + n[n.length - 1];
}
const plata = (n: number) => Math.round(+n || 0).toLocaleString('es-UY');
export type Grupo = { tk: string; tel: string; nombre: string; cids: string[]; pedidos: { id: string; num: number; liveId: string }[]; total: number; parcial?: number };
export type Cola = { t: number; fecha: string; lives: { id: string; nombre: string; fecha: string }[]; grupos: Grupo[]; afuera: Record<string, number>; salteadas?: Salteada[] };
/** Nueva callada a la que ya le escribió el equipo: no le sale el R1 de ese día (nuevas.ts). */
export type Salteada = { tk: string; pedidos: string[]; nums: number[]; equipo: string; motivo: string };

/**
 * Pedidos sin pago registrado de los lives con fecha de pago = la del recordatorio (R1 hoy, R2 ayer).
 * SÍ: sin pago, aunque la conversación la tenga Yanaina, y también los que pagan al retirar (decisión del 13/11).
 * NO: con pago · guardados sin pagar con plazo vigente · plazo libre (pedido o clienta) · ya recibieron este recordatorio ·
 *     sin teléfono · números del equipo · derivado de pago abierto o comprobante (foto/PDF) después del total.
 * Una clienta (un teléfono) con varios pedidos recibe UN mensaje.
 */
export async function colaRecordatorio(t: number, A: Record<string, string>, hoy = hoyUY()): Promise<Cola> {
  const fecha = recFecha(t, hoy), campo = PLANTILLA[t].campo;
  const afuera: Record<string, number> = { guardados: 0, plazoLibre: 0, sinTel: 0, yaMandado: 0, equipo: 0, pago: 0 };
  const { data: lv, error: eL } = await sb.from('lives').select('id,nombre,fecha,datos').eq('borrado', false).eq('datos->>fechaPagoISO', fecha);
  if (eL) throw new Error('lives: ' + eL.message);
  // 10/12 · Modo limpieza (config.modoLimpieza, prendido salvo false): solo vivos del 09/12 en adelante (las liberaciones sin aviso siguen con corte 10/12).
  const { data: ml } = await sb.from('config').select('valor').eq('clave', 'modoLimpieza').maybeSingle();
  const limpieza = ml?.valor !== false;
  const lives = (lv || []).filter((l: any) => l.datos?.tipo !== 'ventas' && (!limpieza || String(l.fecha || l.datos?.fecha || '').slice(0, 10) >= '2026-12-09'));
  const out: Cola = { t, fecha, lives: lives.map((l: any) => ({ id: l.id, nombre: l.nombre || l.datos?.nombre || '', fecha: l.fecha || l.datos?.fecha || '' })), grupos: [], afuera };
  if (!lives.length) return out;
  // 30/12 (revisión de plata): calcPedido lee el % del vivo en live.datos.descuento, así que va el vivo entero (antes iba solo datos y el R1 cobraba sin el descuento).
  const liveDe = new Map(lives.map((l: any) => [l.id, { ...l, datos: l.datos || {} }]));
  const { data: ped, error: eP } = await sb.from('pedidos').select('id,live_id,clienta_id,num,estado,datos').eq('borrado', false).in('live_id', [...liveDe.keys()]).in('estado', ['pendiente', 'listo', 'guardado']);
  if (eP) throw new Error('pedidos: ' + eP.message);
  const filas = (ped || []).filter((r: any) => r.datos && !r.datos.cambio && Array.isArray(r.datos.prendas) && r.datos.prendas.length && !pagado(r.datos));
  const cids = [...new Set(filas.map((r: any) => r.clienta_id).filter(Boolean))];
  const cli = new Map<string, any>();
  for (let i = 0; i < cids.length; i += 200) {
    const { data } = await sb.from('clientas').select('id,nombre,tel_key,datos').in('id', cids.slice(i, i + 200));
    (data || []).forEach((c: any) => cli.set(c.id, c));
  }
  await cargarModelos(filas);
  const porTel = new Map<string, Grupo>();
  for (const r of filas) {
    const p = r.datos, c = cli.get(r.clienta_id) || null;
    const ep = estadoPago(p, c);
    if (ep === 'guardado_sin_pagar' && (!p.guardadoSinPagar?.hasta || p.guardadoSinPagar.hasta >= hoy)) { afuera.guardados++; continue; }
    if (p.plazoLibre || c?.datos?.plazoLibre) { afuera.plazoLibre++; continue; }
    if (p.cadeteCobraTodo) { afuera.plazoLibre++; continue; } // 30/12: le paga todo al cadete al recibir
    // 30/12 (prueba de la reescritura, PZ4): avisó que retira dentro del plazo (hasta el día siguiente a la fecha de pago): no se le recuerda
    // (si el día de retiro ya pasó y no vino ni pagó, el recordatorio sale)
    if (p.retiroCuando?.fecha && String(p.retiroCuando.fecha) >= hoy && String(p.retiroCuando.fecha) <= new Date(Date.parse(fecha + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10)) { afuera.retira = (afuera.retira || 0) + 1; continue; }
    if (p[campo]) { afuera.yaMandado++; continue; }
    const tel = String(c?.datos?.tel || ''), tk = telKeyDe(tel);
    if (tk.length !== 8) { afuera.sinTel++; continue; }
    const total = calcPedido(p, liveDe.get(r.live_id)).total;
    let g = porTel.get(tk);
    if (!g) { g = { tk, tel, nombre: String(c?.datos?.nombre || c?.nombre || '').trim(), cids: [], pedidos: [], total: 0 }; porTel.set(tk, g); }
    if (c && !g.cids.includes(c.id)) g.cids.push(c.id);
    g.pedidos.push({ id: r.id, num: +p.num || +r.num || 0, liveId: r.live_id });
    g.total += total;
    const pa = parcialDe(p); if (pa > 0) g.parcial = (g.parcial || 0) + pa; // 10/12: pagó una parte: el recordatorio dice lo que falta
  }
  // 10/12 (chat madre): también los números de config.equipoNumeros (Yoan, Yanaina) quedan afuera.
  const eqNums = ((await leerConfig()).equipoNumeros || []).map((x: any) => String(x?.tel || '')).filter(Boolean);
  const A2 = { ...A, MABEL_EQUIPO: [A.MABEL_EQUIPO, Deno.env.get('MABEL_EQUIPO'), ...eqNums].filter(Boolean).join(',') };
  const ex = await excluidos(sb, A2, [...porTel.keys()], new Set([...porTel].filter(([, g]) => (g.parcial || 0) > 0).map(([tk]) => tk)));
  // 30/12 (chats reales #37): si Mabel le preguntó hace menos de 2 h si libera el pedido y espera su sí, la plantilla no sale.
  if (porTel.size) {
    const { data: cv } = await sb.from('conversaciones').select('id,datos').in('id', [...porTel.keys()]);
    const hace2h = new Date(Date.now() - 2 * 3600e3).toISOString();
    for (const c of cv || []) if (c?.datos?.liberarPend?.ts && String(c.datos.liberarPend.ts) >= hace2h && !ex.get(c.id)) ex.set(c.id, 'liberando');
  }
  // 02/01: nueva callada a la que ya le escribió el equipo (config.nuevasCalladas, apagada salvo activo:true). Solo el R1.
  const salt = t === 1 ? await nuevasEscritas([...porTel.values()].filter((g) => !ex.get(g.tk)), filas, cli, new Map(out.lives.map((l) => [l.id, l.fecha])), hoy) : new Map<string, Salteada>();
  for (const [tk, g] of porTel) {
    const m = ex.get(tk);
    if (m) { afuera[m] = (afuera[m] || 0) + g.pedidos.length; continue; }
    const sa = salt.get(tk);
    if (sa) { afuera.nuevaEscrita = (afuera.nuevaEscrita || 0) + g.pedidos.length; (out.salteadas ||= []).push(sa); continue; }
    out.grupos.push(g);
  }
  out.grupos.sort((a, b) => Math.min(...a.pedidos.map((p) => p.num)) - Math.min(...b.pedidos.map((p) => p.num)));
  return out;
}
/** Nuevas calladas de la cola a las que ya les escribió el equipo (regla en nuevas.ts). Ante cualquier duda o error devuelve vacío: el R1 sale igual. */
async function nuevasEscritas(grupos: Grupo[], filas: any[], cli: Map<string, any>, fechaLive: Map<string, string>, hoy: string): Promise<Map<string, Salteada>> {
  const out = new Map<string, Salteada>();
  try {
    const cfg = await leerConfig();
    if (cfg.nuevasCalladas?.activo !== true || !grupos.length) return out;
    const ped = new Map(filas.map((r: any) => [r.id, r]));
    // Con el total mandado, sin pago a cuenta y que no haya quedado en pagar al retirar
    const cand = grupos.filter((g) => !(g.parcial && g.parcial > 0) && g.pedidos.every((x) => { const r: any = ped.get(x.id); return r?.datos?.totalAPI && estadoPago(r.datos, cli.get(r.clienta_id)) !== 'al_retirar'; }));
    if (!cand.length) return out;
    // Todas las fichas de ese teléfono: con una que ya compró (o con historial viejo) no es nueva
    const { data: fichas, error: e1 } = await sb.from('clientas').select('id,tel_key,datos').eq('borrado', false).in('tel_key', cand.map((g) => g.tk));
    if (e1) throw new Error(e1.message);
    const telDe = new Map<string, string>((fichas || []).map((c: any) => [c.id, c.tel_key]));
    cand.forEach((g) => g.cids.forEach((id) => telDe.set(id, g.tk)));
    const { data: peds, error: e2 } = await sb.from('pedidos').select('clienta_id,live_id').eq('borrado', false).in('clienta_id', [...telDe.keys()]).limit(1000);
    if (e2) throw new Error(e2.message);
    const { data: lvs, error: e3 } = await sb.from('lives').select('id,fecha').eq('borrado', false).in('id', [...new Set((peds || []).map((p: any) => p.live_id))]);
    if (e3) throw new Error(e3.message);
    const fec = new Map<string, string>([...(lvs || []).map((l: any) => [l.id, String(l.fecha || '').slice(0, 10)] as [string, string]), ...fechaLive]);
    const nuevas = cand.filter((g) => {
      const ult = g.pedidos.map((x) => String(fec.get(x.liveId) || '').slice(0, 10)).sort().pop() || '';
      return !!ult && !(fichas || []).some((c: any) => c.tel_key === g.tk && !sinHistorialViejo(c)) && !(peds || []).some((p: any) => telDe.get(p.clienta_id) === g.tk && !!fec.get(p.live_id) && String(fec.get(p.live_id)).slice(0, 10) < ult);
    });
    const horaR1 = Date.parse(`${hoy}T${recCfg(cfg).r1.auto}:00-03:00`);
    for (const g of nuevas) {
      const totales = g.pedidos.map((x) => String(ped.get(x.id).datos.totalAPI));
      const { data: ms, error } = await sb.from('mabel_mensajes').select('direccion,tipo,texto,creado').eq('tel_key', g.tk).in('direccion', ['in', 'echo']).gt('creado', [...totales].sort()[0]).order('creado', { ascending: true }).limit(500);
      if (error) continue;
      const eq = equipoEscribio(ms || [], totales, horaR1);
      if (eq) out.set(g.tk, { tk: g.tk, pedidos: g.pedidos.map((x) => x.id), nums: g.pedidos.map((x) => x.num), equipo: eq, motivo: 'nueva que no contestaba: ya le escribió el equipo' });
    }
  } catch (e) { console.error('nuevas calladas:', (e as Error).message || e); return new Map(); }
  return out;
}
export const recVars = (t: number, g: Grupo) => {
  const nom = g.nombre || 'bella', n = nombresPedidos(g.pedidos.map((p) => p.num));
  // 10/12 (Yoan): con pago parcial, R1 dice lo que falta ("por $1.190 (lo que falta; ya recibimos $690)") y R2 lo suma al número de pedido.
  const pa = g.parcial || 0, falta = Math.max(0, g.total - pa);
  if (pa > 0) return t === 1 ? [nom, n, plata(falta) + ' (lo que falta; ya recibimos $' + plata(pa) + ')'] : [nom, n + ' (te faltan $' + plata(falta) + ')'];
  return t === 1 ? [nom, n, plata(g.total)] : [nom, n];
};

// ─── Envío ─────────────────────────────────────────────────────────
type Res = { tk: string; ok: boolean; id?: string; error?: string; pedidos: string[]; marca?: any };
async function mandarUno(A: Record<string, string>, t: number, g: Grupo, por: string, auto: boolean): Promise<Res> {
  const p = PLANTILLA[t], vars = recVars(t, g).map((x) => String(x ?? '').replace(/\s*\n+\s*/g, ' · ').trim());
  const pids = g.pedidos.map((x) => x.id);
  if (vars.length !== p.n || vars.some((x) => !x)) return { tk: g.tk, ok: false, error: 'faltan datos', pedidos: pids };
  if (Deno.env.get('RECORDATORIOS_SIMULAR') === '1' || A.RECORDATORIOS_SIMULAR === '1') {   // base de prueba: no sale nada por WhatsApp
    const marca = { ts: new Date().toISOString(), auto, por, simulado: true };
    await sb.rpc('marcar_recordatorio', { p_ids: pids, p_campo: p.campo, p_valor: marca });
    return { tk: g.tk, ok: true, id: 'simulado', pedidos: pids, marca };
  }
  try {
    const r = await fetch(`${A.WHATSAPP_API_BASE || 'https://api.dualhook.com/v25.0'}/${A.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: 'POST', headers: { Authorization: `Bearer ${Deno.env.get('WHATSAPP_TOKEN')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: '598' + g.tk, type: 'template', template: { name: p.nombre, language: { code: 'es' }, components: [{ type: 'body', parameters: vars.map((x) => ({ type: 'text', text: x })) }] } }),
    });
    const jr = await r.json().catch(() => ({}));
    const wamid = jr?.messages?.[0]?.id;
    if (!r.ok || !wamid) return { tk: g.tk, ok: false, error: jr?.error?.message || ('HTTP ' + r.status), pedidos: pids };
    const marca = { ts: new Date().toISOString(), auto, por };
    await sb.from('mabel_mensajes').insert({ id: wamid, tel_key: g.tk, wa_id: '598' + g.tk, direccion: 'out', tipo: 'plantilla', texto: p.texto(vars), media: { plantilla: p.nombre, por, auto }, procesado: true });
    const { error } = await sb.rpc('marcar_recordatorio', { p_ids: pids, p_campo: p.campo, p_valor: marca });
    return { tk: g.tk, ok: true, id: wamid, pedidos: pids, marca, ...(error ? { error: 'salió, pero no se pudo marcar: ' + error.message } : {}) };
  } catch (e) { return { tk: g.tk, ok: false, error: String((e as Error).message || e), pedidos: pids }; }
}
async function mandar(A: Record<string, string>, t: number, grupos: Grupo[], por: string, auto: boolean) {
  const res: Res[] = [];
  for (let i = 0; i < grupos.length; i += TANDA) res.push(...await Promise.all(grupos.slice(i, i + TANDA).map((g) => mandarUno(A, t, g, por, auto))));
  return res;
}

// ─── Registro (config.recordatoriosLog) ─────────────────────────────
async function anotar(e: Record<string, any>) {
  const { data } = await sb.from('config').select('valor').eq('clave', 'recordatoriosLog').maybeSingle();
  const prev = Array.isArray(data?.valor) ? data!.valor : [];
  const lista = [...prev, { ts: new Date().toISOString(), ...e }].slice(-40);
  await sb.from('config').upsert({ clave: 'recordatoriosLog', valor: lista, actualizado: new Date().toISOString() }, { onConflict: 'clave' });
}
/** Deja en el registro, una sola vez por día y pedido, a quién no le salió el R1 automático y por qué. */
async function anotarSalteadas(t: number, q: Cola) {
  if (!q.salteadas?.length) return;
  const { data } = await sb.from('config').select('valor').eq('clave', 'recordatoriosLog').maybeSingle();
  const ya = new Set<string>((Array.isArray(data?.valor) ? data!.valor : []).filter((x: any) => x?.t === t && x.fecha === q.fecha).flatMap((x: any) => (x.salteadas || []).flatMap((s: any) => s.pedidos || [])));
  const nuevas = q.salteadas.filter((s) => s.pedidos.some((id) => !ya.has(id)));
  if (nuevas.length) await anotar({ t, fecha: q.fecha, auto: true, salteadas: nuevas.map(({ pedidos, nums, equipo, motivo }) => ({ pedidos, nums, equipo, motivo })) });
}
/** Teléfonos que fallaron en una corrida automática para ese recordatorio: no se reintentan solos (queda para el botón). */
async function fallidosAuto(t: number, fecha: string) {
  const { data } = await sb.from('config').select('valor').eq('clave', 'recordatoriosLog').maybeSingle();
  const s = new Set<string>();
  (Array.isArray(data?.valor) ? data!.valor : []).forEach((x: any) => { if (x && x.auto && x.t === t && x.fecha === fecha) (x.fallidos || []).forEach((k: string) => s.add(k)); });
  return s;
}
const resumen = (t: number, q: Cola, res: Res[], auto: boolean, por: string) => ({
  t, fecha: q.fecha, auto, por, lives: q.lives.map((l) => ({ id: l.id, nombre: l.nombre, fecha: l.fecha })),
  enviados: res.filter((r) => r.ok).length, fallaron: res.filter((r) => !r.ok).length, fallidos: res.filter((r) => !r.ok).map((r) => r.tk),
  errores: res.filter((r) => !r.ok).slice(0, 10).map((r) => r.tk.slice(-3) + ': ' + String(r.error || '').slice(0, 80)),
});

// ─── El automático ──────────────────────────────────────────────────
export async function correrAuto(A: Record<string, string>, ahora = Date.now()) {
  const cfg = await leerConfig(), rc = recCfg(cfg), hora = horaUY(ahora), hoy = fechaUY(ahora), hechos: any[] = [];
  if (!rc.activo) return [{ motivo: 'automático apagado (solo cartel)' }];
  if (!await tomarCandado()) return [{ motivo: 'otra corrida en curso' }];
  try {
    for (const t of [1, 2]) {
      const h = t === 1 ? rc.r1 : rc.r2;
      if (hora < h.auto) { hechos.push({ t, motivo: 'todavía no es la hora (' + h.auto + ')' }); continue; }
      const v = recVentana(t, hora); if (!v.ok) { hechos.push({ t, motivo: v.motivo }); continue; }
      // 10/12: el R1 automático no sale de noche (desde las 21:00): una publicación después del vivo no dispara recordatorios atrasados.
      if (t === 1 && hora >= '21:00') { hechos.push({ t, motivo: 'Pasaron las 21:00: el R1 automático no sale de noche' }); continue; }
      const q = await colaRecordatorio(t, A, hoy);
      if (!q.lives.length) { hechos.push({ t, motivo: 'ningún live con esa fecha de pago' }); continue; }
      await anotarSalteadas(t, q).catch((e) => console.error('salteadas:', e));
      const fall = await fallidosAuto(t, q.fecha), grupos = q.grupos.filter((g) => !fall.has(g.tk));
      if (!grupos.length) { hechos.push({ t, motivo: 'nadie para avisar' }); continue; }
      if (grupos.length > TOPE) {
        const ya = (Array.isArray(cfg.recordatoriosLog) ? cfg.recordatoriosLog : []).some((x: any) => x?.frenado && x.t === t && x.fecha === q.fecha);
        if (!ya) await anotar({ t, fecha: q.fecha, auto: true, frenado: 'tope', n: grupos.length, lives: q.lives });
        hechos.push({ t, motivo: `frenado: ${grupos.length} mensajes (tope ${TOPE})` }); continue;
      }
      const res = await mandar(A, t, grupos, 'automático', true);
      await anotar(resumen(t, q, res, true, 'automático'));
      hechos.push({ t, enviados: res.filter((r) => r.ok).length, fallaron: res.filter((r) => !r.ok).length });
    }
  } finally { await soltarCandado(); }
  return hechos;
}
const tomarCandado = async () => { const { data, error } = await sb.rpc('tomar_candado', { p_nombre: 'recordatorios', p_segundos: 300 }); return !error && data === true; };
const soltarCandado = async () => { await sb.rpc('soltar_candado', { p_nombre: 'recordatorios' }); };

// ─── Servidor ───────────────────────────────────────────────────────
const j = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' } });
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return j({});
  const { data: aj } = await sb.from('mabel_ajustes').select('clave,valor');
  const A = Object.fromEntries((aj || []).map((r: any) => [r.clave, String(r.valor || '')]));
  const body = await req.json().catch(() => ({}));
  // pg_cron
  const ck = req.headers.get('x-recordatorios-clave');
  if (ck) {
    // 10/12 (SEG-02, paso 7): la clave vive en Vault ('recordatorios_clave'); la base solo responde sí/no. mabel_ajustes queda de respaldo mientras exista.
    const okAj = !!A.RECORDATORIOS_CLAVE && A.RECORDATORIOS_CLAVE.length >= 24 && ck === A.RECORDATORIOS_CLAVE;
    const okVault = !okAj && ck.length >= 24 && (await sb.rpc('clave_ok', { p_nombre: 'recordatorios_clave', p_clave: ck }).then((r: any) => r.data === true, () => false));
    if (!okAj && !okVault) return j({ ok: false, error: 'clave' }, 403);
    // {accion:'cola', t}: la lista de hoy SIN mandar nada (para revisarla desde la base, ej. con net.http_post)
    if (body.accion === 'cola') { try { const t = +body.t === 2 ? 2 : 1; return j({ ok: true, cola: await colaRecordatorio(t, A), hora: horaUY(), ventana: recVentana(t, horaUY()) }); } catch (e) { return j({ ok: false, error: String((e as Error).message || e) }, 500); } }
    try { return j({ ok: true, hechos: await correrAuto(A) }); } catch (e) { return j({ ok: false, error: String((e as Error).message || e) }, 500); }
  }
  // App: solo alguien del equipo con sesión
  const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: u } = await sb.auth.getUser(jwt);
  if (!u?.user) return j({ ok: false, error: 'sin sesión' }, 401);
  const { data: m } = await sb.from('miembros').select('user_id').eq('user_id', u.user.id).maybeSingle();
  if (!m) return j({ ok: false, error: 'no es del equipo' }, 403);
  const t = +body.t === 2 ? 2 : 1, hora = horaUY();
  try {
    if (body.accion === 'cola') {
      const q = await colaRecordatorio(t, A);
      return j({ ok: true, cola: q, ventana: recVentana(t, hora), hora, skipTxt: SKIP_TXT });
    }
    if (body.accion === 'enviar') {
      const v = recVentana(t, hora); if (!v.ok) return j({ ok: false, error: v.motivo });
      const tks = new Set((Array.isArray(body.tks) ? body.tks : []).map((x: any) => String(x)));
      if (!tks.size) return j({ ok: false, error: 'nadie elegido' }, 400);
      if (!await tomarCandado()) return j({ ok: false, error: 'Se están mandando recordatorios en este momento (automático u otro celular). Probá en un par de minutos.' });
      try {
        const q = await colaRecordatorio(t, A);   // se vuelve a armar: si alguien pagó o ya lo recibió, no sale
        const grupos = q.grupos.filter((g) => tks.has(g.tk)).slice(0, 120);
        if (!grupos.length) return j({ ok: true, res: [], nota: 'Ya no queda nadie para avisar' });
        const por = u.user.email || u.user.id;
        const res = await mandar(A, t, grupos, por, false);
        await anotar(resumen(t, q, res, false, por));
        return j({ ok: true, res, campo: PLANTILLA[t].campo });
      } finally { await soltarCandado(); }
    }
    return j({ ok: false, error: 'acción desconocida' }, 400);
  } catch (e) { return j({ ok: false, error: String((e as Error).message || e) }, 500); }
});
