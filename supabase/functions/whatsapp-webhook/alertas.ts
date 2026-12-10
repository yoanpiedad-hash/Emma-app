// Alertas del chat madre (10/12): avisos por WhatsApp a los números del equipo (config.equipoNumeros).
// · 📦 Entrega para mañana: cuando Mabel deja un derivado de entrega (no lo pudo cargar sola). En el momento.
// · 💸 Pago sin aplicar: comprobante que no se pudo asignar a ningún pedido (queda en la ficha, datos.pagosSinAplicar).
// · 🚚 Para salir mañana: resumen a las 8:00 y a las 19:00 (una hora antes del corte de las 20): pedidos pagos con la
//   entrega sin definir o con un derivado de entrega sin resolver.
// · ⏰ Re-aviso: derivado de entrega o de pago que sigue sin resolver 1 h después: se avisa una vez más.
// Nada sale entre las 23 y las 8: queda en cola y sale a las 8. Dentro de las 24 h de WhatsApp va como texto común; si no,
// con la plantilla emma_aviso_equipo. Registro (solo el servidor): config 'alertasEquipo' (en prueba 'alertasEquipoPrueba').
import { sb, hoyUY, leerConfig, telKeyDe, pagado, calcTotal, cargarModelos, parcialDe, motivosDe, pruebaDe } from './tools.ts';
import { listaEquipo } from './equipo.ts';
import { leerAjustes, api, ultimaEntrada } from './envios.ts';
import { PLANTILLAS_ENVIOS as PL, varOk } from '../whatsapp-plantillas.ts';
import { tareasRetiros, resumenRetiros } from './retiros.ts';

const TZ = 'America/Montevideo';
const VENTANA_MS = 23.5 * 3600e3;
export const HORAS_RESUMEN = ['08:00', '19:00'];  // 19:00 = una hora antes del corte de las 20 (lo pagado después sale un día más tarde)
const REAVISO_MS = 60 * 60e3;
const esPruebaTk = (tk: string) => /^99000\d{3}$/.test(tk);
const esIdPrueba = (id: string) => /^(cb|pb|pw)99000\d{3}/.test(id);
const ahoraMs = () => { const v = pruebaDe('ahoraPrueba'); const t = v ? Date.parse(String(v)) : NaN; return Number.isFinite(t) ? t : Date.now(); };
const hhmm = (ms: number) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
const fechaMs = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(ms));
const deNoche = (ms: number) => { const h = hhmm(ms); return h >= '23:00' || h < '08:00'; };
const pesos = (n: number) => '$' + Math.round(n).toLocaleString('es-UY').replace(/,/g, '.');
const corta = (iso: string) => { try { return new Intl.DateTimeFormat('es-UY', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)).replace(',', ''); } catch (_) { return ''; } };
const nombreDe = (c: any) => String(c?.nombre || c?.datos?.nombre || 'Sin nombre').trim();

// ─── Registro ─────────────────────────────────────────────────────
const claveReg = (prueba: boolean) => prueba ? 'alertasEquipoPrueba' : 'alertasEquipo';
async function leerReg(prueba: boolean): Promise<Record<string, any>> {
  const { data } = await sb.from('config').select('valor').eq('clave', claveReg(prueba)).maybeSingle();
  return data?.valor && typeof data.valor === 'object' ? { ...data.valor } : {};
}
async function guardarReg(prueba: boolean, reg: Record<string, any>) {
  const corte = new Date(Date.now() - 7 * 864e5).toISOString();
  for (const [k, v] of Object.entries(reg)) if (String((v as any)?.ts || '') < corte) delete reg[k];
  await sb.from('config').upsert({ clave: claveReg(prueba), valor: reg, actualizado: new Date().toISOString() }, { onConflict: 'clave' });
}
/** Modo prueba: borra del registro lo de ese número. */
export async function limpiarAlertasPrueba(tk: string) {
  const reg = await leerReg(true); let cambio = false;
  for (const k of Object.keys(reg)) if (reg[k]?.tk === tk || k.includes(tk)) { delete reg[k]; cambio = true; }
  if (cambio) await guardarReg(true, reg);
}
/** Modo prueba: las alertas de ese número (lo que se le habría mandado al equipo). */
export async function alertasDePrueba(tk: string) {
  const reg = await leerReg(true);
  return Object.entries(reg).filter(([k, v]: any) => v?.tk === tk || k.includes(tk)).map(([k, v]: any) => ({ clave: k, ...v }));
}

