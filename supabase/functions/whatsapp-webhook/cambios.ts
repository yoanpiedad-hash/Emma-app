// 19/12: seguimiento de cambios (pedido de Yoan). La ficha de la clienta lleva datos.cambiosPend:
//   [{ id, num, pid?, prenda, via: 'tienda'|'cadete'|'agencia', estado: 'esperando'|'en_camino'|'llego'|'concretado', creado,
//      ticket?, enCamino?, llego?, concretado?, monto?, avisado? }]
// · Mabel lo anota al pasar el cambio a Yanaina ("Cambio: pedido #N, <prenda>, devuelve por <tienda|cadete|agencia>").
// · Ticket del envío (interior): herramienta cambio_ticket_envio → "en camino" + aviso al equipo.
// · La app (pestaña Cambios) marca "llegó" y "concretado" (suma el saldo a favor). El repaso avisa al equipo y a la clienta.
import { sb, guardarClienta, conReintento, leerConfig, tarifaDe, hoyUY, diaSalidaCadete, type Ctx } from './tools.ts';
import { diaTxt } from './grisal.ts';
import { alertarEquipo } from './alertas.ts';
import { leerAjustes, api, ultimaEntrada } from './envios.ts';
import { registrarDerivado, pasarAYanaina, motivoCambioRetiro } from './tools.ts';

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
    // 02/01 (prueba): si ya hay un cambio abierto de ese pedido sin prenda (o un retiro por cadete sin número), se completa ese: no se duplica.
    const mismo = l.find((x) => x && x.estado === 'esperando' && ((x.num === num && !x.prenda) || (!x.num && x.via === via && x.retiroCadete)));
    if (mismo) {
      if (!mismo.prenda) mismo.prenda = prenda; if (!mismo.num) mismo.num = num;
      if (!mismo.pid) { const { data: pe0 } = await sb.from('pedidos').select('id').eq('clienta_id', cid).eq('num', num).eq('borrado', false).order('actualizado', { ascending: false }).limit(1); if (pe0?.[0]?.id) mismo.pid = pe0[0].id; }
      d.cambiosPend = l.slice(-30); await guardarClienta(row, d); if (ctx.clienta) ctx.clienta.datos = d; return;
    }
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

// ─── 30/12 (Yoan): cambio por cadetería en Montevideo, como en el interior y planificado como una cadetería común ───
// La clienta confirma que quiere que la cadetería pase a buscar la prenda y elige cómo paga el envío (tarifa de la cadetería común):
// se lo paga al cadete cuando pasa, o lo transfiere antes (marcar_pagado lo toma como envío del retiro, no como pago de un pedido).
// Día previsto: confirmado antes de las 9, ese día; si no, el siguiente día con cadetería (sin domingos, 25/12, 1/1 ni días sin salida).
// No corre el corte de las 20. Queda anotado en el cambio (retiroCadete) para que el equipo lo cargue en la planilla de Grisal
// ("Emma Ind. envios": Enviotipo "Retiro", "Retiro" en Detalles) desde la pestaña Cambios. Mabel NO escribe en la planilla.
export const HERR_CAMBIO_RETIRO = {
  name: 'cambio_retiro_cadete',
  description: 'Montevideo: la clienta confirmó que quiere que la cadetería pase a buscar la prenda del cambio y eligió cómo paga el envío. Anota el retiro con su día previsto para que el equipo lo cargue en Grisal y devuelve la frase. Llamala solo con su sí, la forma de pago y la dirección (de datos_guardados o la que dio).',
  input_schema: { type: 'object', properties: {
    pago: { type: 'string', enum: ['cadete', 'transferencia'], description: 'cadete = le paga el envío al cadete cuando pasa · transferencia = lo transfiere antes' },
    numero: { type: 'number', description: 'Número del pedido del cambio, si lo sabés' },
    prenda: { type: 'string', description: 'Qué prenda devuelve, si la dijo' },
    direccion: { type: 'string', description: 'Calle y número donde pasa la cadetería, si la dio en esta charla (si no, se usa la de su ficha)' },
    barrio: { type: 'string', description: 'Barrio, si lo dio' },
    nota_cadete: { type: 'string', description: 'Esquina, apto, cómo llegar, si lo dijo' },
  }, required: ['pago'] },
};

