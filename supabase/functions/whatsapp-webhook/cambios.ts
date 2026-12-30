// 19/12: seguimiento de cambios (pedido de Yoan). La ficha de la clienta lleva datos.cambiosPend:
//   [{ id, num, pid?, prenda, via: 'tienda'|'cadete'|'agencia', estado: 'esperando'|'en_camino'|'llego'|'concretado', creado,
//      ticket?, enCamino?, llego?, concretado?, monto?, avisado? }]
// · Mabel lo anota al pasar el cambio a Yanaina ("Cambio: pedido #N, <prenda>, devuelve por <tienda|cadete|agencia>").
// · Ticket del envío (interior): herramienta cambio_ticket_envio → "en camino" + aviso al equipo.
// · La app (pestaña Cambios) marca "llegó" y "concretado" (suma el saldo a favor). El repaso avisa al equipo y a la clienta.
import { sb, guardarClienta, conReintento, type Ctx } from './tools.ts';
import { alertarEquipo } from './alertas.ts';
import { leerAjustes, api, ultimaEntrada } from './envios.ts';
import { registrarDerivado } from './tools.ts';

const esPrueba = (tk: string) => /^99000\d{3}$/.test(tk);
const VENTANA_MS = 23.5 * 3600e3;
const pesos = (n: number) => '$' + Math.round(n).toLocaleString('es-UY').replace(/,/g, '.');
const nombreDe = (c: any) => String(c?.datos?.nombre || c?.nombre || 'Sin nombre').trim();
const RE_CAMBIO = /Cambio:\s*pedido\s*#\s*(\d+)\s*,\s*(.+?)\s*,\s*devuelve por\s*(tienda|cadete|agencia)/i;

/** Al pasar un cambio a Yanaina: queda anotado como cambio pendiente en la ficha (una vez por pedido y prenda). */
export async function anotarCambio(ctx: Ctx, motivo: string) {
  const m = RE_CAMBIO.exec(String(motivo || ''));
  const cid = ctx.clienta?.id;
  if (!m || !cid) return;
  const num = +m[1], prenda = m[2].trim().slice(0, 80), via = m[3].toLowerCase();
  await conReintento(async () => {
    const { data: row } = await sb.from('clientas').select('*').eq('id', cid).single();
    const d = JSON.parse(JSON.stringify(row!.datos || {}));
    const l: any[] = Array.isArray(d.cambiosPend) ? d.cambiosPend : [];
    if (l.some((x) => x && x.num === num && x.estado !== 'concretado' && String(x.prenda).toLowerCase() === prenda.toLowerCase())) return;
    const { data: pe } = await sb.from('pedidos').select('id').eq('clienta_id', cid).eq('num', num).eq('borrado', false).order('actualizado', { ascending: false }).limit(1);
    l.push({ id: 'cp' + Date.now().toString(36), num, ...(pe?.[0]?.id ? { pid: pe[0].id } : {}), prenda, via, estado: 'esperando', creado: new Date().toISOString() });
    d.cambiosPend = l.slice(-30);
    await guardarClienta(row, d);
    if (ctx.clienta) ctx.clienta.datos = d;
  });
}

// ─── Herramienta: la clienta manda el ticket del envío del cambio ───
export const HERR_CAMBIO_TICKET = {
  name: 'cambio_ticket_envio',
  description: 'La clienta mandó la foto del ticket o comprobante del ENVÍO de la prenda que devuelve por un cambio (DAC, Correo, agencia). No es un pago: no uses marcar_pagado para esto. Marca el cambio como "en camino" y avisa al equipo.',
  input_schema: { type: 'object', properties: {
    numero: { type: 'number', description: 'Número del pedido del cambio, si lo sabés' },
    agencia: { type: 'string', description: 'Por dónde lo mandó (DAC, Correo Uruguayo…), si se ve' },
  } },
};

