// Envíos de cadetería no entregados (09/12/2026). Lo usan la función grisal-envios (correo de Grisal y pg_cron) y Mabel (app.ts:
// herramienta novedad_envio, texto del caso en el contexto y los mensajes que manda Grisal).
//
// Cómo funciona el correo de Grisal: es una LISTA DE CASOS ABIERTOS. Todo envío "No entregado" o "Reprogramado" aparece todas las
// noches hasta que Grisal le cambia el estado. Por eso un caso solo dispara algo cuando es NUEVO o CAMBIA de estado (o de día de
// reprogramación). Si deja de aparecer, se cierra como resuelto.
//
// Tabla envios_casos (id, datos): un caso por paquete (id 'ec' + id del paquete; sin paquete: 'ec-t' + teléfono).
// Tabla envios_correos (id del correo de Gmail): cada correo recibido, para no procesarlo dos veces y poder revisarlo.
// Config grisalEnvios = { activo, whatsapp (número de Grisal), avisosTel (número de Yoan) } · pestaña Mabel → Ajustes.
// Vault: grisal_clave (la usan el Apps Script y pg_cron; antes mabel_ajustes.GRISAL_CORREO_CLAVE) · mabel_ajustes: · GRISAL_SIMULAR = 1 (base de prueba: no sale nada por WhatsApp).
import { sb, hoyUY, telKeyDe, leerConfig, registrarDerivado } from './tools.ts';
import { leerCorreo, zonaDe, franjaTxt, finFranja, diaTxt, sumarDias, proxDiaCadete, entregaCadete, revisarDireccion, parecido, telKey8, SIN_CADETERIA, type Bloque, type Zona } from './grisal.ts';
import { PLANTILLAS_ENVIOS as PL, varOk } from '../whatsapp-plantillas.ts';

const TZ = 'America/Montevideo';
export const HORA_TOPE = '22:30';          // después de esta hora no se le escribe a la clienta: queda para las 8:00
export const HORA_MANANA = '08:00';
export const HORA_RECORDATORIO = '10:30';
export const HORA_ALERTA = '11:30';
export const DIAS_DEPOSITO = 3;            // Grisal guarda el paquete 3 días: la nueva fecha no puede pasarse de eso
const VENTANA_MS = 23.5 * 3600e3;          // ventana de 24 h de WhatsApp (con margen)

export const horaUY = (ms = Date.now()) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
export const fechaUY = (ms = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(ms));
const horaCorta = (iso: string) => { try { return new Intl.DateTimeFormat('es-UY', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)).replace(',', ''); } catch (_) { return ''; } };
const telLegible = (tk: string) => tk.length === 8 ? '0' + tk.slice(0, 2) + ' ' + tk.slice(2, 5) + ' ' + tk.slice(5) : tk;
const primerNombre = (s: unknown) => { const w = String(s || '').trim().split(/\s+/)[0] || ''; return w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : ''; };

// ─── Ajustes ─────────────────────────────────────────────────────
export type Ajustes = Record<string, string>;
export async function leerAjustes(): Promise<Ajustes> {
  const { data } = await sb.from('mabel_ajustes').select('clave,valor');
  return Object.fromEntries((data || []).map((r: any) => [r.clave, String(r.valor || '')]));
}
export function cfgEnvios(cfg: Record<string, any>) {
  const g = cfg?.grisalEnvios && typeof cfg.grisalEnvios === 'object' ? cfg.grisalEnvios : {};
  return { activo: g.activo === true, grisalTk: telKeyDe(String(g.whatsapp || '')), avisosTk: telKeyDe(String(g.avisosTel || '')) };
}
/** Teléfono (8 dígitos) de Grisal, para que Mabel no le conteste como a una clienta. */
export async function grisalTk(): Promise<string> { try { return cfgEnvios(await leerConfig()).grisalTk; } catch (_) { return ''; } }
const simular = (A: Ajustes) => Deno.env.get('GRISAL_SIMULAR') === '1' || A.GRISAL_SIMULAR === '1';