export async function cambioRetiroCadete(ctx: Ctx, a: any = {}) {
  const cid = ctx.clienta?.id;
  if (!cid) return { ok: false, que_hacer: 'No encontré su ficha: pasá a Yanaina (cambio) en silencio con "Quiere que la cadetería pase a buscar un cambio".' };
  const cfg = await leerConfig(), tar = tarifaDe(cfg);
  const pago = a.pago === 'transferencia' ? 'transferencia' : a.pago === 'cadete' ? 'cadete' : '';
  if (pago === 'cadete' && (cfg.cambioRetiro || {}).cobraAlLevantar === false) return { ok: false, falta: 'pago', que_hacer: `Por ahora el envío del retiro se transfiere antes: decile "El envío del retiro ($${tar}) lo transferís antes, bella 🫶" y, cuando diga que sí, llamá cambio_retiro_cadete con pago transferencia.` };
  if (!pago) return { ok: false, falta: 'pago', que_hacer: `Preguntale cómo paga el envío del retiro ($${tar}), como en una cadetería común: "¿Le pagás los $${tar} al cadete cuando pasa o los transferís antes?". Con su respuesta llamá cambio_retiro_cadete otra vez.` };
  const f0 = ctx.clienta?.datos || {};
  const dir = String(a.direccion || f0.direccion || '').trim(), barrio = String(a.barrio || f0.barrio || '').trim();
  if (!dir) return { ok: false, falta: 'direccion', que_hacer: 'Falta la dirección: pedile calle, número y barrio para que pase la cadetería, y después llamá cambio_retiro_cadete otra vez.' };
  // Lo que falta confirmar con Grisal va en Config cambioRetiro (se ajusta sin tocar código):
  //   corte ('09:00': confirmado antes, levantan ese día) · avisarGrisal (true: el aviso al equipo pide avisarle a Grisal cada retiro)
  //   cobraAlLevantar (true: el cadete cobra el envío cuando levanta; false: solo transferencia) · traeMismoDia (true/false/null: si la prenda llega a Emma el mismo día)
  const cr = (cfg.cambioRetiro && typeof cfg.cambioRetiro === 'object') ? cfg.cambioRetiro : {};
  const corte = /^\d{2}:\d{2}$/.test(String(cr.corte || '')) ? String(cr.corte) : '09:00';
  const ahora = new Date().toISOString(), hoy = hoyUY();
  const horaUY = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Montevideo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  // mismo cálculo que la cadetería común (diaSalidaCadete: días sin cadetería y sin salida), con el corte de Config
  const dia = horaUY < corte ? diaSalidaCadete(new Date(hoy + 'T08:00:00-03:00').toISOString(), cfg) : diaSalidaCadete(new Date(hoy + 'T12:00:00-03:00').toISOString(), cfg);
  let hecho: any = null, ya = false;
  await conReintento(async () => {
    const { data: row } = await sb.from('clientas').select('*').eq('id', cid).single();
    const d = JSON.parse(JSON.stringify(row!.datos || {}));
    const l: any[] = Array.isArray(d.cambiosPend) ? d.cambiosPend : [];
    const abiertos = l.filter((x) => x && x.estado === 'esperando');
    let c = (a.numero ? abiertos.find((x) => x.num === +a.numero) : null) || abiertos.filter((x) => x.via === 'cadete').pop() || abiertos.pop();
    if (!c) { c = { id: 'cp' + Date.now().toString(36), ...(a.numero ? { num: +a.numero } : {}), prenda: '', via: 'cadete', estado: 'esperando', creado: ahora }; l.push(c); }
    if (c.retiroCadete?.confirmado) { ya = true; hecho = { ...c }; return; } // ya estaba anotado: no se duplica
    c.via = 'cadete'; if (!c.prenda && a.prenda) c.prenda = String(a.prenda).slice(0, 80); if (!c.num && a.numero) c.num = +a.numero;
    c.retiroCadete = { confirmado: ahora, diaPrevisto: dia, pago, monto: tar, direccion: dir.slice(0, 120), ...(barrio ? { barrio: barrio.slice(0, 60) } : {}), ...(a.nota_cadete ? { nota: String(a.nota_cadete).slice(0, 160) } : {}), tel: String(f0.tel || '') };
    d.cambiosPend = l.slice(-30);
    await guardarClienta(row, d);
    if (ctx.clienta) ctx.clienta.datos = d;
    hecho = { ...c };
  });
  const r = hecho.retiroCadete || {};
  const bolsa = 'Dejala en una bolsa cerrada con tu nombre, tu teléfono y "Para Emma Indumentaria" 🫶';
  const cuando = `Queda para que la cadetería pase a buscarla el ${diaTxt(r.diaPrevisto || dia)}.`;
  const cobro = r.pago === 'transferencia' ? (r.pagado ? 'El envío ya está pago.' : `Pasame el comprobante de los $${r.monto || tar} del envío cuando lo transfieras.`) : `Los $${r.monto || tar} del envío se los pagás al cadete cuando pasa (efectivo con el monto justo o transferencia mostrándole el comprobante).`;
  const frase = `Dale bella. ${cuando} ${bolsa} ${cobro}`;
  if (!ya) {
    const det = (hecho.num ? '#' + hecho.num : 'sin número de pedido') + (hecho.prenda ? ', ' + hecho.prenda : '') + ', ' + dir + (barrio ? ' (' + barrio + ')' : '');
    const hoyTxt = (r.diaPrevisto || dia) === hoy ? 'HOY ' : '';
    await alertarEquipo('cambioretiro|' + cid + '|' + hecho.id, `🛵 ${hoyTxt}Retiro de cambio por cadete para el ${diaTxt(r.diaPrevisto || dia)}: ${nombreDe(ctx.clienta)} (${det}), ${r.pago === 'cadete' ? 'cobra $' + (r.monto || tar) + ' el cadete' : 'transfiere el envío'}. Cargalo en Grisal como "Retiro" desde la pestaña Cambios${cr.avisarGrisal ? ' y avisale a Grisal' : ''}.`, { tk: ctx.telKey, tipo: 'cambio', inmediata: true }).catch(() => null);
  }
  // 02/01 (prueba): el pase del cambio lo hace la herramienta, recién con el retiro anotado (pago y dirección), así Mabel no queda
  // callada antes de juntar los datos. anotarCambio completa este mismo cambio en vez de crear otro.
  // Con transferencia el pase se hace al registrar el comprobante (registrarRetiroCambio), así Mabel no queda callada para ese comprobante.
  if (!ya && r.pago === 'cadete') await pasarAYanaina(ctx, motivoCambioRetiro(hecho), true, 'cambio').catch((e) => console.error('pase del retiro:', (e as Error).message));
  return { ok: true, retiro_anotado: true, dia_previsto: r.diaPrevisto || dia, pago: r.pago, ...(ya ? { ya_estaba: true } : {}), mensaje: frase, que_hacer: r.pago === 'cadete' ? 'Decile el mensaje tal cual. No llames pasar_a_yanaina: el pase al equipo ya lo hizo esta herramienta.' : 'Decile el mensaje tal cual. No llames pasar_a_yanaina: el pase al equipo se hace solo cuando llegue el comprobante del envío (registralo con marcar_pagado).' };
}