export async function cambioTicket(ctx: Ctx, a: any = {}) {
  const cid = ctx.clienta?.id;
  if (!cid) return { ok: false, que_hacer: 'No encontré su ficha: pasá a Yanaina (cambio) en silencio con "Mandó el ticket del envío de un cambio".' };
  let hecho: any = null;
  await conReintento(async () => {
    const { data: row } = await sb.from('clientas').select('*').eq('id', cid).single();
    const d = JSON.parse(JSON.stringify(row!.datos || {}));
    const l: any[] = Array.isArray(d.cambiosPend) ? d.cambiosPend : [];
    const abiertos = l.filter((x) => x && (x.estado === 'esperando' || x.estado === 'en_camino'));
    let c = (a.numero ? abiertos.find((x) => x.num === +a.numero) : null) || abiertos[abiertos.length - 1];
    if (!c) { c = { id: 'cp' + Date.now().toString(36), ...(a.numero ? { num: +a.numero } : {}), prenda: '', via: 'agencia', estado: 'esperando', creado: new Date().toISOString() }; l.push(c); }
    c.estado = 'en_camino'; c.enCamino = new Date().toISOString();
    if (ctx.media?.path) c.ticket = ctx.media.path;
    if (a.agencia) c.agencia = String(a.agencia).slice(0, 40);
    d.cambiosPend = l.slice(-30);
    await guardarClienta(row, d);
    if (ctx.clienta) ctx.clienta.datos = d;
    hecho = { ...c };
  });
  const det = (hecho.num ? '#' + hecho.num : 'sin número de pedido') + (hecho.prenda ? ', ' + hecho.prenda : '') + (hecho.agencia ? ', por ' + hecho.agencia : '');
  await alertarEquipo('cambioenvio|' + cid + '|' + hecho.id, `📦 Cambio en camino: ${nombreDe(ctx.clienta)} mandó el ticket del envío (${det}). Cuando llegue, marcalo en la pestaña Cambios.`,
    { tk: ctx.telKey, tipo: 'cambio', inmediata: true }).catch(() => null);
  return { ok: true, en_camino: true, que_hacer: 'Decile corto: "Recibido bella 🫶 Cuando llegue la prenda, el equipo la revisa y te confirma." No le prometas saldo ni la pases a Yanaina.' };
}

// ─── 30/12 (Yoan): cambio por cadetería en Montevideo, como en el interior ───
// La clienta confirma que quiere que la cadetería pase a buscar la prenda. Queda anotado en el cambio (retiroCadete) para que el equipo
// lo cargue en la planilla de Grisal ("Emma Ind. envios": Enviotipo "Retiro" y "Retiro" en Detalles) desde la pestaña Cambios de la app.
// Mabel NO escribe en la planilla: hoy los envíos se cargan a mano y así no se carga dos veces ni marca una salida de pedido.
// Cobro: Config cambioRetiroCobro = { texto } (lo que Mabel le dice de cómo se paga). Sin valor: "el equipo te confirma cómo se paga".
export const HERR_CAMBIO_RETIRO = {
  name: 'cambio_retiro_cadete',
  description: 'Montevideo: la clienta confirmó que quiere que la cadetería pase a buscar la prenda del cambio. Anota el retiro para que el equipo lo cargue en Grisal y devuelve la frase. Llamala solo con su sí y con la dirección (de datos_guardados o la que dio).',
  input_schema: { type: 'object', properties: {
    numero: { type: 'number', description: 'Número del pedido del cambio, si lo sabés' },
    direccion: { type: 'string', description: 'Calle y número donde pasa la cadetería, si la dio en esta charla (si no, se usa la de su ficha)' },
    barrio: { type: 'string', description: 'Barrio, si lo dio' },
    nota_cadete: { type: 'string', description: 'Esquina, apto, cómo llegar, si lo dijo' },
  } },
};