// ─── WhatsApp ────────────────────────────────────────────────────
export async function api(A: Ajustes, body: any) {
  const base = (A.WHATSAPP_API_BASE || Deno.env.get('WHATSAPP_API_BASE') || 'https://graph.facebook.com/v21.0').replace(/\/+$/, '');
  const r = await fetch(`${base}/${A.WHATSAPP_PHONE_NUMBER_ID || Deno.env.get('WHATSAPP_PHONE_NUMBER_ID')}/messages`, {
    method: 'POST', headers: { Authorization: `Bearer ${Deno.env.get('WHATSAPP_TOKEN') || A.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ messaging_product: 'whatsapp', ...body }),
  });
  const j = await r.json().catch(() => ({}));
  const id = j?.messages?.[0]?.id;
  if (!r.ok || !id) throw new Error(j?.error?.message || ('HTTP ' + r.status));
  return String(id);
}
export async function ultimaEntrada(tk: string): Promise<number> {
  const { data } = await sb.from('mabel_mensajes').select('creado').eq('tel_key', tk).eq('direccion', 'in').order('creado', { ascending: false }).limit(1);
  return data?.[0] ? Date.parse(data[0].creado) : 0;
}
export type Envio = { ok: boolean; id?: string; via?: 'texto' | 'plantilla' | 'simulado'; plantilla?: string; texto: string; error?: string; ts: string };
/** Manda a `tk`: texto libre si escribió en las últimas 24 h; si no, la plantilla. Queda en mabel_mensajes (historial de Mabel). */
export async function mandar(A: Ajustes, tk: string, clave: string, vars: string[], meta: Record<string, any> = {}): Promise<Envio> {
  const p = PL[clave], v = vars.map(varOk), texto = p.texto(v), ts = new Date().toISOString();
  if (tk.length !== 8) return { ok: false, texto, error: 'sin teléfono', ts };
  if (v.length !== p.n || v.some((x) => !x)) return { ok: false, texto, error: 'faltan datos para la plantilla', ts };
  const abierta = Date.now() - await ultimaEntrada(tk) < VENTANA_MS;
  try {
    let id: string, via: Envio['via'];
    if (simular(A)) { id = 'sim' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); via = 'simulado'; }
    else if (abierta) { id = await api(A, { to: '598' + tk, type: 'text', text: { body: texto, preview_url: false } }); via = 'texto'; }
    else { id = await api(A, { to: '598' + tk, type: 'template', template: { name: p.nombre, language: { code: 'es' }, components: [{ type: 'body', parameters: v.map((x) => ({ type: 'text', text: x })) }] } }); via = 'plantilla'; }
    await sb.from('mabel_mensajes').insert({ id, tel_key: tk, wa_id: '598' + tk, direccion: 'out', tipo: via === 'plantilla' ? 'plantilla' : 'text', texto, media: { ...meta, ...(via === 'plantilla' ? { plantilla: p.nombre } : {}), ...(via === 'simulado' ? { simulado: true } : {}) }, procesado: true });
    return { ok: true, id, via, ...(via === 'plantilla' ? { plantilla: p.nombre } : {}), texto, ts };
  } catch (e) { return { ok: false, texto, error: String((e as Error).message || e).slice(0, 200), ts }; }
}

// ─── Alertas (pestaña Mabel + aviso al número de Yoan) ─────────────
export async function alertar(A: Ajustes, texto: string, telKey = '', clienta: any = null) {
  const cfg = await leerConfig(), ce = cfgEnvios(cfg);
  const tk = telKey || ce.grisalTk || '00000000';
  const dv = await registrarDerivado(tk, clienta, '🚚 ' + texto, 'entrega', true, 'grisal').catch(() => null);
  let yoan: Envio | null = null;
  if (ce.avisosTk) yoan = await mandar(A, ce.avisosTk, 'emma_aviso_equipo', [texto.slice(0, 600)], { aviso: true });
  return { derivado: !!dv, yoan: yoan ? (yoan.ok ? 'ok' : yoan.error) : 'sin número' };
}

// ─── Casos ───────────────────────────────────────────────────────
export type Caso = Record<string, any>;
export async function leerCaso(id: string): Promise<Caso | null> {
  const { data } = await sb.from('envios_casos').select('datos').eq('id', id).maybeSingle();
  return data?.datos || null;
}
export async function guardarCaso(c: Caso) {
  c.actualizado = new Date().toISOString();
  const { error } = await sb.from('envios_casos').upsert({ id: c.id, datos: c, borrado: false, actualizado: c.actualizado }, { onConflict: 'id' });
  if (error) throw new Error('envios_casos: ' + error.message);
}
export async function casosAbiertosDe(telKey: string): Promise<Caso[]> {
  const { data } = await sb.from('envios_casos').select('datos').eq('borrado', false).eq('datos->>telKey', telKey).eq('datos->>abierto', 'true').limit(5);
  return (data || []).map((r: any) => r.datos);
}

// ─── Buscar el paquete de un bloque del correo ─────────────────────
// Por número de orden cuando el correo lo traiga; si no, por teléfono entre las cadeterías pasadas a Grisal en los últimos 10 días.
// Más de uno: desempata nombre y dirección; si siguen empatados, el más nuevo.
async function buscarPaquete(b: Bloque): Promise<{ k: any; cli: any } | null> {
  const desde = new Date(Date.now() - 10 * 864e5).toISOString();
  const { data } = await sb.from('paquetes').select('id,fecha,pedidos,grisal_orden,datos').eq('borrado', false).eq('tipo', 'cadeteria').gte('fecha', desde).order('fecha', { ascending: false }).limit(400);
  const ks = (data || []).map((r: any) => ({ ...(r.datos || {}), id: r.id, fecha: r.fecha, pedidos: r.pedidos || r.datos?.pedidos || [], grisalOrden: r.grisal_orden || r.datos?.grisalOrden || '' }))
    .filter((k: any) => k.grisalEnviado || k.grisalCopiado);
  const cids = [...new Set(ks.map((k: any) => k.clienteId).filter(Boolean))];
  const cli = new Map<string, any>();
  for (let i = 0; i < cids.length; i += 200) { const { data: cs } = await sb.from('clientas').select('id,nombre,tel_key,datos').in('id', cids.slice(i, i + 200)); (cs || []).forEach((c: any) => cli.set(c.id, c)); }
  const res = (k: any) => ({ k, cli: cli.get(k.clienteId) || null });
  if (b.orden) { const k = ks.find((x: any) => String(x.grisalOrden || '').toUpperCase() === b.orden); if (k) return res(k); }
  if (b.telKey.length !== 8) return null;
  const mismos = ks.filter((k: any) => telKey8(k.envio?.tel) === b.telKey || telKey8(cli.get(k.clienteId)?.datos?.tel) === b.telKey || cli.get(k.clienteId)?.tel_key === b.telKey);
  if (!mismos.length) return null;
  const punt = (k: any) => parecido(b.nombre, k.envio?.nombre || cli.get(k.clienteId)?.datos?.nombre) + parecido(b.direccion, k.envio?.direccion || cli.get(k.clienteId)?.datos?.direccion);
  return res([...mismos].sort((x: any, y: any) => punt(y) - punt(x) || String(y.fecha).localeCompare(String(x.fecha)))[0]);
}

// ─── ¿La clienta ya dijo que lo recibió? ───────────────────────────
const RE_RECIBIDO = /(ya\s+)?(me\s+)?(lleg[oó]|recib[ií]|tengo)\s+(el|mi|los|mis)\s+(pedido|paquete|ropa|prendas?)|ya\s+(me\s+)?lleg[oó]|ya\s+(lo\s+|la\s+)?recib[ií]|ya\s+lo\s+tengo|me\s+lleg[oó]\s+(todo|re|hermos|divin|perfect|bien|el|mi)|lleg[oó]\s+(todo|perfecto|bien|divino|hermoso)/i;
export const diceRecibido = (t: string) => RE_RECIBIDO.test(t) && !/\bno\s+(me\s+)?(lleg|recib|tengo)|todav[ií]a\s+no|a[uú]n\s+no|\?/i.test(t);
async function dijoRecibido(tk: string, desde: string): Promise<string | null> {
  if (tk.length !== 8 || !desde) return null;
  const { data } = await sb.from('mabel_mensajes').select('texto,creado').eq('tel_key', tk).eq('direccion', 'in').gte('creado', desde).order('creado', { ascending: false }).limit(60);
  const m = (data || []).find((x: any) => diceRecibido(String(x.texto || '')));
  return m ? new Date(m.creado).toISOString() : null;
}

// ─── Textos ──────────────────────────────────────────────────────
function datosDe(c: Caso) {
  const zona = (c.zona || zonaDe(c.barrio)) as Zona;
  return { nombre: primerNombre(c.nombreCli || c.nombre) || 'bella', direccion: c.direccion || 'tu dirección', zona };
}
/** Día que se le propone a la clienta: antes de las 12 hoy (si hay cadetería), si no el próximo día con cadetería. */
export function diaPropuesto(ms = Date.now()) {
  const hoy = fechaUY(ms), f = horaUY(ms) < '12:00' ? proxDiaCadete(hoy) : proxDiaCadete(sumarDias(hoy, 1));
  return { fecha: f, txt: (f === hoy ? 'hoy ' : 'el ') + diaTxt(f) };
}
function mensajeCaso(c: Caso, ms = Date.now()): { clave: string; vars: string[]; propuesta?: string } {
  const d = datosDe(c);
  if (c.estado === 'reprogramado') {
    const f = c.fecha || '';
    return { clave: 'envio_reprogramado', vars: [d.nombre, f ? diaTxt(f) : (c.dia || 'el día que acordaron'), franjaTxt(d.zona, f)] };
  }
  const p = diaPropuesto(ms), cuando = c.correoFecha === fechaUY(ms) ? 'hoy' : c.correoFecha === sumarDias(fechaUY(ms), -1) ? 'ayer' : 'el ' + diaTxt(c.correoFecha || fechaUY(ms));
  if (c.razon) return { clave: 'envio_no_entregado', vars: [d.nombre, cuando, String(c.razon).slice(0, 120), p.txt, d.direccion, franjaTxt(d.zona, p.fecha)], propuesta: p.fecha };
  return { clave: 'envio_no_entregado_sin_razon', vars: [d.nombre, cuando, p.txt, d.direccion, franjaTxt(d.zona, p.fecha)], propuesta: p.fecha };
}
export const NOVEDADES = ['confirma', 'otro_dia', 'nueva_direccion', 'estuvo_y_no_pasaron', 'ya_lo_recibio'] as const;
function textoNovedad(n: string, x: { fecha?: string; direccion?: string; barrio?: string; referencias?: string } = {}) {
  if (n === 'confirma') return `la clienta confirma que lo reciban el ${diaTxt(x.fecha || fechaUY())} en la misma dirección`;
  if (n === 'otro_dia') return `la clienta pide que se lo lleven el ${diaTxt(x.fecha!)}`;
  if (n === 'nueva_direccion') return `nueva dirección: ${[x.direccion, x.barrio, x.referencias].filter(Boolean).join(', ')}${x.fecha ? ' (para el ' + diaTxt(x.fecha) + ')' : ''}`;
  if (n === 'estuvo_y_no_pasaron') return 'la clienta dice que estuvo esperando y no pasaron';
  return 'la clienta dice que ya lo recibió, por favor actualicen el estado';
}

// ─── Aviso a Grisal ──────────────────────────────────────────────
/** Un mensaje por caso, en el momento. Sin número de Grisal o si la plantilla falla: queda en "Avisar a Grisal" de la app
 *  (con el texto para copiar) y a las 11:30 le llega un aviso a Yoan. Lo mandado queda en c.grisal (qué y cuándo). */
export async function avisarGrisal(A: Ajustes, c: Caso, novedad: string, x: any = {}) {
  const ce = cfgEnvios(await leerConfig());
  const nov = textoNovedad(novedad, x), tel = telLegible(c.telKey || '') + (c.orden ? ' – orden ' + c.orden : '');
  const vars = [c.nombre || c.nombreCli || 'clienta', tel, nov];
  let r: Envio;
  if (!ce.grisalTk) r = { ok: false, texto: PL.emma_aviso_grisal.texto(vars), error: 'falta el número de Grisal (Mabel → Ajustes)', ts: new Date().toISOString() };
  else r = await mandar(A, ce.grisalTk, 'emma_aviso_grisal', vars, { envioCaso: c.id, aGrisal: true });
  c.grisal = [...(Array.isArray(c.grisal) ? c.grisal : []), { ts: r.ts, novedad, texto: r.texto, ok: r.ok, via: r.via || null, error: r.error || null }].slice(-10);
  c.avisoPendiente = r.ok ? null : { texto: r.texto, desde: r.ts, error: r.error };
  return r;
}

// ─── Escribirle a la clienta ─────────────────────────────────────────
async function escribirClienta(A: Ajustes, c: Caso, ms = Date.now()) {
  const m = mensajeCaso(c, ms);
  const r = await mandar(A, c.telKey, m.clave, m.vars, { envioCaso: c.id });
  c.clienta = { ...(c.clienta || {}), pendiente: null, enviado: { ts: r.ts, ok: r.ok, via: r.via || null, plantilla: r.plantilla || null, texto: r.texto, error: r.error || null, estado: c.estado, fecha: c.fecha || null }, ...(m.propuesta ? { propuesta: m.propuesta } : {}), respuesta: null, recordatorio: null };
  return r;
}

// ─── Procesar un correo ────────────────────────────────────────────
// Devuelve el resumen (también queda en envios_correos.resultado).
export async function procesarCorreo(A: Ajustes, m: { id: string; asunto?: string; html: string; recibido?: string; de?: string }, ms = Date.now()) {
  const cfg = await leerConfig(), ce = cfgEnvios(cfg);
  const id = String(m.id || '').slice(0, 120); if (!id) throw new Error('falta el id del correo');
  const { data: ya } = await sb.from('envios_correos').select('id,resultado').eq('id', id).maybeSingle();
  if (ya) return { ok: true, repetido: true, resultado: ya.resultado };
  const lc = leerCorreo(m.html, m.asunto || '');
  const fecha = lc.fecha || fechaUY(m.recibido ? Date.parse(m.recibido) : ms);
  const { data: prev } = await sb.from('envios_correos').select('fecha_correo').eq('activo', true).order('fecha_correo', { ascending: false }).limit(1);
  const ultimaFecha = prev?.[0]?.fecha_correo || '';
  const arranque = ce.activo && !prev?.length;   // primer correo con el sistema activo: lo de ese correo cuenta como ya visto
  const viejo = !!ultimaFecha && fecha < ultimaFecha;   // llegó atrasado un correo de un día anterior: se guarda, no se actúa
  const res: any = { fecha, bloques: lc.bloques.length, activo: ce.activo, arranque, viejo, casos: [] as any[], cerrados: [] as string[], alertas: [] as string[] };
  await sb.from('envios_correos').insert({ id, recibido: m.recibido || new Date(ms).toISOString(), asunto: String(m.asunto || '').slice(0, 300), de: String(m.de || '').slice(0, 200), fecha_correo: fecha, html: String(m.html || '').slice(0, 400000), activo: ce.activo, resultado: { procesando: true } });
  const fin = async () => { await sb.from('envios_correos').update({ resultado: res }).eq('id', id); return { ok: true, resultado: res }; };
  if (!lc.bloques.length && !lc.vacio) { res.error = 'no se encontró ningún envío en el correo'; if (ce.activo) res.alertas.push((await alertar(A, `Llegó el correo de Grisal del ${diaTxt(fecha)} pero no pude leer ningún envío. Revisalo en el Gmail.`)).derivado ? 'ilegible' : 'ilegible (sin bandeja)'); return await fin(); }
  if (!ce.activo) { res.vista = lc.bloques.map((b) => ({ nombre: b.nombre, telKey: b.telKey.slice(-3), estado: b.estado, dia: b.dia, fecha: b.fecha, razon: b.razon })); return await fin(); }
  if (viejo) return await fin();
  const puedeAhora = horaUY(ms) >= HORA_MANANA && horaUY(ms) < HORA_TOPE;
  const vistos = new Set<string>();
  for (const b of lc.bloques) {
    if (b.estado === 'otro') { res.casos.push({ n: b.n, nada: 'estado desconocido: ' + b.estadoTxt.slice(0, 40) }); continue; }
    const enc = await buscarPaquete(b);
    const cid = enc ? 'ec' + enc.k.id : 'ec-t' + (b.telKey || b.n + fecha);
    vistos.add(cid);
    const ahora = new Date(ms).toISOString();
    let c = await leerCaso(cid);
    const nuevo = !c || !c.abierto;
    const cambio = !!c && c.abierto && (c.estado !== b.estado || (b.estado === 'reprogramado' && (c.fecha || c.dia) !== (b.fecha || b.dia)));
    const k = enc?.k, cli = enc?.cli;
    if (!c || !c.abierto) c = { id: cid, paqueteId: k?.id || null, abierto: true, primeraVez: ahora, primeraFecha: fecha, historial: [], alertas: {}, grisal: [], clienta: {}, ...(c?.recibido ? { recibido: c.recibido } : {}) };
    Object.assign(c, {
      abierto: true, ultimaVez: ahora, correoFecha: fecha, telKey: b.telKey || telKey8(k?.envio?.tel), clienteId: k?.clienteId || c.clienteId || null,
      pedidos: k?.nums || c.pedidos || [], orden: b.orden || k?.grisalOrden || c.orden || '', nombre: b.nombre || k?.envio?.nombre || '', nombreCli: cli?.datos?.nombre || cli?.nombre || '',
      direccion: k?.envio?.direccion || b.direccion || '', barrio: k?.envio?.barrio || b.barrio || '', monto: b.monto, estado: b.estado, dia: b.dia || '', fecha: b.fecha || '', razon: b.razon || '',
      paqueteFecha: k?.fecha || c.paqueteFecha || null, grisalEnviado: k?.grisalEnviado || k?.grisalCopiado || c.grisalEnviado || null,
    });
    c.zona = zonaDe(c.barrio);
    if (nuevo || cambio) c.historial = [...(c.historial || []), { ts: ahora, correo: fecha, estado: b.estado, dia: b.dia || '', fecha: b.fecha || '', razon: b.razon || '' }].slice(-20);
    const fila: any = { n: b.n, caso: cid, paquete: !!k, nuevo, cambio };
    // Arranque: lo del primer correo ya estaba (casos viejos), salvo que el paquete se haya mandado a Grisal ese mismo día.
    const deHoy = !!c.grisalEnviado && fechaUY(Date.parse(c.grisalEnviado)) === fecha;
    if (arranque && !deHoy) { if (nuevo) c.arranque = true; fila.arranque = true; await guardarCaso(c); res.casos.push(fila); continue; }
    if (!k) {
      if (!c.alertas?.sinPaquete) { await alertar(A, `Grisal reporta un envío ${b.estado === 'reprogramado' ? 'reprogramado' : 'no entregado'} que no encuentro en la app: ${b.nombre || '?'}, tel ${telLegible(b.telKey)}, ${b.direccion || ''} ${b.barrio || ''}. No le escribí a la clienta.`, b.telKey); c.alertas = { ...(c.alertas || {}), sinPaquete: ahora }; res.alertas.push('sin paquete ' + b.n); }
      await guardarCaso(c); res.casos.push(fila); continue;
    }
    // Alertas por tiempo (con los casos que siguen en la lista)
    if (!nuevo && c.estado === 'reprogramado' && c.fecha && c.fecha < fecha && !c.alertas?.reprogVencido) {
      await alertar(A, `${c.nombreCli || c.nombre}: Grisal lo había reprogramado para el ${diaTxt(c.fecha)} y sigue en la lista de no entregados.`, c.telKey, cli); c.alertas = { ...(c.alertas || {}), reprogVencido: ahora }; res.alertas.push('reprogramado vencido ' + b.n);
    }
    if (sumarDias(c.primeraFecha || fecha, DIAS_DEPOSITO) <= fecha && !c.alertas?.tresDias) {
      await alertar(A, `${c.nombreCli || c.nombre} (pedido ${(c.pedidos || []).map((x: any) => '#' + x).join(' ')}): lleva ${DIAS_DEPOSITO} días en la lista de no entregados. Grisal lo devuelve si no se resuelve.`, c.telKey, cli); c.alertas = { ...(c.alertas || {}), tresDias: ahora }; res.alertas.push('3 días ' + b.n);
    }
    if (!(nuevo || cambio)) { await guardarCaso(c); res.casos.push(fila); continue; }
    // Nuevo o cambió: ¿la clienta ya dijo que lo recibió? Entonces no se le escribe nunca y se le avisa a Grisal.
    const rec = c.recibido?.ts || await dijoRecibido(c.telKey, c.grisalEnviado || c.paqueteFecha || '');
    if (rec) {
      c.recibido = { ts: rec, por: c.recibido?.por || 'mensaje de la clienta' };
      await avisarGrisal(A, c, 'ya_lo_recibio'); fila.accion = 'ya lo recibió: aviso a Grisal';
    } else if (puedeAhora) { const r = await escribirClienta(A, c, ms); fila.accion = r.ok ? 'escrito (' + r.via + ')' : 'no se pudo escribir: ' + r.error; if (!r.ok) { await alertar(A, `No le pude escribir a ${c.nombreCli || c.nombre} por el envío ${b.estado === 'reprogramado' ? 'reprogramado' : 'no entregado'} (${r.error}).`, c.telKey, cli); } }
    else { c.clienta = { ...(c.clienta || {}), pendiente: 'enviar' }; fila.accion = 'se le escribe a las ' + HORA_MANANA; }
    await guardarCaso(c); res.casos.push(fila);
  }
  // Los que dejaron de aparecer: resueltos (Grisal les cambió el estado)
  const { data: ab } = await sb.from('envios_casos').select('datos').eq('borrado', false).eq('datos->>abierto', 'true').limit(500);
  for (const r of ab || []) {
    const c = r.datos; if (!c || vistos.has(c.id) || !c.correoFecha || c.correoFecha >= fecha) continue;
    Object.assign(c, { abierto: false, cerrado: new Date(ms).toISOString(), cierre: 'dejó de aparecer en el correo del ' + diaTxt(fecha) });
    if (c.clienta?.pendiente) c.clienta.pendiente = null;
    await guardarCaso(c); res.cerrados.push(c.id);
  }
  return await fin();
}

// ─── pg_cron cada 5 minutos ────────────────────────────────────────
// 8:00 lo que quedó de la noche · 10:30 recordatorio corto a la que no contestó un No entregado · 11:30 alerta si sigue sin contestar
// y alerta de los avisos a Grisal que no salieron.
export async function tic(A: Ajustes, ms = Date.now()) {
  const ce = cfgEnvios(await leerConfig()), hechos: any[] = [];
  if (!ce.activo) return [{ motivo: 'apagado (Mabel → Ajustes)' }];
  const hora = horaUY(ms), hoy = fechaUY(ms);
  const { data } = await sb.from('envios_casos').select('datos').eq('borrado', false).eq('datos->>abierto', 'true').limit(500);
  for (const r of data || []) {
    const c: Caso = r.datos; if (!c) continue;
    let tocado = false;
    try {
      if (c.clienta?.pendiente === 'enviar' && hora >= HORA_MANANA && hora < HORA_TOPE) {
        const rec = c.recibido?.ts || await dijoRecibido(c.telKey, c.grisalEnviado || c.paqueteFecha || '');
        if (rec) { c.recibido = { ts: rec, por: 'mensaje de la clienta' }; c.clienta.pendiente = null; await avisarGrisal(A, c, 'ya_lo_recibio'); hechos.push({ caso: c.id, accion: 'ya lo recibió' }); }
        else { const e = await escribirClienta(A, c, ms); hechos.push({ caso: c.id, accion: e.ok ? 'escrito ' + e.via : 'falló ' + e.error }); if (!e.ok) await alertar(A, `No le pude escribir a ${c.nombreCli || c.nombre} por el envío no entregado (${e.error}).`, c.telKey); }
        tocado = true;
      }
      const env = c.clienta?.enviado;
      if (c.estado === 'no_entregado' && env?.ok && !c.clienta?.respuesta && !c.recibido) {
        const contesto = await sb.from('mabel_mensajes').select('id', { count: 'exact', head: true }).eq('tel_key', c.telKey).eq('direccion', 'in').not('tipo', 'in', '(reaction,edit,revoke,system,ephemeral)').gt('creado', env.ts);
        const yaContesto = (contesto.count || 0) > 0;
        // Recordatorio: la primera vez que son las 10:30 o más, con al menos 1 h desde el mensaje
        const desdeEnv = ms - Date.parse(env.ts);
        if (!yaContesto && !c.clienta.recordatorio && hora >= HORA_RECORDATORIO && hora < HORA_TOPE && desdeEnv > 3600e3 && (fechaUY(Date.parse(env.ts)) < hoy || horaUY(Date.parse(env.ts)) < HORA_RECORDATORIO)) {
          const p = c.clienta.propuesta && c.clienta.propuesta >= hoy ? c.clienta.propuesta : diaPropuesto(ms).fecha;
          const e = await mandar(A, c.telKey, 'envio_recordatorio', [datosDe(c).nombre, (p === hoy ? 'hoy ' : 'el ') + diaTxt(p)], { envioCaso: c.id, recordatorio: true });
          c.clienta.recordatorio = { ts: e.ts, ok: e.ok, via: e.via || null, error: e.error || null }; tocado = true; hechos.push({ caso: c.id, recordatorio: e.ok ? 'ok' : e.error });
        }
        if (!yaContesto && c.clienta.recordatorio && !c.alertas?.sinRespuesta && hora >= HORA_ALERTA && ms - Date.parse(c.clienta.recordatorio.ts) > 30 * 60e3) {
          await alertar(A, `${c.nombreCli || c.nombre} no contestó por su envío no entregado (le escribimos el ${horaCorta(env.ts)}). Hay que avisarle a Grisal qué hacer.`, c.telKey);
          c.alertas = { ...(c.alertas || {}), sinRespuesta: new Date(ms).toISOString() }; tocado = true; hechos.push({ caso: c.id, alerta: 'sin respuesta' });
        }
      }
      if (c.avisoPendiente && !c.avisoPendiente.alertado && hora >= HORA_ALERTA) {
        await alertar(A, `No pude avisarle a Grisal por ${c.nombreCli || c.nombre} (${c.avisoPendiente.error || 'error'}). El texto está en "Avisar a Grisal" de la pestaña Mabel.`, c.telKey);
        c.avisoPendiente.alertado = new Date(ms).toISOString(); tocado = true; hechos.push({ caso: c.id, alerta: 'aviso a Grisal pendiente' });
      }
    } catch (e) { hechos.push({ caso: c.id, error: String((e as Error).message || e).slice(0, 160) }); }
    if (tocado) await guardarCaso(c);
  }
  return hechos;
}

// ─── Mabel: lo que contesta la clienta (herramienta novedad_envio) ─────────
export const HERR_NOVEDAD_ENVIO = {
  name: 'novedad_envio',
  description: 'SOLO si en el contexto figura ENVÍO DE CADETERÍA NO ENTREGADO o REPROGRAMADO y la clienta contesta sobre eso. Registra lo que dice, valida día y dirección y le avisa a la cadetería. Devuelve qué decirle.',
  input_schema: { type: 'object', properties: {
    novedad: { type: 'string', enum: [...NOVEDADES], description: 'confirma = acepta el día propuesto en la misma dirección · otro_dia = pide otro día · nueva_direccion = pide otra dirección (con o sin otro día) · estuvo_y_no_pasaron = dice que estuvo y no pasaron · ya_lo_recibio = dice que ya lo tiene' },
    fecha: { type: 'string', description: 'AAAA-MM-DD del día que pide (otro_dia, o nueva_direccion con día), sacada de HOY' },
    direccion: { type: 'string', description: 'nueva_direccion: calle y número de puerta, apartamento si tiene' }, barrio: { type: 'string', description: 'nueva_direccion: barrio' },
    referencias: { type: 'string', description: 'Cómo llegar si no hay número de puerta (frente a qué, color de la casa…), o referencias que dio' },
  }, required: ['novedad'] },
};
export async function novedadEnvio(telKey: string, clienta: any, a: any, ms = Date.now()) {
  const cs = await casosAbiertosDe(telKey);
  const c = cs.sort((x, y) => String(y.ultimaVez).localeCompare(String(x.ultimaVez)))[0];
  if (!c) return { error: 'No hay ningún envío no entregado abierto para esta clienta. Contestá normal (si pregunta por su pedido, seguí enviados_recientes).' };
  const nov = String(a?.novedad || ''); if (!(NOVEDADES as readonly string[]).includes(nov)) return { error: 'novedad tiene que ser una de: ' + NOVEDADES.join(', ') };
  const hoy = fechaUY(ms), s = (v: any) => String(v ?? '').trim();
  const limite = sumarDias(c.primeraFecha || hoy, DIAS_DEPOSITO);
  const x: any = {};
  if (nov === 'confirma') x.fecha = c.clienta?.propuesta && c.clienta.propuesta >= hoy ? c.clienta.propuesta : diaPropuesto(ms).fecha;
  if (nov === 'otro_dia' || (nov === 'nueva_direccion' && s(a.fecha))) {
    const f = s(a.fecha);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return { error: 'Falta la fecha (AAAA-MM-DD). Preguntale qué día le queda bien.' };
    if (f < hoy) return { error: 'Esa fecha ya pasó: preguntale de nuevo qué día.' };
    if (SIN_CADETERIA.includes(f)) return { error: 'Ese día no hay cadetería (25/12 y 1/1). No se guardó nada.', que_decir: `Ese día no hay cadetería, bella. ¿Te queda bien el ${diaTxt(proxDiaCadete(sumarDias(f, 1)))}?` };
    if (!entregaCadete(f)) return { error: 'Los domingos no hay cadetería. No se guardó nada.', que_decir: `Los domingos no hay cadetería, bella. ¿Te queda bien el ${diaTxt(proxDiaCadete(f))}?` };
    if (f > limite) return { error: `La cadetería guarda el paquete hasta el ${diaTxt(limite)}. No se guardó nada.`, que_decir: `La cadetería guarda el paquete hasta el ${diaTxt(limite)}, bella. ¿Te lo pueden llevar algún día hasta esa fecha?` };
    x.fecha = f;
  }
  if (nov === 'nueva_direccion') {
    const dir = s(a.direccion), barrio = s(a.barrio), ref = s(a.referencias);
    if (!dir) return { error: 'Falta la dirección nueva.' };
    if (zonaDe(barrio, dir) === 'canelones') return { error: 'Es en Canelones: la cadetería no llega. No se guardó nada.', que_decir: 'Bella, a Canelones no llegamos con la cadetería 😕 Te lo podemos mandar por DAC a tu casa, por agencia (DAC, Núñez o Correo Uruguayo) o lo podés retirar. ¿Qué preferís?', despues: 'Si elige agencia o retiro, pasá a Yanaina (entrega) con lo que eligió.' };
    if (!barrio) return { error: 'Falta el barrio. Preguntáselo.' };
    const rv = revisarDireccion(dir);
    if (!rv.ok && !ref) return { error: rv.dosCalles ? 'Es una esquina (dos calles): la cadetería necesita el número de puerta.' : 'Falta el número de puerta.', que_decir: rv.dosCalles ? '¿Me pasás el número de puerta, bella? La cadetería no acepta solo la esquina.' : '¿Me pasás el número de puerta, bella? Si no tiene, contame cómo llegar (frente a qué, color de la casa…).' };
    Object.assign(x, { direccion: dir, barrio, referencias: ref });
  }
  const ahora = new Date(ms).toISOString();
  c.clienta = { ...(c.clienta || {}), respuesta: { ts: ahora, novedad: nov, ...x } };
  if (nov === 'ya_lo_recibio') c.recibido = { ts: ahora, por: 'le dijo a Mabel' };
  const A = await leerAjustes();
  const r = await avisarGrisal(A, c, nov, x);
  await guardarCaso(c);
  const fr = franjaTxt((nov === 'nueva_direccion' ? zonaDe(x.barrio, x.direccion) : (c.zona || zonaDe(c.barrio))) as Zona, x.fecha || '');
  const que = nov === 'confirma' ? `Dale bella, ya le avisamos a la cadetería: te lo llevan el ${diaTxt(x.fecha)}, de ${fr} 🫶`
    : nov === 'otro_dia' ? `Dale bella, ya le avisamos a la cadetería que te lo lleven el ${diaTxt(x.fecha)}, de ${fr} 🫶`
    : nov === 'nueva_direccion' ? `Listo bella, ya le pasamos la dirección nueva a la cadetería${x.fecha ? ' para el ' + diaTxt(x.fecha) : ''}. La franja de esa zona es de ${fr} 🫶`
    : nov === 'estuvo_y_no_pasaron' ? 'Ay bella, perdoná 🙏 Ya se lo avisamos a la cadetería para que lo revisen.'
    : 'Genial bella, gracias por avisar 🫶';
  return { ok: true, aviso_a_la_cadeteria: r.ok ? 'enviado' : 'queda para que el equipo lo mande', que_decir: que, ...(nov === 'estuvo_y_no_pasaron' ? { despues: 'No discutas ni expliques. Si pide que se lo lleven otro día, volvé a llamar con otro_dia.' } : {}) };
}

/** Texto para el contexto de Mabel con los casos abiertos de la clienta ('' si no hay). */
export async function casosTexto(telKey: string, ms = Date.now()): Promise<string> {
  let cs: Caso[] = []; try { cs = await casosAbiertosDe(telKey); } catch (_) { return ''; }
  cs = cs.filter((c) => c.paqueteId && !c.arranque);
  if (!cs.length) return '';
  return cs.map((c) => {
    const z = (c.zona || zonaDe(c.barrio)) as Zona, env = c.clienta?.enviado, resp = c.clienta?.respuesta;
    const est = c.estado === 'reprogramado' ? `REPROGRAMADO por la cadetería para el ${c.fecha ? diaTxt(c.fecha) : c.dia || '(día sin leer)'} (la clienta lo acordó con el cadete)` : `NO ENTREGADO${c.razon ? ' (razón que puso el cadete: ' + c.razon + ')' : ' (el cadete no puso la razón)'}`;
    return `ENVÍO DE CADETERÍA ${c.estado === 'reprogramado' ? 'REPROGRAMADO' : 'NO ENTREGADO'} (dato de GrisalExpress): pedido ${(c.pedidos || []).map((x: any) => '#' + x).join(' ')} · ${est} · dirección: ${c.direccion || '?'}${c.barrio ? ' (' + c.barrio + ')' : ''} · franja de su zona: ${franjaTxt(z)} · la cadetería guarda el paquete hasta el ${diaTxt(sumarDias(c.primeraFecha || fechaUY(ms), DIAS_DEPOSITO))}.`
      + (env?.ok ? ` Le escribimos el ${horaCorta(env.ts)}${c.clienta?.propuesta ? ' proponiendo el ' + diaTxt(c.clienta.propuesta) : ''}.` : ' Todavía no le escribimos.')
      + (resp ? ` Ya registraste su respuesta (${resp.novedad}${resp.fecha ? ', ' + diaTxt(resp.fecha) : ''}) el ${horaCorta(resp.ts)} y se le avisó a la cadetería: no lo vuelvas a registrar salvo que cambie algo.` : '')
      + '\nSI CONTESTA SOBRE ESTE ENVÍO: confirma el día y la dirección → novedad_envio confirma · otro día → novedad_envio otro_dia con fecha · otra dirección → novedad_envio nueva_direccion (dirección con número de puerta, barrio, referencias; con fecha si dice el día) · dice que estuvo y no pasaron → novedad_envio estuvo_y_no_pasaron (pedí disculpas, sin discutir) · ya lo tiene → novedad_envio ya_lo_recibio · quiere retirarlo ella, pasarlo a agencia o algo raro → pasar_a_yanaina (entrega). Decile lo que devuelve que_decir. Nunca digas "no estabas" ni "no te encontraron" (salvo que lo diga la razón) ni culpes a nadie. La cadetería no da horario puntual: solo la franja.';
  }).join('\n\n');
}

// ─── Mensajes que manda Grisal a nuestro número ───────────────────────
// Mabel no le contesta: queda como aviso en la pestaña Mabel ("Grisal respondió: …") y le llega a Yoan.
export async function mensajeDeGrisal(lote: any[]) {
  const A = await leerAjustes();
  const txt = lote.map((m: any) => (m.media ? '[archivo] ' : '') + String(m.texto || '')).join(' / ').replace(/\s+/g, ' ').trim().slice(0, 400) || '[mensaje]';
  return await alertar(A, 'Grisal respondió: ' + txt);
}

export { hoyUY, finFranja };