/** Con el pase de un cambio por cadete abierto, si pregunta qué día pasa la cadetería. Cargado en Grisal: ese día. Previsto y sin cargar:
 *  el día previsto mientras no llegó; si ya es ese día (o pasó) y nadie lo marcó cargado, no se afirma: "el equipo te confirma". */
export const RE_DIA_CADETE = /(qu[eé] d[ií]a|cu[aá]ndo|hoy o ma[nñ]ana|ma[nñ]ana o hoy|a qu[eé] hora)[^?]{0,40}(pasa|pasan|viene|vienen|retira|retiran|buscar|levanta)|(pasa|pasan|viene|vienen)[^?]{0,20}(hoy|ma[nñ]ana)\s*\??/i;
export function preguntaDiaCadete(t: string): boolean {
  const x = String(t || '');
  return RE_DIA_CADETE.test(x) && !/pedido nuevo|mi pedido|puedo pasar|paso (yo )?a (retirar|buscar)|paso yo|\bvivo|\btotal|\blocal\b|la tienda/i.test(x); // 02/01: solo las exclusiones
}
export function respuestaDiaCambio(cli: any): string | null {
  const l: any[] = Array.isArray(cli?.datos?.cambiosPend) ? cli.datos.cambiosPend : [];
  const c = l.filter((x) => x && x.estado === 'esperando' && x.via === 'cadete').pop();
  if (!c) return null;
  const r = c.retiroCadete || {}, hoy = hoyUY();
  const ok = (f: any) => /^\d{4}-\d{2}-\d{2}$/.test(String(f || ''));
  if (r.cargado && ok(r.dia) && String(r.dia) >= hoy) return `Sí bella, la cadetería pasa a buscarla el ${diaTxt(r.dia)} 🫶`; // 02/01: un día ya pasado no se dice
  if (ok(r.diaPrevisto) && String(r.diaPrevisto) > hoy) return `Está previsto que la cadetería pase a buscarla el ${diaTxt(r.diaPrevisto)}, bella 🫶`;
  return 'Bella, el equipo te confirma el día en que pasa la cadetería 🫶';
}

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