export async function cambioRetiroCadete(ctx: Ctx, a: any = {}) {
  const cid = ctx.clienta?.id;
  if (!cid) return { ok: false, que_hacer: 'No encontré su ficha: pasá a Yanaina (cambio) en silencio con "Quiere que la cadetería pase a buscar un cambio".' };
  const f0 = ctx.clienta?.datos || {};
  const dir = String(a.direccion || f0.direccion || '').trim(), barrio = String(a.barrio || f0.barrio || '').trim();
  if (!dir) return { ok: false, falta: 'direccion', que_hacer: 'Falta la dirección: pedile calle, número y barrio para que pase la cadetería, y después llamá cambio_retiro_cadete otra vez.' };
  let hecho: any = null, ya = false;
  await conReintento(async () => {
    const { data: row } = await sb.from('clientas').select('*').eq('id', cid).single();
    const d = JSON.parse(JSON.stringify(row!.datos || {}));
    const l: any[] = Array.isArray(d.cambiosPend) ? d.cambiosPend : [];
    const abiertos = l.filter((x) => x && x.estado === 'esperando');
    let c = (a.numero ? abiertos.find((x) => x.num === +a.numero) : null) || abiertos.filter((x) => x.via === 'cadete').pop() || abiertos.pop();
    if (!c) { c = { id: 'cp' + Date.now().toString(36), ...(a.numero ? { num: +a.numero } : {}), prenda: '', via: 'cadete', estado: 'esperando', creado: new Date().toISOString() }; l.push(c); }
    if (c.retiroCadete?.confirmado) { ya = true; hecho = { ...c }; return; } // ya estaba anotado: no se duplica
    c.via = 'cadete';
    c.retiroCadete = { confirmado: new Date().toISOString(), direccion: dir.slice(0, 120), ...(barrio ? { barrio: barrio.slice(0, 60) } : {}), ...(a.nota_cadete ? { nota: String(a.nota_cadete).slice(0, 160) } : {}), tel: String(f0.tel || '') };
    d.cambiosPend = l.slice(-30);
    await guardarClienta(row, d);
    if (ctx.clienta) ctx.clienta.datos = d;
    hecho = { ...c };
  });
  const cobro = String((await leerConfigCambio()).texto || '').trim();
  const bolsa = 'Dejala en una bolsa cerrada con tu nombre, tu teléfono y "Para Emma Indumentaria" 🫶';
  const frase = 'Dale bella, queda anotado para que la cadetería pase a buscarla. ' + bolsa + ' ' + (cobro || 'El envío corre por tu cuenta: el equipo te confirma el día y cómo se paga.');
  if (!ya) {
    const det = (hecho.num ? '#' + hecho.num : 'sin número de pedido') + (hecho.prenda ? ', ' + hecho.prenda : '') + ', ' + dir + (barrio ? ' (' + barrio + ')' : '');
    await alertarEquipo('cambioretiro|' + cid + '|' + hecho.id, `🛵 Retiro de cambio por cadete: ${nombreDe(ctx.clienta)} (${det}). Cargalo en Grisal como "Retiro" desde la pestaña Cambios.`, { tk: ctx.telKey, tipo: 'cambio', inmediata: true }).catch(() => null);
  }
  return { ok: true, retiro_anotado: true, ...(ya ? { ya_estaba: true } : {}), mensaje: frase, que_hacer: 'Decile el mensaje tal cual. No prometas día. No la pases a Yanaina (el pase del cambio ya está).' };
}
async function leerConfigCambio(): Promise<any> {
  try { const { data } = await sb.from('config').select('valor').eq('clave', 'cambioRetiroCobro').maybeSingle(); return (data?.valor && typeof data.valor === 'object') ? data.valor : {}; } catch (_) { return {}; }
}

