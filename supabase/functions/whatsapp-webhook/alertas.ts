// Alertas del chat madre: avisos por WhatsApp a los números del equipo (config.equipoNumeros).
// 11/12 (eran demasiadas): en el momento SOLO 📦 entrega de un pedido pago que espera la entrega (y ⚠️ Mabel caída, por caida.ts).
// Todo lo demás (💳 pagos para revisar, 💸 pagos sin aplicar, 🏪 no vino ni pagó, 📋 pedidos viejos, ⏰ sin respuesta 1 h,
// 🚚 para salir mañana) va en UN mensaje a las 8, 13 y 19 (HORAS_RESUMEN). Con vivo en curso no sale nada; al terminar, un resumen.
// Misma clienta y mismo tema: una vez por día. Modo limpieza: sin alertas de pagos de pedidos de vivos anteriores al 09/12.
// Nada sale entre las 23 y las 8. Dentro de las 24 h de WhatsApp va como texto común; si no, plantillas (emma_aviso_pedido…).
// Registro (solo el servidor): config 'alertasEquipo' (en prueba 'alertasEquipoPrueba').
import { sb, hoyUY, leerConfig, telKeyDe, pagado, calcTotal, cargarModelos, parcialDe, motivosDe, pruebaDe, vivoEnCurso } from './tools.ts';
import { listaEquipo } from './equipo.ts';
import { leerAjustes, api, ultimaEntrada } from './envios.ts';
import { PLANTILLAS_ENVIOS as PL, varOk } from '../whatsapp-plantillas.ts';
import { tareasRetiros, resumenRetiros } from './retiros.ts';