// ─── Envío ────────────────────────────────────────────────────────
/** pl = [pedido(s), clienta, pendiente] para la plantilla emma_aviso_pedido (sin pl, o si no sale, la vieja emma_aviso_equipo). Puede ser una lista (resumen: una por clienta). */
type PL3 = [string, string, string];
async function mandarEquipo(texto: string, simular: boolean, pl?: PL3 | PL3[] | null): Promise<{ via: string; error?: string }> {
  const cfg = await leerConfig(), eq = listaEquipo(cfg);
  if (!eq.length) return { via: 'sin equipo (Mabel → Chat madre)' };
  if (simular) return { via: 'simulado (' + eq.length + ')' };
  const A = await leerAjustes(), vias: string[] = [], errs: string[] = [];
  for (const m of eq) {
    const tk = telKeyDe(m.tel);
    try {
      const abierta = Date.now() - await ultimaEntrada(tk) < VENTANA_MS;
      if (abierta) {
        const id = await api(A, { to: m.tel, type: 'text', text: { body: texto, preview_url: false } });
        await sb.from('mabel_mensajes').insert({ id, tel_key: tk, wa_id: m.tel, direccion: 'out', tipo: 'equipo', texto, procesado: true, media: { alerta: true } });
        vias.push(m.nombre + ': texto'); continue;
      }
      // 10/12 (v137): plantilla de servicio por pedido (emma_aviso_pedido); si no sale (sin aprobar), la vieja emma_aviso_equipo
      const lista: PL3[] = !pl ? [] : (Array.isArray(pl[0]) ? pl as PL3[] : [pl as PL3]);
      const tpl = async (p: any, vs: string[]) => {
        const id = await api(A, { to: m.tel, type: 'template', template: { name: p.nombre, language: { code: 'es' }, components: [{ type: 'body', parameters: vs.map((x) => ({ type: 'text', text: x })) }] } });
        await sb.from('mabel_mensajes').insert({ id, tel_key: tk, wa_id: m.tel, direccion: 'out', tipo: 'equipo', texto: p.texto(vs), procesado: true, media: { alerta: true, plantilla: p.nombre } });
      };
      let ok = 0, err1 = '';
      // 10/12 (v137): resumen con más de 3 clientas → un solo aviso con emma_aviso_sistema (no una plantilla por clienta)
      if (lista.length > 3) {
        const n = lista.reduce((t, x) => t + String(x[0]).split(',').length, 0);
        try { await tpl(PL.emma_aviso_sistema, ['hay ' + n + ' pendientes de entrega y pago para hoy', String(n)]); vias.push(m.nombre + ': plantilla sistema'); continue; }
        catch (e) { err1 = String((e as Error).message || e).slice(0, 100); }
      } else
      for (const x of lista.slice(0, 6)) { const vs = x.map((y) => varOk(y).slice(0, 300)); if (vs.some((y) => !y)) continue; try { await tpl(PL.emma_aviso_pedido, vs); ok++; } catch (e) { err1 = String((e as Error).message || e).slice(0, 100); break; } }
      if (ok) { vias.push(m.nombre + ': plantilla pedido' + (ok > 1 ? ' ×' + ok : '')); continue; }
      await tpl(PL.emma_aviso_equipo, [varOk(texto).slice(0, 900)]);
      vias.push(m.nombre + ': plantilla vieja' + (err1 ? ' (pedido: ' + err1 + ')' : ''));
    } catch (e) { errs.push(m.nombre + ': ' + String((e as Error).message || e).slice(0, 120)); }
  }
  return { via: vias.join(', ') || 'falló', ...(errs.length ? { error: errs.join(' · ') } : {}) };
}

