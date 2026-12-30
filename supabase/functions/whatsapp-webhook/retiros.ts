// Retiros que no vinieron (10/12). Todos los días a las 07:50 (antes del resumen de las 8), para cada pedido en Retiro
// cuyo día de retiro ya pasó (retiroCuando.fecha; si no dijo día, la fecha de pago del vivo):
//  1. Pago → pasa a Guardado con la nota "No vino a retirar el DD/MM" (p.noVino). Si la charla está abierta (24 h),
//     Mabel le escribe una vez "Te esperábamos ayer 🫶 …". Si contesta con un día, guardar_entrega (retiro con fecha)
//     lo devuelve a Retiro (tools.ts, volverDeNoVino). Con la charla cerrada no se le escribe: va al resumen de las 8.
//  2. Sin pagar y con el plazo de pago vencido (el mismo que usa el Cierre: día siguiente a la fecha de pago, 16:00;
//     guardado sin pagar: su "hasta") → no se toca: alerta "🏪 No vino ni pagó" al chat madre (una sola lista por corrida)
//     y, mientras siga igual, en el resumen de las 8 de los días siguientes. El equipo decide con "liberalo" o "dale hasta".
//  3. Sin pagar con el plazo vigente → queda como está.
// Primera corrida (manual, `primera: true`): los pagos pasan a Guardado sin mensaje a la clienta.
// Registro: config 'retirosNoVino' (prueba: 'retirosNoVinoPrueba'): { corridas: {fecha: ts}, avisados: {pid: fecha} }.
import { sb, hoyUY, pagado, calcTotal, cargarModelos, guardarPedido, conReintento, notaMas, pruebaDe, leerConfig } from './tools.ts';
import { leerAjustes, api, ultimaEntrada } from './envios.ts';