const TZ = 'America/Montevideo';
const VENTANA_MS = 23.5 * 3600e3;
// 30/12 (Auditoría, 8.1 aprobada 16/12): un solo resumen por día, a las 19, con pagos a revisar y retiros. Los envíos los cubre el repaso de 13:51 y 20:51.
export const HORAS_RESUMEN = ['19:00'];  // 11/12: un solo resumen con todo lo no urgente (19:00 = una hora antes del corte de las 20)
// 11/12 (eran demasiadas): en el momento solo 📦 entrega de un pedido PAGO sin entrega cargada (y Mabel caída, que va por caida.ts).
// Todo lo demás espera al resumen. Con vivo en curso no sale nada: al terminar el vivo, un resumen. Misma clienta y mismo tema: una vez por día.
// Modo limpieza: sin alertas de pagos de pedidos de vivos anteriores al 09/12.
export const LIMPIEZA_ALERTAS = '2026-12-09';
const TITULOS: Record<string, string> = { entrega: '📦 Entregas', pago: '💳 Pagos para revisar', sin_aplicar: '💸 Pagos sin aplicar', retiros: '🏪 No vinieron ni pagaron', espera: '🔎 Escribieron por su pedido y no apareció en 3 h', cambio: '👗 Cambios de talle', viejos: '📋 Pedidos viejos para revisar', reclamo: '😠 Reclamos', aviso: 'Otros' };
const REAVISO_MS = 60 * 60e3;
/** 30/12: la diferencia que nombra el motivo de un pase de pago ("faltan $N", "sobran $N", "de más/menos $N"). */
const difPago = (mot: string) => {
  const kw = [...String(mot).matchAll(/(?:faltan|sobran|de m[aá]s|de menos|diferencia)[^$\d]{0,12}\$\s?([\d.]+)/gi)].map((m) => +m[1].replace(/\./g, '') || 0);
  if (kw.length) return Math.max(...kw);
  // 30/12 (prueba): sin "faltan" ni "sobran" (ej. "no coincide"), la diferencia entre los dos primeros montos que nombra (transfirió y esperado)
  const ms = [...String(mot).matchAll(/\$\s?([\d.]+)/g)].map((m) => +m[1].replace(/\./g, '') || 0).filter((n) => n > 0);
  return ms.length >= 2 ? Math.abs(ms[0] - ms[1]) : 0;
};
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
// 11/12: el registro ya no se pisa entero. leerReg guarda una foto de lo leído; guardarReg escribe solo lo que cambió
// (claves nuevas, cambiadas o borradas) sobre la versión actual de la base, con control de versión (actualizado).
// Así dos alertas en el mismo segundo (dos clientas, o el repaso y un turno) ya no se pierden.
const fotos = new WeakMap<object, string>();
async function leerReg(prueba: boolean): Promise<Record<string, any>> {
  const { data } = await sb.from('config').select('valor').eq('clave', claveReg(prueba)).maybeSingle();
  const reg = data?.valor && typeof data.valor === 'object' ? { ...data.valor } : {};
  fotos.set(reg, JSON.stringify(reg));
  return reg;
}
async function guardarReg(prueba: boolean, reg: Record<string, any>) {
  const corte = new Date(Date.now() - 7 * 864e5).toISOString();
  const antes: Record<string, any> = JSON.parse(fotos.get(reg) || '{}');
  const cambios: Record<string, any> = {}, borrados: string[] = [];
  for (const [k, v] of Object.entries(reg)) if (JSON.stringify(v) !== JSON.stringify(antes[k])) cambios[k] = v;
  for (const k of Object.keys(antes)) if (!(k in reg)) borrados.push(k);
  for (let i = 0; i < 5; i++) {
    const { data } = await sb.from('config').select('valor,actualizado').eq('clave', claveReg(prueba)).maybeSingle();
    const base: Record<string, any> = data?.valor && typeof data.valor === 'object' ? { ...data.valor } : {};
    for (const k of borrados) delete base[k];
    Object.assign(base, cambios);
    for (const [k, v] of Object.entries(base)) if (String((v as any)?.ts || '') < corte) delete base[k];
    const ahora = new Date().toISOString();
    if (!data) {
      const { error } = await sb.from('config').insert({ clave: claveReg(prueba), valor: base, actualizado: ahora });
      if (!error) { fotos.set(reg, JSON.stringify(base)); return; }
    } else {
      const { data: ok } = await sb.from('config').update({ valor: base, actualizado: ahora }).eq('clave', claveReg(prueba)).eq('actualizado', data.actualizado).select('clave');
      if (ok?.length) { fotos.set(reg, JSON.stringify(base)); return; }
    }
    await new Promise((r) => setTimeout(r, 80 + Math.random() * 200));
  }
  throw new Error('registro de alertas: no se pudo guardar (muchos cambios a la vez)');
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

/** Alerta al equipo. Una sola vez por clave. Solo `inmediata` sale en el momento (de día y sin vivo); el resto va al próximo resumen. */
export async function alertarEquipo(clave: string, texto: string, o: { tk?: string; tipo: string; dv?: string; categoria?: string; sinAviso?: boolean; inmediata?: boolean; pl?: PL3 | PL3[] | null } = { tipo: 'aviso' }) {
  try {
    const prueba = !!o.tk && esPruebaTk(o.tk), ms = ahoraMs(), hoy = fechaMs(ms);
    const reg = await leerReg(prueba);
    if (reg[clave]) return { ya: true };
    const base: any = { ts: new Date(ms).toISOString(), tipo: o.tipo, texto, ...(o.tk ? { tk: o.tk } : {}), ...(o.dv ? { dv: o.dv } : {}), ...(o.categoria ? { categoria: o.categoria } : {}), ...(o.pl ? { pl: o.pl } : {}) };
    // Misma clienta y mismo tema: una sola vez por día.
    const repetida = !!o.tk && !o.sinAviso && Object.values(reg).some((v: any) => v?.tk === o.tk && v.tipo === o.tipo && v.estado !== 'anotado' && v.estado !== 'repetida' && fechaMs(Date.parse(v.ts)) === hoy);
    if (repetida) reg[clave] = { ...base, estado: 'repetida' };
    else if (o.sinAviso) reg[clave] = { ...base, estado: 'anotado' };          // solo para el "sin respuesta 1 h" del resumen
    else if (!o.inmediata) reg[clave] = { ...base, estado: 'resumen' };
    else if (deNoche(ms) || await vivoEnCurso(null)) reg[clave] = { ...base, estado: 'cola' };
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

/** 30/12 (prueba final): la diferencia de un pase de pago con los datos de sus pedidos: lo que debe (total menos lo ya pagado a cuenta) contra el
 *  monto que mandó (el primero que nombra el motivo). Si no debe nada o no hay monto, se usa lo que dice el motivo (faltan/sobran o dos montos). */
async function difConPedidos(filas: any[], mot: string): Promise<number> {
  const delTexto = difPago(mot);
  try {
    const m = String(mot).match(/\$\s?([\d.]+)/); const mandado = m ? +m[1].replace(/\./g, '') || 0 : 0;
    const sinPagar = filas.filter((r: any) => !pagado(r.datos || {}));
    if (!mandado || !sinPagar.length) return delTexto;
    await cargarModelos(sinPagar);
    const { data: ls } = await sb.from('lives').select('id,nombre,fecha,datos').in('id', [...new Set(sinPagar.map((r: any) => r.live_id))]);
    const lv = new Map((ls || []).map((l: any) => [l.id, l]));
    const debe = sinPagar.reduce((t: number, r: any) => t + Math.max(0, calcTotal(r.datos, lv.get(r.live_id)) - parcialDe(r.datos)), 0);
    return debe > 0 ? Math.max(delTexto, Math.abs(debe - mandado)) : delTexto;
  } catch (_) { return delTexto; }
}

/** Modo limpieza: ¿todos esos pedidos son de vivos anteriores al 09/12? (entonces no se alerta por pagos). */
async function soloViejos(filas: any[]): Promise<boolean> {
  if (!filas.length || (await leerConfig()).modoLimpieza === false) return false;
  const { data } = await sb.from('lives').select('id,fecha').in('id', [...new Set(filas.map((r: any) => r.live_id))]);
  const f = new Map((data || []).map((l: any) => [l.id, String(l.fecha || '').slice(0, 10)]));
  return filas.every((r: any) => (f.get(r.live_id) || '') < LIMPIEZA_ALERTAS);
}

/** Hook de registrarDerivado (tools.ts): 📦 en el momento para los de entrega; los de pago quedan anotados para el re-aviso. */
export async function alertaDerivado(telKey: string, c: any, motivo: string, categoria: string, dvId: string, origen: string) {
  // 18/12 (tanda 3, auditoría punto 5 y 16): el cambio de talle avisa al equipo en el momento.
  // 30/12 (Auditoría): el aviso inmediato de cambio de talle se sacó (19/12: los cambios vuelven a ser como antes).
  // En el momento: clienta enojada o reclamo.
  if (dvId && telKey !== 'mabel-sistema' && /enoj|indignad|harta|una verg[üu]enza|estafa|denunci|reclam|me mandaron otr|lleg[oó] (roto|rota|mal)|no me lleg[oó]/i.test(String(motivo))) {
    const nomR = nombreDe(c), motR = String(motivo).replace(/\s+/g, ' ').trim().replace(/\.$/, '');
    await alertarEquipo('reclamo|' + dvId + '|' + fechaMs(ahoraMs()), `😠 Reclamo: ${nomR}. ${motR}.`, { tk: telKey, tipo: 'reclamo', dv: dvId, categoria, inmediata: true, pl: [String(motR.match(/#(\d+)/)?.[1] || '-'), nomR, 'reclamo: ' + motR.slice(0, 200)] });
    return;
  }
  if (false) {
    const nomC = nombreDe(c), motC = String(motivo).replace(/\s+/g, ' ').trim().replace(/\.$/, '');
    await alertarEquipo('cambio|' + dvId + '|' + fechaMs(ahoraMs()), `👗 Cambio de talle: ${nomC}. ${motC}.`, { tk: telKey, tipo: 'cambio', dv: dvId, categoria, inmediata: true, pl: [String(motC.match(/#(\d+)/)?.[1] || '-'), nomC, 'cambio de talle: ' + motC.slice(0, 200)] });
    return;
  }
  // 01/01 (Auditoría, decisión 4): pedido que tenía que salir y nadie marcó la salida: aviso en el momento.
  if (dvId && telKey !== 'mabel-sistema' && /tenía que salir el .* no figura despachado/i.test(String(motivo))) {
    const nomS = nombreDe(c), motS = String(motivo).replace(/\s+/g, ' ').trim().replace(/\.$/, '');
    await alertarEquipo('sinsalida|' + dvId + '|' + fechaMs(ahoraMs()), `📦 Pregunta por su pedido: ${nomS}. ${motS}.`, { tk: telKey, tipo: 'entrega', dv: dvId, categoria, inmediata: true, pl: [String(motS.match(/#(\d+)/)?.[1] || '-'), nomS, 'sin salida: ' + motS.slice(0, 200)] });
    return;
  }
  // 30/12 (Auditoría, 8.1): las entregas ya no avisan (las cubre el repaso de envíos); solo los pagos.
  if (categoria !== 'pago' || origen === 'grisal' || !dvId || telKey === 'mabel-sistema') return;
  const hoy = fechaMs(ahoraMs()), clave = 'dv|' + dvId + '|' + categoria + '|' + hoy;
  const { txt, filas } = await abiertosTxt(c?.id ? [c.id] : []);
  const nom = nombreDe(c), mot = String(motivo).replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  const nums = filas.map((r: any) => r.datos.num).join(', #');
  if (categoria === 'entrega') {
    const texto = `📦 Entrega para mañana: ${nom}${txt ? ' ' + txt : ''}. ${String(motivo).replace(/\s+/g, ' ').trim().replace(/\.$/, '')}. Falta cargar.`;
    const inmediata = filas.some((r: any) => pagado(r.datos || {}));  // en el momento solo si hay un pedido pago esperando la entrega
    await alertarEquipo(clave, texto, { tk: telKey, tipo: 'entrega', dv: dvId, categoria, inmediata, pl: nums ? [nums, nom, 'entrega para mañana: ' + mot.slice(0, 200) + '. Falta cargar'] : null });
  } else {
    if (await soloViejos(filas.filter((r: any) => !pagado(r.datos || {})))) return;
    await alertarEquipo(clave, `💳 Pago para revisar: ${nom}${txt ? ' ' + txt : ''}. ${String(motivo).replace(/\s+/g, ' ').trim().replace(/\.$/, '')}.`, { tk: telKey, tipo: 'pago', dv: dvId, categoria, ...((await difConPedidos(filas, mot)) > 500 ? { inmediata: true } : { sinAviso: true }), pl: nums ? [nums, nom, 'pago para revisar: ' + mot.slice(0, 200)] : null }); // 30/12 (8.1): no cierra por más de $500 = en el momento
  }
}

/** 💸 Pago sin aplicar (tools.ts, marcarPagado): ya quedó guardado en la ficha. */
export async function alertaSinAplicar(telKey: string, c: any, g: { id: string; monto: number; cuenta: string; fecha: string }, deben: { num: number; falta: number }[]) {
  const texto = `💸 Pago sin aplicar: ${nombreDe(c)} mandó ${pesos(g.monto)} (${g.cuenta}, ${corta(g.fecha)})`
    + (deben.length ? ` y no coincide con lo que debe: ${deben.map((x) => '#' + x.num + ' ' + pesos(x.falta)).join(', ')}` : ' y no tiene pedidos sin pagar')
    + '. Quedó a cuenta en su ficha: repartilo desde Pagos (Emma Pedidos). A la clienta no se le dijo que quedó saldado.';
  const nums = deben.map((x) => x.num).join(', #');
  if (deben.length) { const { filas } = await abiertosTxt(c?.id ? [c.id] : []); if (await soloViejos(filas.filter((r: any) => deben.some((x) => x.num === +r.datos?.num)))) return; }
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

// ─── 18/12 (tanda 3, fin del vivo): las que escribieron por su pedido y no apareció ──
// Son las conversaciones con datos.buscar (vincular_pedido sin resultado: el repaso las busca cada minuto durante 3 h).
// Al apagar el botón del vivo van en el resumen de fin del vivo; las que vencen después (3 h sin aparecer) salen solas.
const telLindo = (tk: string) => { const t = '0' + tk; return t.length === 9 ? t.slice(0, 3) + ' ' + t.slice(3, 6) + ' ' + t.slice(6) : t; };
async function lineasEspera(convs: any[]): Promise<string[]> {
  if (!convs.length) return [];
  const tks = convs.map((c: any) => String(c.id)), desde = convs.map((c: any) => String(c.datos.buscar.ts || '')).sort()[0] || new Date(Date.now() - 6 * 3600e3).toISOString();
  const { data: ms } = await sb.from('mabel_mensajes').select('tel_key,texto,creado').in('tel_key', tks).eq('direccion', 'in').eq('tipo', 'text').gte('creado', new Date(Date.parse(desde) - 30 * 60e3).toISOString()).order('creado', { ascending: false }).limit(1000);
  const ult = new Map<string, string>();
  for (const m of ms || []) if (!ult.has(m.tel_key) && String(m.texto || '').trim()) ult.set(m.tel_key, String(m.texto).replace(/\s+/g, ' ').trim());
  return convs.sort((a: any, b: any) => String(a.datos.buscar.ts || '').localeCompare(String(b.datos.buscar.ts || ''))).map((c: any) => {
    const b = c.datos.buscar || {}, txt = ult.get(String(c.id)) || '', q = String(b.nombre || '').trim() || (b.num ? '#' + b.num : '') || String(b.prenda || '').trim();
    return '• ' + telLindo(String(c.id)) + (txt ? ': "' + (txt.length > 90 ? txt.slice(0, 90) + '…' : txt) + '"' : '') + (q ? ' · buscó: ' + q : '');
  });
}
async function conversacionesEnEspera(prueba: boolean, tk?: string): Promise<any[]> {
  let q = sb.from('conversaciones').select('id,datos').eq('borrado', false).not('datos->buscar', 'is', null);
  if (prueba && tk) q = q.eq('id', tk);
  const { data } = await q.limit(500);
  const eq = new Set(listaEquipo(await leerConfig()).map((m: any) => telKeyDe(m.tel)));
  return (data || []).filter((c: any) => c.datos?.buscar?.hasta && !eq.has(String(c.id)) && (prueba || !esPruebaTk(String(c.id))));
}

// ─── El resumen (8, 13, 19 y al terminar el vivo): un solo mensaje con todo ──
async function armarResumen(reg: Record<string, any>, cuando: string, ms: number, prueba: boolean, opt: { soloClienta?: string; tk?: string }): Promise<{ texto: string; pl: PL3[]; n: number }> {
  const partes: string[] = []; let pl: PL3[] = []; let n = 0;
  if (cuando === 'fin del vivo') { // 18/12 (tanda 3): primero, las que siguen esperando que aparezca su pedido
    const ahoraIso = new Date(ms).toISOString();
    const cs = (await conversacionesEnEspera(prueba, opt.tk)).filter((c: any) => c.datos.buscar.hasta > ahoraIso);
    const ls = await lineasEspera(cs);
    if (ls.length) {
      partes.push('🔎 Escribieron en el vivo y su pedido no aparece (' + ls.length + '):\n' + ls.join('\n'));
      n += ls.length;
      for (const c of cs) { const k = 'espera|' + c.id + '|' + String(c.datos.buscar.ts || ''); if (!reg[k]) reg[k] = { ts: ahoraIso, tipo: 'espera', estado: 'enviado', enResumen: cuando, tk: String(c.id) }; }
    }
  }
  // 30/12 (Auditoría, 8.1): 🚚 Para salir mañana ya no va en el resumen (lo cubre el repaso de envíos de 13:51 y 20:51)
  if (cuando === '19:00') { // 30/12: con un solo resumen, los retiros van a las 19 · retiros que no vinieron y siguen igual (los de hoy a las 07:50 ya están en la cola de abajo)
    const rr = await resumenRetiros(prueba ? opt.soloClienta : undefined, opt.tk).catch(() => ({ lineas: [] as string[], pl: [] as PL3[] }));
    if (rr.lineas.length) { partes.push('🏪 Retiros que no vinieron:\n' + rr.lineas.join('\n')); pl = [...pl, ...rr.pl]; n += rr.lineas.length; }
  }
  // lo que esperaba el resumen (y lo urgente que quedó en cola de noche o durante el vivo)
  const esp = (Object.entries(reg) as [string, any][]).filter(([, v]) => ['resumen', 'cola'].includes(v?.estado) && (!prueba || v.tk === opt.tk)).sort((a, b) => String(a[1].ts).localeCompare(String(b[1].ts)));
  const grupos = new Map<string, string[]>();
  for (const [k, v] of esp) {
    const t = TITULOS[v.tipo] ? v.tipo : 'aviso', l = grupos.get(t) || [];
    l.push('• ' + String(v.texto || '').replace(/^\S+\s/, '').replace(/\n/g, '\n  ')); grupos.set(t, l);
    if (v.pl) pl = [...pl, ...(Array.isArray(v.pl[0]) ? v.pl : [v.pl])];
    reg[k] = { ...v, estado: 'enviado', enResumen: cuando, enviado: new Date().toISOString() }; n++;
  }
  for (const [t, ls] of grupos) partes.push(TITULOS[t] + ':\n' + ls.join('\n'));
  // derivados de entrega o pago que siguen abiertos 1 h después (una sola vez)
  const cand = (Object.entries(reg) as [string, any][]).filter(([, v]) => v?.dv && !v.reaviso && ['entrega', 'pago'].includes(v.categoria) && v.tipo !== 'sin_aplicar' && v.enResumen !== cuando && ms - Date.parse(v.enviado || v.ts) >= REAVISO_MS && (!prueba || v.tk === opt.tk));
  if (cand.length) {
    const { data: dvs } = await sb.from('derivados').select('id,datos').in('id', [...new Set(cand.map(([, v]) => v.dv))]);
    const abiertos = new Set((dvs || []).filter((r: any) => r.datos && !r.datos.resuelto).map((r: any) => r.id));
    const ls: string[] = [];
    for (const [k, v] of cand) {
      if (!abiertos.has(v.dv)) { reg[k] = { ...v, reaviso: 'resuelto antes' }; continue; }
      ls.push('• ' + String(v.texto || '').replace(/^\S+\s/, ''));
      if (v.pl) pl.push([v.pl[0], v.pl[1], 'sigue sin respuesta (más de 1 h): ' + v.pl[2]] as PL3);
      reg[k] = { ...v, reaviso: new Date().toISOString(), reavisoEn: cuando }; n++;
    }
    if (ls.length) partes.push('⏰ Sin respuesta hace más de 1 h:\n' + ls.join('\n'));
  }
  if (!partes.length) return { texto: '', pl: [], n: 0 };
  // una plantilla por clienta como mucho
  const vistos = new Set<string>(); pl = pl.filter((x) => { const k = x[1]; if (vistos.has(k)) return false; vistos.add(k); return true; });
  return { texto: '🗒️ Resumen' + (cuando === 'fin del vivo' ? ' (terminó el vivo)' : ' de las ' + cuando) + ':\n\n' + partes.join('\n\n'), pl, n };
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
  const kv = 'vivo|' + (prueba ? opt.tk : '');
  // Con vivo en curso no sale nada (salvo Mabel caída, que va por caida.ts). Al terminar el vivo, un resumen.
  if (await vivoEnCurso(null)) {
    if (!reg[kv]) { reg[kv] = { ts: new Date(ms).toISOString(), tipo: 'vivo', estado: 'vivo', ...(prueba ? { tk: opt.tk } : {}) }; await guardarReg(prueba, reg); }
    hechos.push({ vivo: 'en curso: las alertas esperan' });
    return hechos;
  }
  // 18/12 (tanda 3): las que llevan 3 h esperando que aparezca su pedido (y no fueron en el resumen del fin del vivo): una alerta por clienta
  try {
    const ahoraIso = new Date(ms).toISOString(), hace6 = new Date(ms - 12 * 3600e3).toISOString(); // 12 h: las que vencen de noche salen a las 8
    const cs = (await conversacionesEnEspera(prueba, opt.tk)).filter((c: any) => c.datos.buscar.hasta <= ahoraIso && c.datos.buscar.hasta > hace6 && !reg['espera|' + c.id + '|' + String(c.datos.buscar.ts || '')]);
    for (const c of cs.slice(0, 20)) {
      const [l] = await lineasEspera([c]);
      const r = await alertarEquipo('espera|' + c.id + '|' + String(c.datos.buscar.ts || ''), '🔎 ' + l.replace(/^• /, '') + '. Su pedido no apareció en 3 h: buscalo y cargale el teléfono.', { tk: String(c.id), tipo: 'espera', inmediata: true });
      if (r) hechos.push({ espera: c.id, estado: (r as any).estado || 'ya' });
    }
  } catch (e) { hechos.push({ espera: 'error ' + String((e as Error).message || e).slice(0, 120) }); }
  let cuando = '';
  if (reg[kv]) { cuando = 'fin del vivo'; delete reg[kv]; cambio = true; }
  else for (const hr of HORAS_RESUMEN) {
    const k = 'resumen|' + hoy + '|' + hr + (prueba ? '|' + opt.tk : '');
    const [H, M] = hr.split(':').map(Number), [hh, mm] = h.split(':').map(Number), dif = (hh * 60 + mm) - (H * 60 + M);
    if (reg[k] || dif < 0 || dif > 50) continue;
    reg[k] = { ts: new Date(ms).toISOString(), tipo: 'resumen', estado: 'hecho', ...(prueba ? { tk: opt.tk } : {}) }; cambio = true;
    cuando = hr; break;
  }
  if (cuando) {
    const r = await armarResumen(reg, cuando, ms, prueba, opt);
    if (r.texto) {
      const env = await mandarEquipo(r.texto, prueba, r.pl);
      const kr = 'resumenEnviado|' + new Date(ms).toISOString() + (prueba ? '|' + opt.tk : '');
      reg[kr] = { ts: new Date(ms).toISOString(), tipo: 'resumen', texto: r.texto, n: r.n, estado: 'enviado', via: env.via, ...(env.error ? { error: env.error } : {}), ...(prueba ? { tk: opt.tk } : {}) };
      hechos.push({ resumen: cuando, n: r.n, via: env.via });
    } else hechos.push({ resumen: cuando, n: 0 });
    cambio = true;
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