/** Alerta al equipo. Una sola vez por clave. De noche queda en cola (sale a las 8). */
export async function alertarEquipo(clave: string, texto: string, o: { tk?: string; tipo: string; dv?: string; categoria?: string; sinAviso?: boolean; pl?: PL3 | PL3[] | null } = { tipo: 'aviso' }) {
  try {
    const prueba = !!o.tk && esPruebaTk(o.tk), ms = ahoraMs();
    const reg = await leerReg(prueba);
    if (reg[clave]) return { ya: true };
    const base: any = { ts: new Date(ms).toISOString(), tipo: o.tipo, texto, ...(o.tk ? { tk: o.tk } : {}), ...(o.dv ? { dv: o.dv } : {}), ...(o.categoria ? { categoria: o.categoria } : {}), ...(o.pl ? { pl: o.pl } : {}) };
    if (o.sinAviso) reg[clave] = { ...base, estado: 'anotado' };          // solo para el re-aviso de 1 h
    else if (deNoche(ms)) reg[clave] = { ...base, estado: 'cola' };
    else { const r = await mandarEquipo(texto, prueba, o.pl); reg[clave] = { ...base, estado: 'enviado', enviado: new Date().toISOString(), via: r.via, ...(r.error ? { error: r.error } : {}) }; }
    await guardarReg(prueba, reg);
    return reg[clave];
  } catch (e) { console.error('alertas:', (e as Error).message); return null; }
}

// ─── Pedidos abiertos de una clienta (para el texto) ─────────────
async function abiertosTxt(cids: string[]): Promise<{ txt: string; filas: any[] }> {
  if (!cids.length) return { txt: '', filas: [] };
  const { data } = await sb.from('pedidos').select('id,live_id,estado,datos').in('clienta_id', cids).eq('borrado', false).in('estado', ['pendiente', 'listo', 'guardado']);
  const filas = (data || []).filter((r: any) => !r.datos?.cambio).sort((a: any, b: any) => (+a.datos?.num || 0) - (+b.datos?.num || 0));
  const txt = filas.map((r: any) => '#' + r.datos.num + ' (' + (pagado(r.datos) ? 'pago' : r.estado === 'guardado' ? 'guardado' : 'sin pagar') + ')').join(', ');
  return { txt, filas };
}

/** Hook de registrarDerivado (tools.ts): 📦 en el momento para los de entrega; los de pago quedan anotados para el re-aviso. */
export async function alertaDerivado(telKey: string, c: any, motivo: string, categoria: string, dvId: string, origen: string) {
  if (!['entrega', 'pago'].includes(categoria) || origen === 'grisal' || !dvId || telKey === 'mabel-sistema') return;
  const hoy = fechaMs(ahoraMs()), clave = 'dv|' + dvId + '|' + categoria + '|' + hoy;
  const { txt, filas } = await abiertosTxt(c?.id ? [c.id] : []);
  const nom = nombreDe(c), mot = String(motivo).replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  const nums = filas.map((r: any) => r.datos.num).join(', #');
  if (categoria === 'entrega') {
    const texto = `📦 Entrega para mañana: ${nom}${txt ? ' ' + txt : ''}. ${String(motivo).replace(/\s+/g, ' ').trim().replace(/\.$/, '')}. Falta cargar.`;
    await alertarEquipo(clave, texto, { tk: telKey, tipo: 'entrega', dv: dvId, categoria, pl: nums ? [nums, nom, 'entrega para mañana: ' + mot.slice(0, 200) + '. Falta cargar'] : null });
  } else {
    await alertarEquipo(clave, `💳 Pago para revisar: ${nom}${txt ? ' ' + txt : ''}. ${String(motivo).replace(/\s+/g, ' ').trim().replace(/\.$/, '')}.`, { tk: telKey, tipo: 'pago', dv: dvId, categoria, sinAviso: true, pl: nums ? [nums, nom, 'pago para revisar: ' + mot.slice(0, 200)] : null });
  }
}

/** 💸 Pago sin aplicar (tools.ts, marcarPagado): ya quedó guardado en la ficha. */
export async function alertaSinAplicar(telKey: string, c: any, g: { id: string; monto: number; cuenta: string; fecha: string }, deben: { num: number; falta: number }[]) {
  const texto = `💸 Pago sin aplicar: ${nombreDe(c)} mandó ${pesos(g.monto)} (${g.cuenta}, ${corta(g.fecha)})`
    + (deben.length ? ` y no coincide con lo que debe: ${deben.map((x) => '#' + x.num + ' ' + pesos(x.falta)).join(', ')}` : ' y no tiene pedidos sin pagar')
    + '. Quedó a cuenta en su ficha: repartilo desde Pagos (Emma Pedidos). A la clienta no se le dijo que quedó saldado.';
  const nums = deben.map((x) => x.num).join(', #');
  await alertarEquipo('sa|' + g.id, texto, { tk: telKey, tipo: 'sin_aplicar', categoria: 'pago', pl: nums ? [nums, nombreDe(c), `pago de ${pesos(g.monto)} (${g.cuenta}) que no coincide con lo que debe, quedó a cuenta: repartilo desde Pagos`] : null });
}