const TZ = 'America/Montevideo';
const VENTANA_MS = 23.5 * 3600e3;
export const HORA_RETIROS = '07:50';
const esPruebaTk = (tk: string) => /^99000\d{3}$/.test(tk);
const esIdPrueba = (id: string) => /^(cb|pb|pw)99000\d{3}/.test(id);
const ahoraMs = () => { const v = pruebaDe('ahoraPrueba'); const t = v ? Date.parse(String(v)) : NaN; return Number.isFinite(t) ? t : Date.now(); };
const hhmm = (ms: number) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
const fechaMs = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(ms));
const sumarDias = (f: string, n: number) => new Date(Date.parse(f + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const ddmm = (f: string) => { const d = new Date(String(f).slice(0, 10) + 'T12:00:00Z'); return String(d.getUTCDate()).padStart(2, '0') + '/' + String(d.getUTCMonth() + 1).padStart(2, '0'); };
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const diaTxt = (f: string) => { const d = new Date(f + 'T12:00:00Z'); return DIAS[d.getUTCDay()] + ' ' + d.getUTCDate() + '/' + (d.getUTCMonth() + 1); };
const pesos = (n: number) => '$' + Math.round(n).toLocaleString('es-UY').replace(/,/g, '.');
const nombreDe = (c: any) => String(c?.nombre || c?.datos?.nombre || 'Sin nombre').trim();
const HORA_LIBERAR = '16:00';

/** Día de retiro del pedido: el que dijo, o la fecha de pago del vivo. */
export const diaRetiro = (p: any, live: any) => String(p?.retiroCuando?.fecha || live?.datos?.fechaPagoISO || '').slice(0, 10);
/** ¿Se le venció el plazo para pagar? (igual que el Cierre: guardado sin pagar → su "hasta"; web → su hora; vivo → día siguiente a la fecha de pago, 16:00) */
export function plazoVencido(p: any, live: any, ms: number): boolean {
  const hoy = fechaMs(ms), h = hhmm(ms);
  const venc = (f: string) => !!f && (f < hoy || (f === hoy && h >= HORA_LIBERAR));
  if (p.plazoLibre || p.guardadoSinPagar?.libre || p.cadeteCobraTodo) return false; // 30/12: le paga todo al cadete
  if (p.estado === 'guardado') return !!p.guardadoSinPagar && venc(String(p.guardadoSinPagar.hasta || ''));
  if (p.web?.pagarHasta) return Date.parse(p.web.pagarHasta) < ms;
  const fp = String(live?.datos?.fechaPagoISO || '').slice(0, 10);
  return !!fp && venc(sumarDias(fp, 1));
}
/** Hasta cuándo tenía para pagar (lo que se le dijo a la clienta): la fecha de pago del vivo o el "hasta" del plazo. */
const vencíaEl = (p: any, live: any) => String(p.guardadoSinPagar?.hasta || p.web?.pagarHasta || live?.datos?.fechaPagoISO || '').slice(0, 10);

// ─── Registro ─────────────────────────────────────────────────────
const claveReg = (prueba: boolean) => prueba ? 'retirosNoVinoPrueba' : 'retirosNoVino';
async function leerReg(prueba: boolean): Promise<any> {
  const { data } = await sb.from('config').select('valor').eq('clave', claveReg(prueba)).maybeSingle();
  const v = data?.valor && typeof data.valor === 'object' ? data.valor : {};
  return { corridas: { ...(v.corridas || {}) }, avisados: { ...(v.avisados || {}) } };
}
async function guardarReg(prueba: boolean, reg: any) {
  const corte = sumarDias(fechaMs(Date.now()), -40);
  for (const [k, f] of Object.entries(reg.corridas)) if (String(k).slice(0, 10) < corte) delete reg.corridas[k];
  for (const [k, f] of Object.entries(reg.avisados)) if (String(f) < corte) delete reg.avisados[k];
  await sb.from('config').upsert({ clave: claveReg(prueba), valor: reg, actualizado: new Date().toISOString() }, { onConflict: 'clave' });
}
/** Modo prueba: borra del registro lo de ese número. */
export async function limpiarRetirosPrueba(tk: string) {
  const reg = await leerReg(true); let cambio = false;
  for (const k of Object.keys(reg.corridas)) if (k.includes(tk)) { delete reg.corridas[k]; cambio = true; }
  for (const k of Object.keys(reg.avisados)) if (k.includes(tk)) { delete reg.avisados[k]; cambio = true; }
  if (cambio) await guardarReg(true, reg);
}

// ─── Último vivo de cada clienta (10/12, caso del #21/#33) ─────────
/** Fecha del último vivo (no "Ventas · mes") en que compró cada clienta, por todos sus pedidos. Un pedido sin pagar de un vivo
 *  anterior puede haber salido sin marcarse: Mabel no lo reclama y el equipo lo revisa antes de liberar. */
export async function ultimoVivoDe(cids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(cids.filter(Boolean))];
  if (!ids.length) return out;
  const filas: any[] = [];
  for (let i = 0; i < ids.length; i += 200) { const { data } = await sb.from('pedidos').select('clienta_id,live_id').in('clienta_id', ids.slice(i, i + 200)).eq('borrado', false).limit(5000); filas.push(...(data || [])); }
  const lids = [...new Set(filas.map((r) => r.live_id).filter(Boolean))];
  const fl = new Map<string, string>();
  for (let i = 0; i < lids.length; i += 200) { const { data } = await sb.from('lives').select('id,fecha,datos').in('id', lids.slice(i, i + 200)); (data || []).forEach((l: any) => { if (l.datos?.tipo !== 'ventas') fl.set(l.id, String(l.fecha || l.datos?.fecha || '').slice(0, 10)); }); }
  for (const r of filas) { const f = fl.get(r.live_id) || ''; if (f && f > (out.get(r.clienta_id) || '')) out.set(r.clienta_id, f); }
  return out;
}
/** ¿El pedido es de un vivo anterior al último de la clienta? */
export const esViejo = (live: any, ultimo: string | undefined) => { const f = String(live?.fecha || live?.datos?.fecha || '').slice(0, 10); return !!f && !!ultimo && live?.datos?.tipo !== 'ventas' && f < ultimo; };
export const MARCA_VIEJO = '⚠️ revisar: ¿salió sin marcar?';

// ─── Lectura: retiros con el día pasado ───────────────────────────
type Caso = { id: string; cid: string; num: number; dia: string; vence: string; total: number; pago: boolean; vencido: boolean; row: any; live: any; viejo?: boolean };
async function casosRetiro(ms: number, soloClienta?: string): Promise<{ casos: Caso[]; cli: Map<string, any> }> {
  const hoy = fechaMs(ms);
  let q = sb.from('pedidos').select('*').eq('borrado', false).in('estado', ['pendiente', 'listo', 'guardado']);
  if (soloClienta) q = q.eq('clienta_id', soloClienta);
  const { data, error } = await q.limit(5000);
  if (error) throw new Error('pedidos: ' + error.message);
  const prueba = !!soloClienta && esIdPrueba(soloClienta);
  const filas = (data || []).filter((r: any) => {
    const p = r.datos || {};
    if (!prueba && esIdPrueba(r.id)) return false;
    if (p.cambio || !(p.prendas || []).length || p.entrega !== 'retiro') return false;
    if (r.estado === 'guardado') return !!p.guardadoSinPagar && !pagado(p); // guardado pago = ya tiene destino; guardado sin pagar (plazo del equipo) sí
    return true;
  });
  if (!filas.length) return { casos: [], cli: new Map() };
  const lids = [...new Set(filas.map((r: any) => r.live_id).filter(Boolean))];
  const lives = new Map<string, any>();
  if (lids.length) { const { data: ls } = await sb.from('lives').select('id,nombre,fecha,datos').in('id', lids); (ls || []).forEach((l: any) => lives.set(l.id, l)); }
  await cargarModelos(filas);
  const casos: Caso[] = [];
  for (const r of filas) {
    const p = r.datos, l = lives.get(r.live_id), dia = diaRetiro(p, l);
    if (!dia || dia >= hoy) continue;              // retiro hoy o más adelante (o sin fecha): nada
    const pago = pagado(p);
    casos.push({ id: r.id, cid: r.clienta_id, num: +p.num || +r.num || 0, dia, vence: vencíaEl(p, l), total: calcTotal(p, l), pago, vencido: !pago && plazoVencido(p, l, ms), row: r, live: l });
  }
  const cids = [...new Set(casos.map((x) => x.cid).filter(Boolean))];
  const ult = await ultimoVivoDe(cids);
  for (const x of casos) x.viejo = esViejo(x.live, ult.get(x.cid));
  // 11/12 · modo limpieza: sin alertas de pagos de pedidos de vivos anteriores al 09/12 (los pagos que no vinieron se mueven igual).
  if ((await leerConfig()).modoLimpieza !== false) for (let i = casos.length - 1; i >= 0; i--) { const x = casos[i]; if (!x.pago && String(x.live?.fecha || '').slice(0, 10) < '2026-12-09') casos.splice(i, 1); }
  const cli = new Map<string, any>();
  for (let i = 0; i < cids.length; i += 200) { const { data: cs } = await sb.from('clientas').select('id,nombre,tel_key,datos').in('id', cids.slice(i, i + 200)); (cs || []).forEach((c: any) => cli.set(c.id, c)); }
  return { casos, cli };
}

const textoNoVino = (dia: string, hoy: string, nums: number[]) =>
  `Te esperábamos ${dia === sumarDias(hoy, -1) ? 'ayer' : 'el ' + diaTxt(dia)} 🫶 Tu pedido ${nums.map((n) => '#' + n).join(', ')} queda guardado. ¿Qué día te queda bien pasar?`;
const lineaImpago = (nom: string, xs: Caso[]) => `${nom} ${xs.map((x) => '#' + x.num + (x.viejo ? ' (' + MARCA_VIEJO + ')' : '')).join(', ')}, ${pesos(xs.reduce((t, x) => t + x.total, 0))}, vencía el ${ddmm(xs.map((x) => x.vence).sort()[0])}`;

/**
 * La corrida de las 07:50 (una vez por día). opt.forzar: corre a cualquier hora (botón o banco). opt.primera: sin mensajes a clientas.
 * opt.simular: no manda nada por WhatsApp (ni a clientas ni al equipo); devuelve los textos. Devuelve lo hecho.
 * alertar(texto, pl): la manda alertas.ts (se pasa para no importar en círculo).
 */
export async function tareasRetiros(opt: { soloClienta?: string; tk?: string; forzar?: boolean; primera?: boolean; simular?: boolean;
  alertar?: (clave: string, texto: string, pl: [string, string, string][]) => Promise<any> } = {}): Promise<any> {
  const ms = ahoraMs(), hoy = fechaMs(ms), h = hhmm(ms);
  const prueba = !!opt.tk && esPruebaTk(opt.tk);
  const kCorrida = hoy + (prueba ? '|' + opt.tk : '');
  if (!opt.forzar && (h < HORA_RETIROS || h >= '12:00')) return null;
  const reg = await leerReg(prueba);
  if (!opt.forzar && reg.corridas[kCorrida]) return null;
  reg.corridas[kCorrida] = new Date(ms).toISOString();
  await guardarReg(prueba, reg); // primero la marca: dos repasos a la vez no corren dos veces

  const { casos, cli } = await casosRetiro(ms, opt.soloClienta);
  const hecho: any = { fecha: hoy, primera: !!opt.primera, guardados: [] as any[], mensajes: [] as any[], sinVentana: [] as any[], impagos: [] as any[], vigentes: 0, alerta: null as any };
  // 1) Pagos: a Guardado
  const porCli = new Map<string, Caso[]>();
  for (const x of casos.filter((x) => x.pago)) { const l = porCli.get(x.cid) || []; l.push(x); porCli.set(x.cid, l); }
  const A: any = porCli.size && !opt.simular && !opt.primera && !prueba ? await leerAjustes() : null;
  for (const [cid, xs] of porCli) {
    const ok: Caso[] = [];
    for (const x of xs) {
      try {
        await conReintento(async () => {
          const { data: r } = await sb.from('pedidos').select('*').eq('id', x.id).single();
          if (!r || r.borrado || !['pendiente', 'listo'].includes(r.estado)) return;
          const p = JSON.parse(JSON.stringify(r.datos));
          if (!(p.pago || p.cambio) || p.entrega !== 'retiro' || diaRetiro(p, x.live) !== x.dia) return; // con el pago registrado: en Guardado sigue figurando pago
          p.noVino = { dia: x.dia, ts: new Date(ms).toISOString(), estadoAntes: p.estado, ...(opt.primera ? { primera: true } : {}) };
          p.estado = 'guardado'; p.fechas = p.fechas || {}; p.fechas.guardado = hoy;
          notaMas(p, `🏪 No vino a retirar el ${ddmm(x.dia)}`);
          await guardarPedido(r, p);
          ok.push(x);
        });
      } catch (e) { hecho.guardados.push({ num: x.num, error: String((e as Error).message || e).slice(0, 120) }); }
    }
    if (!ok.length) continue;
    const c = cli.get(cid), tk = String(c?.tel_key || ''), nums = ok.map((x) => x.num).sort((a, b) => a - b);
    hecho.guardados.push({ clienta: nombreDe(c), nums });
    if (opt.primera) continue;                                   // primera corrida: días viejos, sin mensaje
    const dia = ok.map((x) => x.dia).sort().pop()!, texto = textoNoVino(dia, hoy, nums);
    const abierta = !!tk && ms - await ultimaEntrada(tk) < VENTANA_MS;
    if (!abierta) { hecho.sinVentana.push({ clienta: nombreDe(c), nums }); await marcarNoVino(ok, { sinVentana: true }); continue; }
    let id = '', err = '';
    try { id = opt.simular || prueba || !A ? 'sim' + Date.now().toString(36) : await api(A, { to: '598' + tk, type: 'text', text: { body: texto, preview_url: false } }); }
    catch (e) { err = String((e as Error).message || e).slice(0, 120); }
    if (id) {
      await sb.from('mabel_mensajes').insert({ id, tel_key: tk, wa_id: '598' + tk, direccion: 'out', tipo: 'text', texto, procesado: true, media: { noVino: nums, ...(id.startsWith('sim') ? { simulado: true } : {}) } });
      await marcarNoVino(ok, { avisado: new Date().toISOString() });
      hecho.mensajes.push({ clienta: nombreDe(c), nums, texto, ...(id.startsWith('sim') ? { simulado: true } : {}) });
    } else { await marcarNoVino(ok, { sinVentana: true, error: err }); hecho.sinVentana.push({ clienta: nombreDe(c), nums, error: err }); }
  }
  // 2) Sin pagar y vencidos: una sola alerta con los nuevos
  const imp = casos.filter((x) => !x.pago && x.vencido);
  hecho.vigentes = casos.filter((x) => !x.pago && !x.vencido).length;
  const nuevos = imp.filter((x) => !reg.avisados[x.id + (prueba ? '|' + opt.tk : '')]);
  const porCliI = new Map<string, Caso[]>();
  for (const x of nuevos.sort((a, b) => a.vence.localeCompare(b.vence) || a.num - b.num)) { const l = porCliI.get(x.cid) || []; l.push(x); porCliI.set(x.cid, l); }
  const lineas: string[] = [], pl: [string, string, string][] = [];
  for (const [cid, xs] of porCliI) {
    const nom = nombreDe(cli.get(cid));
    lineas.push(lineaImpago(nom, xs));
    pl.push([xs.map((x) => x.num).join(', #'), nom, `no vino a retirar ni pagó (${pesos(xs.reduce((t, x) => t + x.total, 0))}, vencía el ${ddmm(xs.map((x) => x.vence).sort()[0])}). ${xs.some((x) => x.viejo) ? MARCA_VIEJO : '¿La liberamos?'}`]);
    hecho.impagos.push({ clienta: nom, nums: xs.map((x) => x.num), total: xs.reduce((t, x) => t + x.total, 0) });
  }
  if (lineas.length) {
    const texto = lineas.length === 1 ? `🏪 No vino ni pagó: ${lineas[0]}. ¿La liberamos?`
      : `🏪 No vinieron ni pagaron (${lineas.length}). ¿Las liberamos? Respondé "liberalo" o "dale hasta el [día]" con el nombre:\n` + lineas.map((t) => '• ' + t).join('\n');
    hecho.alerta = { texto };
    if (opt.alertar) hecho.alerta.r = await opt.alertar('retiros|' + hoy + (prueba ? '|' + opt.tk : ''), texto, pl);
    const reg2 = await leerReg(prueba);
    for (const x of nuevos) reg2.avisados[x.id + (prueba ? '|' + opt.tk : '')] = hoy;
    await guardarReg(prueba, reg2);
  }
  return hecho;
}
async function marcarNoVino(xs: Caso[], extra: Record<string, any>) {
  for (const x of xs) await conReintento(async () => {
    const { data: r } = await sb.from('pedidos').select('*').eq('id', x.id).single();
    if (!r?.datos?.noVino) return;
    const p = JSON.parse(JSON.stringify(r.datos)); p.noVino = { ...p.noVino, ...extra };
    await guardarPedido(r, p);
  }).catch(() => {});
}

/** Para el resumen de las 8: sin pagar vencidos que siguen igual (no avisados hoy) y pagos guardados a los que no se les pudo escribir. */
export async function resumenRetiros(soloClienta?: string, tk?: string): Promise<{ lineas: string[]; pl: [string, string, string][] }> {
  const ms = ahoraMs(), hoy = fechaMs(ms), prueba = !!tk && esPruebaTk(tk);
  const reg = await leerReg(prueba);
  const { casos, cli } = await casosRetiro(ms, soloClienta);
  const imp = casos.filter((x) => !x.pago && x.vencido && reg.avisados[x.id + (prueba ? '|' + tk : '')] !== hoy);
  const lineas: string[] = [], pl: [string, string, string][] = [];
  const porCli = new Map<string, Caso[]>();
  for (const x of imp) { const l = porCli.get(x.cid) || []; l.push(x); porCli.set(x.cid, l); }
  for (const [cid, xs] of porCli) {
    const nom = nombreDe(cli.get(cid));
    lineas.push('• ' + lineaImpago(nom, xs) + ': no vino ni pagó, ¿la liberamos?');
    pl.push([xs.map((x) => x.num).join(', #'), nom, 'no vino a retirar ni pagó. ' + (xs.some((x) => x.viejo) ? MARCA_VIEJO : '¿La liberamos?')]);
  }
  // pagos que pasaron a Guardado sin poder escribirle (charla cerrada) y que todavía no eligieron día
  let q = sb.from('pedidos').select('id,clienta_id,num,datos').eq('borrado', false).eq('estado', 'guardado').not('datos->noVino', 'is', null);
  if (soloClienta) q = q.eq('clienta_id', soloClienta);
  const { data: gs } = await q.limit(500);
  const sv = (gs || []).filter((r: any) => (prueba || !esIdPrueba(r.id)) && r.datos?.noVino?.sinVentana && !r.datos.noVino.primera && String(r.datos.noVino.ts || '').slice(0, 10) >= sumarDias(hoy, -7));
  if (sv.length) {
    const cids = [...new Set(sv.map((r: any) => r.clienta_id).filter((c: string) => !cli.has(c)))];
    if (cids.length) { const { data: cs } = await sb.from('clientas').select('id,nombre,tel_key,datos').in('id', cids); (cs || []).forEach((c: any) => cli.set(c.id, c)); }
    const por = new Map<string, any[]>();
    for (const r of sv) { const l = por.get(r.clienta_id) || []; l.push(r); por.set(r.clienta_id, l); }
    for (const [cid, rs] of por) {
      const nom = nombreDe(cli.get(cid)), nums = rs.map((r: any) => +r.datos.num || +r.num).sort((a: number, b: number) => a - b);
      lineas.push(`• ${nom} ${nums.map((n: number) => '#' + n).join(', ')}: no vino a retirar (pago), quedó guardado. No le pude escribir: preguntale qué día pasa.`);
      pl.push([nums.join(', #'), nom, 'no vino a retirar (está pago), quedó guardado: preguntale qué día pasa']);
    }
  }
  return { lineas, pl };
}

/** Contexto para Mabel: tiene un pedido pago guardado porque no vino a retirar. */
export function noVinoContexto(pedidos: any[]): string[] {
  const nv = pedidos.filter((p: any) => p?.estado === 'guardado' && p.noVino && pagado(p));
  if (!nv.length) return [];
  const nums = nv.map((p: any) => '#' + p.num).join(', ');
  return [`NO VINO A RETIRAR: ${nums} (pago) quedó guardado porque no pasó el ${ddmm(nv[0].noVino.dia)}${nv[0].noVino.avisado ? '; ya le escribiste "Te esperábamos… ¿Qué día te queda bien pasar?"' : ''}. Si te dice qué día pasa, llamá guardar_entrega con tipo retiro, horario_retiro (día con nombre y fecha) y retiro_fecha: vuelve a Retiro con esa fecha. Si no dice día, no insistas.`];
}