/** Con el pase de un cambio por cadete abierto, si pregunta qué día pasa la cadetería: el día cargado por el equipo, o "el equipo te confirma". */
export const RE_DIA_CADETE = /(qu[eé] d[ií]a|cu[aá]ndo|hoy o ma[nñ]ana|ma[nñ]ana o hoy|a qu[eé] hora)[^?]{0,40}(pasa|pasan|viene|vienen|retira|retiran|buscar|levanta)|(pasa|pasan|viene|vienen)[^?]{0,20}(hoy|ma[nñ]ana)\s*\??/i;
export function respuestaDiaCambio(cli: any): string | null {
  const l: any[] = Array.isArray(cli?.datos?.cambiosPend) ? cli.datos.cambiosPend : [];
  const c = l.filter((x) => x && x.estado === 'esperando' && x.via === 'cadete').pop();
  if (!c) return null;
  const dia = String(c.retiroCadete?.dia || '');
  return /^\d{4}-\d{2}-\d{2}$/.test(dia) ? `Sí bella, la cadetería pasa a buscarla el ${diaTxtC(dia)} 🫶` : 'Bella, el equipo te confirma el día en que pasa la cadetería 🫶';
}
const diaTxtC = (f: string) => { const d = new Date(f + 'T12:00:00Z'); return ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][d.getUTCDay()] + ' ' + d.getUTCDate() + '/' + (d.getUTCMonth() + 1); };

// ─── Repaso: cambios concretados en la app → aviso al equipo y a la clienta ───
export async function revisarCambios(): Promise<any[]> {
  const { data, error } = await sb.from('clientas').select('*').contains('datos', { cambiosPend: [{ estado: 'concretado' }] }).limit(100);
  if (error) return [{ cambios: 'error ' + error.message }];
  const hechos: any[] = [];
  let A: any = null;
  for (const row of data || []) {
    const tk = String(row.tel_key || '');
    const l: any[] = Array.isArray(row.datos?.cambiosPend) ? row.datos.cambiosPend : [];
    const nuevos = l.filter((x) => x && x.estado === 'concretado' && !x.avisado);
    if (!nuevos.length) continue;
    const saldo = +row.datos?.saldoFavor || 0, nom = nombreDe(row);
    for (const c of nuevos) {
      const det = (c.num ? '#' + c.num : '') + (c.prenda ? ' ' + c.prenda : '');
      await alertarEquipo('cambiook|' + row.id + '|' + c.id, `✅ Cambio concretado: ${nom}${det ? ' (' + det.trim() + ')' : ''}. Le quedaron ${pesos(+c.monto || 0)} de saldo a favor (total ${pesos(saldo)}).`,
        { tk, tipo: 'cambio', inmediata: true }).catch(() => null);
    }
    const texto = `Hola, te escribimos de Emma Indumentaria. Ya llegó la prenda de tu cambio 🫶 Te quedan ${pesos(saldo)} de saldo a favor para usar en tu próxima compra.`;
    let via = '';
    if (!tk || tk.length !== 8) via = 'no (sin teléfono)';
    else if (esPrueba(tk)) via = 'simulado';
    else if (Date.now() - await ultimaEntrada(tk) >= VENTANA_MS) {
      via = 'no (fuera de las 24 h)';
      await registrarDerivado(tk, row, `🔄 Cambio concretado: no le pude avisar por WhatsApp (pasaron más de 24 h desde su último mensaje). Mandale a mano: "${texto}"`, 'cambio', true, 'regla').catch(() => null);
    } else {
      try {
        A = A || await leerAjustes();
        const id = await api(A, { to: '598' + tk, type: 'text', text: { body: texto, preview_url: false } });
        await sb.from('mabel_mensajes').insert({ id, tel_key: tk, wa_id: '598' + tk, direccion: 'out', tipo: 'text', texto, procesado: true, media: { cambio: nuevos.map((x) => x.id) } });
        via = 'texto';
      } catch (e) { via = 'falló: ' + String((e as Error).message || e).slice(0, 80); }
    }
    // Se marca avisado aunque no salga, para no repetir: lo que no salió queda en los pases para mandarlo a mano.
    await conReintento(async () => {
      const { data: r2 } = await sb.from('clientas').select('*').eq('id', row.id).single();
      const d = JSON.parse(JSON.stringify(r2!.datos || {}));
      const ts = new Date().toISOString();
      for (const x of (d.cambiosPend || [])) if (x && nuevos.some((n) => n.id === x.id)) { x.avisado = ts; x.aviso = via; }
      await guardarClienta(r2, d);
    }).catch(() => null);
    hechos.push({ clienta: row.id, cambios: nuevos.map((x) => x.id), via, texto });
  }
  return hechos;
}