// ─── Resumen 🚚 Para salir mañana ─────────────────────────────────
export async function resumenParaSalir(soloClienta?: string): Promise<{ texto: string; items: any[]; pl?: PL3[] }> {
  let q = sb.from('pedidos').select('id,clienta_id,live_id,estado,entrega,datos').eq('borrado', false).in('estado', ['pendiente', 'listo']);
  if (soloClienta) q = q.eq('clienta_id', soloClienta);
  const { data } = await q.limit(2000);
  const prueba = !!soloClienta && esIdPrueba(soloClienta);
  const filas = (data || []).filter((r: any) => (prueba || !esIdPrueba(r.id)) && !r.datos?.cambio && pagado(r.datos || {}) && !r.datos?.guardadoSinPagar);
  if (!filas.length) return { texto: '', items: [] };
  const cids = [...new Set(filas.map((r: any) => r.clienta_id).filter(Boolean))];
  const { data: cls } = await sb.from('clientas').select('id,nombre,tel_key,datos').in('id', cids);
  const cli = new Map((cls || []).map((c: any) => [c.id, c]));
  // derivados de entrega abiertos de esas clientas
  const tks = [...new Set((cls || []).map((c: any) => String(c.tel_key || '')).filter(Boolean))];
  const dvAbiertos = new Map<string, string>();
  if (tks.length) {
    const { data: dvs } = await sb.from('derivados').select('datos').eq('borrado', false).in('datos->>telKey', tks).is('datos->>resuelto', null).limit(500);
    for (const r of dvs || []) {
      const ms = motivosDe(r.datos).filter((m: any) => m.categoria === 'entrega');
      if (ms.length) dvAbiertos.set(String(r.datos.telKey), String(ms[ms.length - 1].motivo || '').slice(0, 90));
    }
  }
  const items: any[] = [];
  for (const r of filas) {
    const c: any = cli.get(r.clienta_id), p = r.datos || {};
    const sinEnt = !p.entrega || p.entrega === 'sin_definir';
    const sinAg = p.entrega === 'agencia' && !c?.datos?.agencia && !p.envio?.agencia;
    const dv = c ? dvAbiertos.get(String(c.tel_key || '')) : undefined;
    if (!sinEnt && !sinAg && !dv) continue;
    items.push({ cid: r.clienta_id, num: +p.num, nombre: nombreDe(c), falta: sinEnt ? 'falta definir la entrega' : sinAg ? 'falta la agencia' : 'derivado de entrega sin resolver: ' + dv });
  }
  if (!items.length) return { texto: '', items: [] };
  // una línea por clienta
  const por = new Map<string, any>();
  for (const x of items.sort((a, b) => a.num - b.num)) { const y = por.get(x.cid); if (y) { y.nums.push(x.num); } else por.set(x.cid, { ...x, nums: [x.num] }); }
  const lineas = [...por.values()].map((x) => '• ' + x.nombre + ' ' + x.nums.map((n: number) => '#' + n).join(' ') + ': ' + x.falta);
  const pl = [...por.values()].map((x) => [x.nums.join(', #'), x.nombre, 'para salir mañana, ' + x.falta] as PL3);
  return { texto: '🚚 Para salir mañana (pagos sin entrega lista):\n' + lineas.join('\n'), items, pl };
}

// ─── Repaso (cada minuto) ─────────────────────────────────────────
export async function tareasAlertas(opt: { soloClienta?: string; tk?: string } = {}): Promise<any[]> {
  const ms = ahoraMs(), h = hhmm(ms), hoy = fechaMs(ms), hechos: any[] = [];
  const prueba = !!opt.tk && esPruebaTk(opt.tk);
  if (deNoche(ms)) return hechos;
  // 0) 07:50: retiros que no vinieron (retiros.ts). Antes de leer el registro: su alerta escribe en él.
  try {
    const hr = await tareasRetiros({ soloClienta: prueba ? opt.soloClienta : undefined, tk: opt.tk, alertar: (k, t, pl) => alertarEquipo(k, t, { tk: opt.tk, tipo: 'retiros', pl }) });
    if (hr) hechos.push({ retiros: hr });
  } catch (e) { hechos.push({ retiros: 'error ' + String((e as Error).message || e).slice(0, 120) }); }
  const reg = await leerReg(prueba); let cambio = false;
  // 1) Lo que quedó en cola de noche sale a las 8.
  for (const [k, v] of Object.entries(reg) as [string, any][]) {
    if (v?.estado !== 'cola' || (prueba && v.tk !== opt.tk)) continue;
    const r = await mandarEquipo(v.texto, prueba, v.pl);
    reg[k] = { ...v, ts: new Date(ms).toISOString(), estado: 'enviado', enviado: new Date().toISOString(), via: r.via, deCola: true, ...(r.error ? { error: r.error } : {}) };
    cambio = true; hechos.push({ cola: k, via: r.via });
  }
  // 2) Resumen a las 8:00 y a las 19:00 (una vez por día y horario; dentro de los 50 min siguientes).
  for (const hr of HORAS_RESUMEN) {
    const k = 'resumen|' + hoy + '|' + hr + (prueba ? '|' + opt.tk : '');
    const [H, M] = hr.split(':').map(Number), [hh, mm] = h.split(':').map(Number), dif = (hh * 60 + mm) - (H * 60 + M);
    if (reg[k] || dif < 0 || dif > 50) continue;
    let { texto, items, pl } = await resumenParaSalir(prueba ? opt.soloClienta : undefined);
    if (hr === '08:00') { // 10/12: retiros que no vinieron y siguen igual (los avisados hoy a las 07:50 no se repiten)
      const rr = await resumenRetiros(prueba ? opt.soloClienta : undefined, opt.tk).catch(() => ({ lineas: [] as string[], pl: [] as PL3[] }));
      if (rr.lineas.length) { texto = (texto ? texto + '\n\n' : '') + '🏪 Retiros que no vinieron:\n' + rr.lineas.join('\n'); items = [...items, ...rr.lineas]; pl = [...(pl || []), ...rr.pl]; }
    }
    if (!texto) { reg[k] = { ts: new Date(ms).toISOString(), tipo: 'resumen', estado: 'nada', ...(prueba ? { tk: opt.tk } : {}) }; cambio = true; continue; }
    const r = await mandarEquipo(texto, prueba, pl);
    reg[k] = { ts: new Date(ms).toISOString(), tipo: 'resumen', texto, n: items.length, estado: 'enviado', via: r.via, ...(r.error ? { error: r.error } : {}), ...(prueba ? { tk: opt.tk } : {}) };
    cambio = true; hechos.push({ resumen: hr, n: items.length });
  }
  // 3) Derivados de entrega o pago sin resolver 1 h después: un re-aviso.
  const cand = (Object.entries(reg) as [string, any][]).filter(([, v]) => v?.dv && !v.reaviso && ['entrega', 'pago'].includes(v.categoria) && v.tipo !== 'sin_aplicar' && ms - Date.parse(v.ts) >= REAVISO_MS && (!prueba || v.tk === opt.tk));
  if (cand.length) {
    const ids = [...new Set(cand.map(([, v]) => v.dv))];
    const { data: dvs } = await sb.from('derivados').select('id,datos').in('id', ids);
    const abiertos = new Set((dvs || []).filter((r: any) => r.datos && !r.datos.resuelto).map((r: any) => r.id));
    for (const [k, v] of cand) {
      if (!abiertos.has(v.dv)) { reg[k] = { ...v, reaviso: 'resuelto antes' }; cambio = true; continue; }
      const texto = '⏰ Sigue sin respuesta (más de 1 h): ' + String(v.texto || '').replace(/^\S+\s/, '');
      const r = await mandarEquipo(texto, prueba, v.pl ? [v.pl[0], v.pl[1], 'sigue sin respuesta (más de 1 h): ' + v.pl[2]] as PL3 : null);
      reg[k] = { ...v, reaviso: new Date().toISOString(), reavisoTexto: texto, reavisoVia: r.via };
      cambio = true; hechos.push({ reaviso: k, via: r.via });
    }
  }
  if (cambio) await guardarReg(prueba, reg);
  return hechos;
}

/** Lo que debe una clienta (para el texto del 💸). */
export async function debenDe(filas: any[], lives: Map<string, any>): Promise<{ num: number; falta: number }[]> {
  await cargarModelos(filas);
  return filas.filter((r) => !pagado(r.datos) && r.estado !== 'guardado').map((r) => ({ num: +r.datos.num, falta: Math.max(0, calcTotal(r.datos, lives.get(r.live_id)) - parcialDe(r.datos)) })).sort((a, b) => a.num - b.num);
}
export { hoyUY };
