'use strict';
/* ══════════════════════════════════════════════════════════════
   EMMA PEDIDOS · DATOS PARA MABEL (agente de WhatsApp)
   Doc "Agente de WhatsApp Emma: instrucciones". Lo que ya existía se reutiliza:
   - cobra_cadete / envio_pago  = p.cobroEnvio ('pago' transferido · 'cobrar' al cadete · 'monto' parcial) + p.cobroMonto
   - monto_transferido = pago.monto · incluye_envio = pago.envio · diferencia = pago.ajuste (+ pago.recargo de Mercado Pago)
   Lo nuevo:
   - Pago: medio, esperado, recargo, nota (despacho.js) · Clienta: notaMabel, puedeGuardarSinPagar
   - Pedido: guardadoSinPagar { desde, hasta } y pagaAlRetirar · estadoPago(p) y recibeRecordatorio(p)
   - Tabla cobros (cobro agrupado) y tabla conversaciones ("↩️ Devolver a Mabel")
   - Config: novedadesHoy { texto, vence }, diaOtrasAgencias, mpRecargo, guardarSinPagarDias
   Se carga después de pedidos4.js.
   ══════════════════════════════════════════════════════════════ */
(() => {
  const st = document.createElement('style');
  st.textContent = `
#avisos-mabel:empty{display:none}
#avisos-mabel{margin:-4px 0 10px}
.mb-av{border-radius:12px;padding:10px 12px;font-size:13.5px;font-weight:700;display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px;background:#2a1f05;border:1px solid var(--pe);color:#ffd27a}
.mb-av.az{background:#0c2238;border-color:#74b9ff;color:#bfe0ff}
.mb-av .grow{flex:1;min-width:180px}
.mb-k{border:1px solid var(--bd);border-radius:12px;padding:10px 12px;margin-bottom:8px;background:var(--s1)}
.mb-k.rojo{border-color:var(--li)}
.mb-nota{font-size:12.5px;background:var(--s2);border-radius:8px;padding:6px 8px;margin-top:6px;white-space:pre-wrap}
`;
  document.head.appendChild(st);
})();
if (!DB.cobros) DB.cobros = [];
if (!DB.conversaciones) DB.conversaciones = [];
if (typeof CLAVES_NUBE !== 'undefined') { CLAVES_NUBE.emma_cobros = () => DB.cobros; CLAVES_NUBE.emma_conversaciones = () => DB.conversaciones; }
const saveCobros = () => put('emma_cobros', DB.cobros);
const saveConvs = () => put('emma_conversaciones', DB.conversaciones);
const cfgN = (k, def) => { const v = DB.config[k]; return v === undefined || v === null || v === '' ? def : v; };
const DIAS_SEM = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

// ─── Estado de pago (para Mabel, el recordatorio y la app) ────
const pagoAlRetirar = p => !!p.pagaAlRetirar && entregaEf(p) === 'retiro';
/** 'pagado' · 'guardado_sin_pagar' · 'al_retirar' · 'pendiente' */
function estadoPago(p) {
  if (pagado(p)) return 'pagado';
  if (p.estado === 'guardado' && p.guardadoSinPagar) return 'guardado_sin_pagar';
  if (pagoAlRetirar(p)) return 'al_retirar';
  return 'pendiente';
}
/** El recordatorio de pago solo va a pedidos abiertos que esperan pago (saltea guardados sin pagar y retiros con pago al retirar). */
const recibeRecordatorio = p => !p.cambio && ['pendiente', 'listo'].includes(p.estado) && estadoPago(p) === 'pendiente';
/** envio_pago del doc, a partir de lo que ya guarda la app. */
const envioPagoDe = p => p.cobroEnvio === 'pago' ? 'transferido' : p.cobroEnvio === 'monto' ? 'parcial' : 'al_cadete';
/** Novedades de hoy, solo si no vencieron. */
function novedadesVigentes() { const n = cfgN('novedadesHoy', null); return n && n.texto && (!n.vence || n.vence >= hoyISO()) ? n : null; }

// ─── Guardado sin pagar ───────────────────────────────────────
const plazoGsp = () => Math.max(1, +cfgN('guardarSinPagarDias', 30) || 30);
const _setEstado = setEstado;
setEstado = function (p, nuevo, fechaISO) {
  _setEstado(p, nuevo, fechaISO);
  if (nuevo === 'guardado') {
    const c = cliById(p.clienteId);
    if (c && c.puedeGuardarSinPagar && !pagado(p) && !p.guardadoSinPagar) p.guardadoSinPagar = { desde: hoyISO(), hasta: sumarDias(hoyISO(), plazoGsp()) };
  } else if (p.guardadoSinPagar) delete p.guardadoSinPagar;
  // 26/11 (Parte A): pedido guardado que esperaba a otro para salir junto. Si sale de guardado a mano, deja de esperar.
  if (nuevo !== 'guardado' && p.esperaPedido) { delete p.esperaPedido; delete p.alertaEspera; }
  // Cuando se paga el pedido nuevo, los que lo esperaban vuelven a Despacho para salir juntos (mismo destino que el nuevo).
  if (nuevo === 'listo' && pagado(p)) todosPedidos().filter(x => x !== p && x.estado === 'guardado' && x.esperaPedido === p.id).forEach(x => {
    setEstado(x, 'listo');
    if (p.entrega && p.entrega !== 'sin_definir') x.entrega = p.entrega;
    const n = `▶️ Vuelve a Despacho: se pagó el #${p.num}, salen juntos`;
    if (!String(x.notas || '').includes(n)) x.notas = x.notas ? x.notas + '\n' + n : n;
  });
};
const gspDe = () => todosPedidos().filter(p => p.estado === 'guardado' && p.guardadoSinPagar && !pagado(p));
const gspVencidos = () => gspDe().filter(p => p.guardadoSinPagar.hasta <= hoyISO());
function extenderGsp(cid, dias, fecha) {
  const ps = gspDe().filter(p => p.clienteId === cid);
  ps.forEach(p => { p.guardadoSinPagar.hasta = fecha || sumarDias(p.guardadoSinPagar.hasta > hoyISO() ? p.guardadoSinPagar.hasta : hoyISO(), dias); });
  saveLives();
}

// ─── Cobro agrupado ───────────────────────────────────────────
const cobrosAbiertos = cid => DB.cobros.filter(k => k.estado === 'abierto' && (!cid || k.clienteId === cid));
const sinPagarDe = cid => todosPedidos().filter(p => p.clienteId === cid && sinSalir(p) && !pagado(p) && !p.cambio);
function totalCobro(k) { const ps = k.pedidos.map(pedById).filter(Boolean); return { ps, base: ps.reduce((s, p) => s + calc(p).total, 0) }; }
function crearCobro(cid, ids, envio) {
  const k = { id: uid('cb'), clienteId: cid, pedidos: ids, envio: envio ? (+cfg('tarifaEnvio') || 0) : 0, estado: 'abierto', creado: ahoraISO() };
  k.total = totalCobro(k).base + k.envio;
  DB.cobros.push(k); saveCobros();
  return k;
}
/** Marca pagados todos los pedidos del cobro con un solo pago (lo usa la app y lo va a usar Mabel). */
function pagarCobro(k, cuenta, transf, origen) {
  const { ps } = totalCobro(k), pend = ps.filter(p => !pagado(p));
  if (!pend.length) { k.estado = 'pagado'; saveCobros(); return []; }
  const f = { cuenta, cobroId: k.id, origen: origen || 'cobro' };
  if (transf !== undefined && transf !== null && transf !== '') { f.transf = transf; f.transfEdit = true; }
  const gs = registrarPagos(pend, f, k.envio > 0, null);
  k.estado = 'pagado'; k.pagos = gs.map(g => g.id); k.pagado = ahoraISO(); saveCobros();
  return gs;
}
function textoCobro(k) {
  const c = cliById(k.clienteId) || { nombre: '' }, { ps, base } = totalCobro(k);
  return `¡Hola ${c.nombre}! ¿Cómo estás? 😊\nTe paso el total de tus pedidos guardados:\n\n${ps.map(p => `- Pedido #${p.num}: ${fmt(calc(p).total)}`).join('\n')}${k.envio ? `\n- Envío por cadetería: ${fmt(k.envio)}` : ''}\n\n*Total: ${fmt(base + k.envio)}* ✅` + (cfg('msgPago') ? '\n\n' + cfg('msgPago') : '') + '\n\n¡Gracias por elegir ' + negocio('nombre') + '! 💕';
}
function modalCobro(cid) {
  const c = cliById(cid), ps = sinPagarDe(cid); if (!c) return;
  if (!ps.length) return toast('No tiene pedidos sin pagar');
  UI.cobroSel = new Set(ps.map(p => p.id)); UI.cobroEnv = false; UI.cobroCid = cid;
  pintarModalCobro();
}
function pintarModalCobro() {
  const cid = UI.cobroCid, c = cliById(cid), ps = sinPagarDe(cid);
  const sel = ps.filter(p => UI.cobroSel.has(p.id)), base = sel.reduce((s, p) => s + calc(p).total, 0), env = UI.cobroEnv ? (+cfg('tarifaEnvio') || 0) : 0;
  showModal(`<h3>🧾 Cobro agrupado · ${esc(c.nombre)}</h3><p class="small muted mb">Un solo total y un solo envío. Con un comprobante se marcan pagados todos juntos (Mabel también lo valida contra este total).</p>
    ${ps.map(p => `<label class="row" style="padding:6px 0;border-bottom:1px solid var(--bd)"><input type="checkbox" data-chg="cobroTog" data-id="${p.id}"${UI.cobroSel.has(p.id) ? ' checked' : ''}> <span class="grow" style="flex:1">#${p.num} · ${esc((liveById(p.liveId) || {}).nombre || '')}${p.guardadoSinPagar ? ' · 💤 guardado' : ''}</span><b class="mono">${fmt(calc(p).total)}</b></label>`).join('')}
    <label class="row mt"><input type="checkbox" data-chg="cobroEnv"${UI.cobroEnv ? ' checked' : ''}> Sumar el envío por cadetería (${fmt(+cfg('tarifaEnvio') || 0)})</label>
    <div class="tot-l big mt"><span>Total</span><span>${fmt(base + env)}</span></div>
    <div class="row mt"><button class="b ok" data-act="cobroCrear"${sel.length ? '' : ' disabled'}>✓ Armar cobro</button><button class="b gh" data-act="closeModal">Cancelar</button></div>`);
}

// ─── Conversaciones con Mabel ─────────────────────────────────
const convActivas = () => DB.conversaciones.filter(v => v.estado === 'yanaina' && (!v.hasta || v.hasta > ahoraISO()));
function devolverAMabel(id) {
  const v = DB.conversaciones.find(x => x.id === id); if (!v) return;
  v.estado = 'agente'; v.devuelta = ahoraISO(); delete v.hasta; saveConvs();
}

// ─── Pantallas ────────────────────────────────────────────────
// 08/12: Mabel caída (config.mabelApi lo escribe la función de Mabel: caída, tipo, conversaciones en espera, por dónde salió el aviso)
const API_TXT = { credito: 'la API de Claude se quedó sin crédito', cuenta: 'la clave de la API de Claude no funciona', pasajero: 'la API de Claude no responde' };
const hhmm = iso => { try { return new Date(iso).toLocaleTimeString('es-UY', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); } catch (_) { return ''; } };
function apiCaidaHTML(detalle) {
  const e = cfgN('mabelApi', null);
  if (!e || typeof e !== 'object') return '';
  const n = +e.enEspera || 0, esp = n ? ` · ${n} conversaci${n > 1 ? 'ones' : 'ón'} en espera` : '';
  if (e.caida) {
    const dia = String(e.caida).slice(0, 10) !== new Date().toISOString().slice(0, 10) ? fechaUY(String(e.caida).slice(0, 10), 1) + ' ' : '';
    return `<div class="mb-av pri" style="background:#3a0d14;border-color:var(--li);color:#ffb3c0"><span class="grow">🔴 Mabel no puede responder desde ${dia}las ${hhmm(e.caida)}: ${esc(API_TXT[e.tipo] || 'falla de la API de Claude')}${esp}. Las clientas no pasan a Yanaina: Mabel las contesta sola cuando vuelva.${detalle && e.avisoCanal ? ` <span class="small">(aviso: ${esc(e.avisoCanal)})</span>` : ''}${detalle && e.tipo === 'credito' ? ' <span class="small">Cargá crédito en console.anthropic.com.</span>' : ''}</span></div>`;
  }
  if (e.volvio && Date.parse(e.volvio) > Date.now() - 3 * 3600e3 && (n || Date.parse(e.volvio) > Date.now() - 3600e3))
    return `<div class="mb-av az"><span class="grow">✅ Mabel volvió a responder a las ${hhmm(e.volvio)}${e.ultimaCaida ? ` (estuvo caída desde las ${hhmm(e.ultimaCaida.desde)})` : ''}${esp}${n ? ': las va contestando sola' : ''}.</span></div>`;
  return '';
}
function avisosMabelHTML() {
  let h = apiCaidaHTML(false);
  const venc = gspVencidos(), porCli = new Map();
  venc.forEach(p => { if (!porCli.has(p.clienteId)) porCli.set(p.clienteId, []); porCli.get(p.clienteId).push(p); });
  for (const [cid, ps] of porCli) { const c = cliById(cid) || { nombre: '?' }; h += `<div class="mb-av"><span class="grow">⏰ ${ps[0].guardadoSinPagar.hasta < hoyISO() ? 'Venció' : 'Vence hoy'} el guardado sin pagar de <b>${esc(c.nombre)}</b> (${ps.map(p => '#' + p.num).join(' · ')}): contactala vos</span><button class="b sm" data-act="tab" data-t="guardados">Ver</button></div>`; }
  const nd = (DB.derivados || []).filter(d => d && !d.resuelto).length; // 11/11: la bandeja está en la pestaña Mabel
  if (nd) h += `<div class="mb-av az"><span class="grow">🤖 ${nd} pendiente${nd > 1 ? 's' : ''} de Mabel para Yanaina</span><button class="b sm" data-act="mbIrDerivados">Ver</button></div>`;
  return h;
}
function pintarAvisosMabel() {
  let el = document.getElementById('avisos-mabel');
  if (!el) { const a = document.getElementById('avisos'); if (!a) return; el = document.createElement('div'); el.id = 'avisos-mabel'; a.after(el); }
  const h = avisosMabelHTML(); if (el.innerHTML !== h) el.innerHTML = h;
}
const fechaHoraCorta = iso => { const d = new Date(iso); return isNaN(d) ? '' : fechaUY(localISO(d), 1) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
function gspHTML() {
  const ps = gspDe(), cobros = cobrosAbiertos();
  const porCli = new Map(); ps.forEach(p => { if (!porCli.has(p.clienteId)) porCli.set(p.clienteId, []); porCli.get(p.clienteId).push(p); });
  let h = '';
  if (cobros.length) h += `<div class="card mb"><div class="card-t">🧾 Cobros agrupados abiertos (${cobros.length})</div>${cobros.map(k => { const c = cliById(k.clienteId) || { nombre: '?' }, { ps: kp, base } = totalCobro(k);
    return `<div class="mb-k"><div class="row"><b class="grow" style="flex:1">${esc(c.nombre)}</b><b class="mono">${fmt(base + k.envio)}</b></div>
      <div class="small muted">${kp.map(p => '#' + p.num).join(' · ')}${k.envio ? ' · con envío ' + fmt(k.envio) : ''} · armado el ${fechaUY(k.creado, 1)}</div>
      <div class="row mt"><button class="b sm" data-act="cobroWA" data-id="${k.id}">💬 Mandar total</button><button class="b sm ok" data-act="cobroPagar" data-id="${k.id}">💸 Pagó</button><button class="b sm gh" data-act="cobroAnular" data-id="${k.id}">Anular</button></div></div>`; }).join('')}</div>`;
  if (porCli.size) h += `<div class="card mb"><div class="card-t">💤 Guardados sin pagar (clientas autorizadas)</div><p class="small muted mb">No se les manda recordatorio ni avisos: el día límite te avisa a vos.</p>${[...porCli].map(([cid, gp]) => {
    const c = cliById(cid) || { nombre: '?' }, hasta = gp.map(p => p.guardadoSinPagar.hasta).sort()[0], venc = hasta <= hoyISO(), tot = gp.reduce((s, p) => s + calc(p).total, 0);
    return `<div class="mb-k${venc ? ' rojo' : ''}"><div class="row"><b class="grow" style="flex:1">${esc(c.nombre)}</b><b class="mono">${fmt(tot)}</b></div>
      <div class="small">${gp.map(p => '#' + p.num).join(' · ')} · <span class="${venc ? 'c-li' : 'muted'}">hasta el ${fechaUY(hasta)}${venc ? ' (¡hoy o vencido!)' : ''}</span></div>
      <div class="row mt"><button class="b sm" data-act="gspMas" data-cid="${cid}" data-d="7">+7 días</button><button class="b sm" data-act="gspFecha" data-cid="${cid}">📅 Cambiar fecha</button>${cobrosAbiertos(cid).length ? '' : `<button class="b sm" data-act="cobroArmar" data-cid="${cid}">🧾 Armar cobro</button>`}</div></div>`; }).join('')}</div>`;
  return h;
}
const _renderGuardados = renderGuardados;
renderGuardados = function () {
  _renderGuardados();
  // Los guardados sin pagar de clientas autorizadas no siguen el plazo de 30 días con avisos a la clienta
  const ids = new Set(gspDe().map(p => p.id));
  document.querySelectorAll('#lista-guardados [data-act=irPedido]').forEach(b => { if (ids.has(b.dataset.id)) { const r = b.closest('.gd'); if (r) r.remove(); } });
  const l = $('#lista-guardados');
  if (l && !l.querySelector('.gd') && ids.size) l.innerHTML = '';
  l.insertAdjacentHTML('afterbegin', gspHTML());
};
const _renderClientes2 = renderClientes;
renderClientes = function () { _renderClientes2(); }; // 11/11: "Para Yanaina" pasó a la pestaña Mabel → Derivados
const _itemClienta2 = itemClienta;
itemClienta = function (c, h) {
  let html = _itemClienta2(c, h);
  const extra = (c.puedeGuardarSinPagar ? '<span class="chip gu">💤 guarda sin pagar</span> ' : '') + (c.pagaTodoCadete ? '<span class="chip gu">🛵 paga todo al cadete</span> ' : '') + (c.notaMabel ? `<div class="mb-nota">🤖 ${esc(c.notaMabel)}</div>` : '');
  if (extra) html = html.replace('<div class="row mt">', `<div class="mt">${extra}</div><div class="row mt">`);
  const nSin = sinPagarDe(c.id).length;
  html = html.replace('<button class="b sm" data-act="clEdit"', `<button class="b sm" data-act="mbNota" data-cid="${c.id}" title="Nota para Mabel">🤖 Nota</button><button class="b sm${c.puedeGuardarSinPagar ? ' seg on' : ''}" data-act="mbGsp" data-cid="${c.id}" title="Puede guardar pedidos sin pagar">💤 ${c.puedeGuardarSinPagar ? 'Guarda sin pagar ✓' : 'Guardar sin pagar'}</button><button class="b sm${c.pagaTodoCadete ? ' seg on' : ''}" data-act="mbPtc" data-cid="${c.id}" title="Puede pagarle todo al cadete al recibir (pedido + envío + extra de cobro). Mabel lo acepta sola.">🛵 ${c.pagaTodoCadete ? 'Paga al cadete ✓' : 'Paga al cadete'}</button>${nSin >= 1 ? `<button class="b sm" data-act="cobroArmar" data-cid="${c.id}">🧾 Cobro (${nSin})</button>` : ''}<button class="b sm" data-act="clEdit"`);
  return html;
};
// Config: Mabel
function montarCfgMabel() {
  const cf = document.getElementById('mbt-aj') || document.getElementById('p-config'); if (!cf || document.getElementById('cf-mabel')) return; // 11/11: va en la pestaña Mabel → Ajustes
  const d = document.createElement('div'); d.className = 'card'; d.id = 'cf-mabel';
  d.innerHTML = `<div id="mb-api"></div><div class="card-t">🤖 Mabel (agente de WhatsApp)</div>
    <label class="lb">📣 Avisos de hoy (ej. “hoy no hay cadetería”). Los horarios de retiro se cargan más abajo, por fecha.</label>
    <textarea id="mb-nov" rows="3" data-chg="mbNov" placeholder="ej: Hoy retiro de 16 a 20 hs"></textarea>
    <div class="row mt"><label class="small muted">Vale hasta</label><input id="mb-vence" type="date" data-chg="mbNov" style="width:auto"><span class="small" id="mb-nov-est"></span></div>
    <div class="card-t mt">🏪 Horarios de retiro por fecha</div>
    <div class="small muted">Mabel usa estos horarios con la fecha real (hoy, mañana, el viernes 6/11). Un día sin horario cargado: no da horario y le pide escribir el día antes. Las fechas pasadas se borran solas.</div>
    <div class="row mt" style="flex-wrap:wrap;gap:6px"><input id="mb-hr-f" type="date" style="width:auto"><input id="mb-hr-d" type="time" value="11:00" style="width:auto"><span class="small">a</span><input id="mb-hr-h" type="time" value="17:00" style="width:auto"><label class="small"><input id="mb-hr-c" type="checkbox"> Sin retiro ese día</label><button class="b sm" data-act="mbHrAdd">+ Agregar</button></div>
    <div id="mb-hr-lista" class="mt"></div>
    <div class="card-t mt">📅 Próximos vivos</div>
    <div class="small muted">Si una clienta pregunta cuándo es el próximo vivo, Mabel le dice el primero de esta lista. Las fechas pasadas se borran solas. El vivo de ahora se prende con el botón 🔴 de la pestaña Live.</div>
    <div class="row mt" style="flex-wrap:wrap;gap:6px"><input id="mb-pv-f" type="date" style="width:auto"><input id="mb-pv-d" type="time" value="18:00" style="width:auto"><span class="small">a</span><input id="mb-pv-h" type="time" value="22:00" style="width:auto"><button class="b sm" data-act="mbPvAdd">+ Agregar</button></div>
    <div id="mb-pv-lista" class="mt"></div>
    <div class="card-t mt">🔕 Números que Mabel no contesta</div>
    <div class="small muted">Proveedores, mayoristas, contactos personales. Mabel no les contesta ni los repasa (los mensajes igual te llegan al celular). Pegá uno por línea, con una etiqueta si querés: <b>099 123 456 proveedor Once</b></div>
    <textarea id="mb-ig-t" rows="3" class="mt" placeholder="099 123 456 proveedor Once&#10;098 765 432 personal"></textarea>
    <div class="row mt"><button class="b sm" data-act="mbIgAdd">+ Agregar</button></div>
    <div id="mb-ig-lista" class="mt"></div>
    <div class="card-t mt">🔔 Recordatorios de pago R1 / R2</div>
    <div class="small muted">A la hora de <b>aviso</b> aparece arriba el cartel "Falta mandar el R1". Si a la hora <b>automática</b> no se mandó, sale solo a quien falte (sin pagar, aunque la tenga Yanaina). El R2 nunca sale desde las ${CORTES.horaLiberar}:00.</div>
    <div class="grid2 mt">
      <div><label class="lb">R1 (día de pago): aviso · sale solo</label><div class="row" style="gap:6px"><input id="mb-r1a" type="time" data-chg="mbRec" style="width:auto"><input id="mb-r1u" type="time" data-chg="mbRec" style="width:auto"></div></div>
      <div><label class="lb">R2 (día siguiente): aviso · sale solo</label><div class="row" style="gap:6px"><input id="mb-r2a" type="time" data-chg="mbRec" style="width:auto"><input id="mb-r2u" type="time" data-chg="mbRec" style="width:auto"></div></div>
    </div>
    <label class="row mt"><input id="mb-rac" type="checkbox" data-chg="mbRec"> <span>Mandar solos a la hora automática <span class="small muted">(apagado: solo el cartel)</span></span></label>
    <div class="card-t mt">🚚 Envíos no entregados (GrisalExpress)</div>
    <div class="small muted">Con el correo de cada noche, Mabel le escribe a la clienta (reprogramado / no entregado) y le avisa a Grisal por WhatsApp lo que contestó. Si un aviso no sale, queda en Mabel → Derivados para copiarlo, y te llega una alerta al número de avisos.</div>
    <div class="grid2 mt">
      <div><label class="lb">WhatsApp de Grisal (para los avisos)</label><input id="mb-gr-tel" type="tel" inputmode="tel" data-chg="mbGrisal" placeholder="09X XXX XXX"></div>
      <div><label class="lb">Tu número para las alertas</label><input id="mb-gr-av" type="tel" inputmode="tel" data-chg="mbGrisal" placeholder="09X XXX XXX"></div>
    </div>
    <label class="row mt"><input id="mb-gr-act" type="checkbox" data-chg="mbGrisal"> <span>Activo: escribirles a las clientas y a Grisal <span class="small muted">(apagado: solo se lee el correo)</span></span></label>
    <div class="grid2 mt">
      <div><label class="lb">Día de otras agencias (no DAC, Núñez ni Correo)</label><select id="mb-dia" data-chg="mbCfg" data-k="diaOtrasAgencias">${DIAS_SEM.slice(1).map(x => `<option>${x}</option>`).join('')}</select></div>
      <div><label class="lb">Recargo Mercado Pago (%)</label><input id="mb-mp" type="number" inputmode="numeric" data-chg="mbCfg" data-k="mpRecargo"></div>
      <div><label class="lb">Plazo de guardado sin pagar (días)</label><input id="mb-gsp" type="number" inputmode="numeric" data-chg="mbCfg" data-k="guardarSinPagarDias"></div>
    </div>`;
  const v = document.getElementById('cf-version'); if (v && v.parentNode === cf) cf.insertBefore(d, v); else cf.appendChild(d);
  // En Config queda un atajo, para quien la busque donde estaba
  const pc = document.getElementById('p-config');
  if (pc && cf !== pc && !document.getElementById('cf-mabel-ir')) { const a = document.createElement('div'); a.className = 'card'; a.id = 'cf-mabel-ir'; a.innerHTML = '<div class="row"><span class="grow">🤖 Los ajustes de Mabel (avisos, horarios de retiro, números que no contesta) ahora están en la pestaña <b>Mabel</b>.</span><button class="b sm" data-act="mbIrAjustes">Ir a Ajustes</button></div>'; if (v && v.parentNode === pc) pc.insertBefore(a, v); else pc.appendChild(a); }
}
// Horarios de retiro por fecha (5/11): lista [{fecha:'YYYY-MM-DD', desde:'11:00', hasta:'17:00', cerrado:bool}]. Mabel la lee en la nube.
function horariosRetiro() { return (cfgN('horariosRetiro', []) || []).filter(x => x && x.fecha >= hoyISO()).sort((a, b) => a.fecha.localeCompare(b.fecha)); }
function pintarHorariosRetiro() {
  const l = $('#mb-hr-lista'); if (!l) return;
  const f = x => { const d = new Date(x.fecha + 'T12:00:00'); return DIAS_SEM[d.getDay()] + ' ' + d.getDate() + '/' + (d.getMonth() + 1); };
  const hs = horariosRetiro();
  l.innerHTML = hs.length ? hs.map(x => `<div class="row" style="justify-content:space-between;padding:4px 0"><span>${x.fecha === hoyISO() ? '<b>HOY</b> · ' : ''}${esc(f(x))}: ${x.cerrado ? '<b>sin retiro</b>' : esc(x.desde) + ' a ' + esc(x.hasta) + ' hs'}</span><button class="b sm" data-act="mbHrDel" data-f="${x.fecha}">✕</button></div>`).join('') : '<div class="small muted">Sin horarios cargados.</div>';
}
// Próximos vivos (25/11): lista [{fecha:'YYYY-MM-DD', desde:'18:00', hasta:'22:00'}]. Mabel la lee en la nube (config.proximosVivos).
function proximosVivos() { return (cfgN('proximosVivos', []) || []).filter(x => x && x.fecha >= hoyISO()).sort((a, b) => (a.fecha + a.desde).localeCompare(b.fecha + b.desde)); }
function pintarProximosVivos() {
  const l = $('#mb-pv-lista'); if (!l) return;
  const f = x => { const d = new Date(x.fecha + 'T12:00:00'); return DIAS_SEM[d.getDay()] + ' ' + d.getDate() + '/' + (d.getMonth() + 1); };
  const vs = proximosVivos();
  l.innerHTML = vs.length ? vs.map(x => `<div class="row" style="justify-content:space-between;padding:4px 0"><span>${x.fecha === hoyISO() ? '<b>HOY</b> · ' : ''}${esc(f(x))}: ${esc(x.desde)} a ${esc(x.hasta)} hs</span><button class="b sm" data-act="mbPvDel" data-f="${x.fecha}" data-d="${esc(x.desde)}">✕</button></div>`).join('') : '<div class="small muted">No hay vivos cargados: Mabel dice "seguinos en TikTok, ahí avisamos el próximo vivo".</div>';
}
// Números ignorados (7/11): lista [{tel:'099123456', nota}]. Mabel la lee en la nube (config.mabelIgnorar).
function ignorados() { return (cfgN('mabelIgnorar', []) || []).map(x => typeof x === 'object' ? x : { tel: String(x), nota: '' }).filter(x => x && x.tel); }
function pintarIgnorados() {
  const l = $('#mb-ig-lista'); if (!l) return;
  const hs = ignorados();
  l.innerHTML = hs.length ? hs.map(x => `<div class="row" style="justify-content:space-between;padding:4px 0"><span>${esc(x.tel)}${x.nota ? ' · ' + esc(x.nota) : ''}</span><button class="b sm" data-act="mbIgDel" data-t="${esc(x.tel)}">✕</button></div>`).join('') + `<div class="small muted mt">${hs.length} número(s) ignorado(s)</div>` : '<div class="small muted">Ninguno cargado.</div>';
}
function pintarCfgMabel() {
  montarCfgMabel();
  { const el = $('#mb-api'), h = apiCaidaHTML(true); if (el && el.innerHTML !== h) el.innerHTML = h; }
  const n = cfgN('novedadesHoy', null) || {}, a = document.activeElement;
  if (a !== $('#mb-nov')) $('#mb-nov').value = n.texto || '';
  if (a !== $('#mb-vence')) $('#mb-vence').value = n.vence || hoyISO();
  $('#mb-nov-est').innerHTML = n.texto ? (novedadesVigentes() ? '<span class="c-ok">✓ vigente</span>' : '<span class="c-li">vencida: Mabel no la usa</span>') : '';
  pintarHorariosRetiro();
  pintarProximosVivos();
  pintarIgnorados();
  $('#mb-dia').value = cfgN('diaOtrasAgencias', 'viernes');
  if (a !== $('#mb-mp')) $('#mb-mp').value = cfgN('mpRecargo', NEGOCIO_DEF.mpRecargo);
  if (a !== $('#mb-gsp')) $('#mb-gsp').value = cfgN('guardarSinPagarDias', 30);
  if (typeof recCfgApp === 'function' && $('#mb-r1a')) { const rc = recCfgApp(); $('#mb-r1a').value = rc.r1.aviso; $('#mb-r1u').value = rc.r1.auto; $('#mb-r2a').value = rc.r2.aviso; $('#mb-r2u').value = rc.r2.auto; $('#mb-rac').checked = rc.activo; }
  if ($('#mb-gr-tel')) { const g = cfgN('grisalEnvios', {}) || {}; if (a !== $('#mb-gr-tel')) $('#mb-gr-tel').value = g.whatsapp || ''; if (a !== $('#mb-gr-av')) $('#mb-gr-av').value = g.avisosTel || ''; $('#mb-gr-act').checked = !!g.activo; }
}
const _renderConfig = renderConfig;
renderConfig = function () { _renderConfig(); pintarCfgMabel(); };
const _render = render;
render = function () { _render(); pintarAvisosMabel(); };
const _renderBadges = renderBadges;
renderBadges = function () { _renderBadges(); const v = gspVencidos().length, b = $('#bdg-guard'); if (v && b) b.insertAdjacentHTML('beforeend', ` <span class="bdg red">⏰${v}</span>`); };

Object.assign(ACT, {
  mbNota: d => { const c = cliById(d.cid); if (!c) return; const v = prompt(`Nota para Mabel sobre ${c.nombre} (máx. 3 líneas, solo hechos):`, c.notaMabel || ''); if (v === null) return; c.notaMabel = v.trim().slice(0, 300); if (!c.notaMabel) delete c.notaMabel; saveClientes(); render(); },
  mbGsp: d => {
    const c = cliById(d.cid); if (!c) return;
    c.puedeGuardarSinPagar = !c.puedeGuardarSinPagar;
    if (c.puedeGuardarSinPagar) todosPedidos().filter(p => p.clienteId === c.id && p.estado === 'guardado' && !pagado(p) && !p.guardadoSinPagar).forEach(p => { p.guardadoSinPagar = { desde: hoyISO(), hasta: sumarDias(hoyISO(), plazoGsp()) }; });
    else todosPedidos().filter(p => p.clienteId === c.id && p.guardadoSinPagar).forEach(p => { delete p.guardadoSinPagar; });
    saveClientes(); saveLives(); toast(c.puedeGuardarSinPagar ? `💤 ${c.nombre} puede guardar sin pagar` : `${c.nombre} ya no guarda sin pagar`); render();
  },
  // 30/12 (Yoan): clientas elegidas por el equipo que le pagan todo al cadete. Con la marca, Mabel lo acepta sin pasarlo.
  mbPtc: d => { const c = cliById(d.cid); if (!c) return; c.pagaTodoCadete = !c.pagaTodoCadete; if (!c.pagaTodoCadete) delete c.pagaTodoCadete; saveClientes(); toast(c.pagaTodoCadete ? `🛵 ${c.nombre} puede pagarle todo al cadete` : `${c.nombre} ya no le paga todo al cadete`); render(); },
  gspMas: d => { extenderGsp(d.cid, +d.d || 7); toast('✓ Plazo extendido'); render(); },
  gspFecha: d => { const v = prompt('¿Hasta qué fecha? (dd/mm/aaaa)'); if (!v) return; const f = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : (() => { const m = v.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/); if (!m) return ''; const y = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : new Date().getFullYear(); return y + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[1]).padStart(2, '0'); })(); if (!f) return toast('Fecha no válida'); extenderGsp(d.cid, 0, f); toast('✓ Hasta el ' + fechaUY(f)); render(); },
  cobroArmar: d => modalCobro(d.cid),
  cobroCrear: () => { const ids = sinPagarDe(UI.cobroCid).filter(p => UI.cobroSel.has(p.id)).map(p => p.id); if (!ids.length) return; const k = crearCobro(UI.cobroCid, ids, UI.cobroEnv); closeModal(); toast(`🧾 Cobro armado: ${fmt(k.total)}`); render(); },
  cobroWA: d => { const k = DB.cobros.find(x => x.id === d.id), c = k && cliById(k.clienteId); if (!c) return; if (!c.tel && !pedirTel(c)) return; abrirWA(c.tel, textoCobro(k)); },
  cobroPagar: d => {
    const k = DB.cobros.find(x => x.id === d.id); if (!k) return;
    const { base } = totalCobro(k), ctas = (typeof cuentasPago === 'function' ? cuentasPago() : ['BROU']);
    showModal(`<h3>💸 ¿Cómo pagó?</h3><p class="small muted mb">Se marcan pagados todos los pedidos del cobro (${fmt(base + k.envio)}${k.envio ? ', con envío' : ''}).</p><div class="row">${ctas.map(c => `<button class="b" data-act="cobroCuenta" data-id="${k.id}" data-c="${esc(c)}">${esc(c)}</button>`).join('')}</div><div class="row mt"><button class="b gh" data-act="closeModal">Cancelar</button></div>`);
  },
  cobroCuenta: d => { const k = DB.cobros.find(x => x.id === d.id); if (!k) return; const gs = pagarCobro(k, d.c); closeModal(); toast(`✓ Pagado por ${d.c}: ${gs.length} pedido(s)`); render(); },
  cobroAnular: d => { const k = DB.cobros.find(x => x.id === d.id); if (!k || !confirm('¿Anular este cobro agrupado? Los pedidos quedan como estaban.')) return; k.estado = 'anulado'; saveCobros(); render(); },
  convDevolver: d => { devolverAMabel(d.id); toast('↩️ Mabel vuelve a atender esa conversación'); render(); }
});
Object.assign(ACT, {
  mbHrAdd: () => {
    const f = $('#mb-hr-f').value, d = $('#mb-hr-d').value, h = $('#mb-hr-h').value, c = $('#mb-hr-c').checked;
    if (!f) return toast('Elegí la fecha');
    if (f < hoyISO()) return toast('Esa fecha ya pasó');
    if (!c && (!d || !h || h <= d)) return toast('Revisá el horario (desde / hasta)');
    const lista = horariosRetiro().filter(x => x.fecha !== f); lista.push(c ? { fecha: f, cerrado: true } : { fecha: f, desde: d, hasta: h });
    saveConfig({ horariosRetiro: lista }); toast('✓ Horario guardado'); pintarCfgMabel();
  },
  mbIgAdd: () => {
    const t = $('#mb-ig-t').value, lista = ignorados(), claves = new Set(lista.map(x => x.tel.replace(/\D/g, '').slice(-8)));
    let n = 0, mal = 0;
    t.split('\n').forEach(ln => {
      const r = ln.match(/^[\s+]*([\d\s().-]{8,})(.*)$/); if (!r) { if (ln.trim()) mal++; return; }
      const dig = r[1].replace(/\D/g, ''); if (dig.length < 8) { mal++; return; }
      const k = dig.slice(-8); if (claves.has(k)) return;
      claves.add(k); lista.push({ tel: r[1].trim().replace(/\s+/g, ' '), nota: r[2].trim() }); n++;
    });
    if (!n) return toast(mal ? 'No entendí el número: pegá uno por línea (ej. 099 123 456 proveedor)' : 'Ya estaban cargados o no hay nada para agregar');
    saveConfig({ mabelIgnorar: lista }); $('#mb-ig-t').value = ''; toast('✓ ' + n + ' número(s) agregado(s)' + (mal ? ' · ' + mal + ' línea(s) sin entender' : '')); pintarCfgMabel();
  },
  mbIgDel: d => { saveConfig({ mabelIgnorar: ignorados().filter(x => x.tel !== d.t) }); toast('✓ Quitado: Mabel vuelve a contestarle'); pintarCfgMabel(); },
  mbPvAdd: () => {
    const f = $('#mb-pv-f').value, d = $('#mb-pv-d').value, h = $('#mb-pv-h').value;
    if (!f) return toast('Elegí la fecha');
    if (f < hoyISO()) return toast('Esa fecha ya pasó');
    if (!d || !h || h <= d) return toast('Revisá el horario (desde / hasta)');
    const lista = proximosVivos().filter(x => !(x.fecha === f && x.desde === d)); lista.push({ fecha: f, desde: d, hasta: h });
    saveConfig({ proximosVivos: lista }); toast('✓ Vivo agendado'); pintarCfgMabel();
  },
  mbPvDel: d => { saveConfig({ proximosVivos: proximosVivos().filter(x => !(x.fecha === d.f && x.desde === d.d)) }); toast('✓ Quitado'); pintarCfgMabel(); },
  mbHrDel: d => { saveConfig({ horariosRetiro: horariosRetiro().filter(x => x.fecha !== d.f) }); toast('✓ Quitado'); pintarCfgMabel(); }
});
Object.assign(CHG, {
  cobroTog: (d, el) => { el.checked ? UI.cobroSel.add(d.id) : UI.cobroSel.delete(d.id); pintarModalCobro(); },
  cobroEnv: (d, el) => { UI.cobroEnv = el.checked; pintarModalCobro(); },
  mbNov: () => { const t = $('#mb-nov').value.trim(); saveConfig({ novedadesHoy: t ? { texto: t, vence: $('#mb-vence').value || hoyISO() } : null }); toast('✓ Novedades guardadas'); pintarCfgMabel(); },
  mbRec: () => { // 08/12: horarios de los recordatorios (los usa la app y la función whatsapp-recordatorios)
    const v = id => ($(id) || {}).value || '', r = { r1: { aviso: v('#mb-r1a'), auto: v('#mb-r1u') }, r2: { aviso: v('#mb-r2a'), auto: v('#mb-r2u') }, activo: !!($('#mb-rac') || {}).checked };
    if ([r.r1, r.r2].some(x => !x.aviso || !x.auto || x.auto < x.aviso)) { toast('La hora automática tiene que ser igual o después del aviso'); return pintarCfgMabel(); }
    if (r.r2.auto >= String(CORTES.horaLiberar).padStart(2, '0') + ':00') { toast(`El R2 tiene que salir antes de las ${CORTES.horaLiberar}:00`); return pintarCfgMabel(); }
    saveConfig({ recordatorios: r }); toast(r.activo ? '✓ Guardado · salen solos' : '✓ Guardado · solo el cartel'); pintarCfgMabel();
  },
  mbGrisal: () => { // 09/12: envíos no entregados (función grisal-envios y Mabel leen config.grisalEnvios)
    const t = id => (($(id) || {}).value || '').replace(/[^\d+]/g, ''), g = { whatsapp: t('#mb-gr-tel'), avisosTel: t('#mb-gr-av'), activo: !!($('#mb-gr-act') || {}).checked };
    if ([g.whatsapp, g.avisosTel].some(x => x && x.replace(/\D/g, '').length < 8)) { toast('Revisá el número: le faltan cifras'); return pintarCfgMabel(); }
    saveConfig({ grisalEnvios: g }); toast(g.activo ? (g.whatsapp ? '✓ Guardado · activo' : '✓ Activo · falta el número de Grisal (los avisos quedan para copiar)') : '✓ Guardado · apagado'); pintarCfgMabel();
  },
  mbCfg: (d, el) => { const v = d.k === 'diaOtrasAgencias' ? el.value : Math.max(0, num(el.value)); saveConfig({ [d.k]: v }); toast('✓ Guardado'); pintarCfgMabel(); }
});
// ─── Plazos: "Más plazo" y "Para liberar" (28/10) ─────────────
// Más plazo = pasar el pedido a Guardado sin pagar con fecha límite (sirve también para clientas NO autorizadas: excepción puntual).
// Para liberar = pedidos sin pagar con el plazo vencido. La app solo los marca: liberar es siempre con un toque de Yoan o Yanaina.
const HORA_LIBERAR = CORTES.horaLiberar;   // negocio.js
const plazoPagoDias = () => Math.max(1, +cfgN('plazoPagoDias', 2) || 2);   // el pago es el día siguiente al live; se libera a las 16:00 del día después
// Límite del pedido normal (31/10): el día SIGUIENTE a la fecha de pago del live, a las 16:00 (tolerancia que no se le dice a la clienta).
// Lives viejos sin fecha real: como antes, creado + plazoPagoDias.
function limitePagoNormal(p) { const l = liveById(p.liveId); return l && l.fechaPagoISO ? sumarDias(l.fechaPagoISO, 1) : sumarDias(p.fechas.creado || hoyISO(), plazoPagoDias()); }
const limiteDe = p => p.estado === 'guardado' ? (p.guardadoSinPagar && p.guardadoSinPagar.hasta) : limitePagoNormal(p);
const limiteVencido = f => !!f && (f < hoyISO() || (f === hoyISO() && new Date().getHours() >= HORA_LIBERAR));
// 30/12 (Auditoría, Yoan 29/12): si Mabel le guardó el retiro para el día siguiente a la fecha de pago, se libera recién a las 17 de ese día.
const retiroHasta17 = p => p.estado === 'pendiente' && p.entrega === 'retiro' && !!(p.retiroCuando && p.retiroCuando.fecha) && p.retiroCuando.fecha === limitePagoNormal(p) && p.retiroCuando.fecha === hoyISO() && new Date().getHours() < 17;
// Pedido del catálogo web (24/11): tiene su propio plazo con hora (p.web.pagarHasta: 2 h, o hasta las 11 si se hizo desde las 21).
// Mientras esté pendiente vence a esa hora exacta; si se aplaza, pasa a Guardado sin pagar como cualquier otro.
/** "lun 23/11 15:40" */
function horaWebTxt(iso) {
  const d = new Date(iso); if (isNaN(d)) return '';
  return ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][d.getDay()] + ' ' + d.getDate() + '/' + (d.getMonth() + 1) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
const webPendiente = p => !!(p.web && p.web.pagarHasta && p.estado === 'pendiente');
const webVencido = p => webPendiente(p) && Date.now() >= Date.parse(p.web.pagarHasta);
function paraLiberar() {
  return todosPedidos().filter(p => !p.cambio && !pagado(p) && !pagoAlRetirar(p)
    && (p.estado === 'pendiente' || (p.estado === 'guardado' && p.guardadoSinPagar)) && (webPendiente(p) ? webVencido(p) : limiteVencido(limiteDe(p)) && !retiroHasta17(p)));
}
const vencioTxt = p => webPendiente(p) ? '🛒 web, venció el ' + horaWebTxt(p.web.pagarHasta) : 'venció el ' + fechaUY(limiteDe(p), 1) + (p.guardadoSinPagar ? ', con plazo extra' : '');
function liberadosRecientes() {
  const desde = sumarDias(hoyISO(), -7);
  return todosPedidos().filter(p => !p.cambio && p.estado === 'liberado' && (p.fechas.liberado || '') >= desde)
    .sort((a, b) => (b.fechas.liberado || '').localeCompare(a.fechas.liberado || '') || b.num - a.num);
}
function aplicarPlazo(ids, hasta) {
  const ps = ids.map(pedById).filter(Boolean);
  ps.forEach(p => {
    const c = cliById(p.clienteId) || {}, desde = (p.guardadoSinPagar && p.guardadoSinPagar.desde) || hoyISO();
    if (p.estado !== 'guardado') setEstado(p, 'guardado');
    p.guardadoSinPagar = { desde, hasta, ...(c.puedeGuardarSinPagar ? {} : { excepcion: true }) };
  });
  guardar();
  return ps;
}
function plazoBtnHTML(p) {
  if (p.cambio || pagado(p) || !['pendiente', 'guardado'].includes(p.estado)) return '';
  if (p.estado === 'guardado' && !p.guardadoSinPagar) return '';
  return `<button class="b" data-act="masPlazo" data-ids="${p.id}" title="Pasa el pedido a Guardado sin pagar con fecha límite">📅 ${p.guardadoSinPagar ? 'Cambiar plazo' : 'Más plazo'}</button>`;
}
function plazoModal(ids) {
  const ps = ids.map(pedById).filter(Boolean); if (!ps.length) return;
  UI.plazoIds = ids;
  const c = cliById(ps[0].clienteId) || { nombre: '?' }, act = ps.map(p => p.guardadoSinPagar && p.guardadoSinPagar.hasta).filter(Boolean).sort()[0];
  showModal(`<h3>📅 Más plazo · ${esc(c.nombre)}</h3>
    <p class="small muted mb">${ps.map(p => '#' + p.num).join(' · ')} pasa a <b>Guardado sin pagar</b> hasta la fecha que elijas. No recibe recordatorios y, al vencer, aparece en "Para liberar".${c.puedeGuardarSinPagar ? '' : ' Es una excepción: la clienta no queda autorizada para siempre.'}${act ? '<br>Ahora vence el ' + fechaUY(act) + '.' : ''}</p>
    <div class="row"><button class="b" data-act="plazoDias" data-d="3">+3 días</button><button class="b" data-act="plazoDias" data-d="7">+7 días</button></div>
    <div class="row mt"><input type="date" id="plazo-f" min="${hoyISO()}" style="flex:1"><button class="b ok" data-act="plazoFecha">✓ Guardar fecha</button></div>
    <div class="row mt"><span class="grow"></span><button class="b gh" data-act="closeModal">Cancelar</button></div>`);
}
function plazoListo(hasta) {
  const ps = aplicarPlazo(UI.plazoIds || [], hasta); closeModal();
  toast('✓ ' + ps.map(p => '#' + p.num).join(' · ') + ' guardado hasta el ' + fechaUY(hasta)); render();
}
function liberarHTML() {
  const ps = paraLiberar(), lib = liberadosRecientes();
  if (!ps.length && !lib.length) return '';
  const porCli = new Map(); ps.forEach(p => { if (!porCli.has(p.clienteId)) porCli.set(p.clienteId, []); porCli.get(p.clienteId).push(p); });
  let h = `<div class="card mb"><div class="card-t" style="margin:0">⏳ Para liberar <span class="bdg">${ps.length}</span></div>`;
  if (!ps.length) h += '<div class="small muted mt">No hay pedidos vencidos 🎉</div>';
  else {
    h += `<p class="small muted mt">Sin pagar y con el plazo vencido (vivo: después de las ${HORA_LIBERAR}:00 · 🛒 web: a las 2 h, o a las 11 si lo hicieron desde las 21). La app no libera sola: confirmás vos.</p>`;
    h += [...porCli].map(([cid, gp]) => { const c = cliById(cid) || { nombre: '?' }, ids = gp.map(p => p.id).join(','), tot = gp.reduce((s2, p) => s2 + calc(p).total, 0);
      return `<div class="mb-k rojo"><div class="row"><b class="grow" style="flex:1">${nomAlias(c)}</b><b class="mono">${fmt(tot)}</b></div>
        <div class="small muted">${gp.map(p => '#' + p.num + ' (' + vencioTxt(p) + ')').join(' · ')}</div>
        <div class="row mt">${c.tel ? `<button class="b sm" data-act="waCli" data-cid="${cid}">💬 Chat</button>` : ''}<button class="b sm ok" data-act="despDarSalida" data-cid="${cid}" data-ids="${ids}" data-t="${entregaEf(gp[0])}" title="Si ya salió o se entregó y quedó sin marcar: abre la clienta para darle salida">🚚 Dar salida</button><button class="b sm" data-act="masPlazo" data-ids="${ids}">📅 Aplazar</button><button class="b sm dan" data-act="liberarPeds" data-ids="${ids}">❌ Liberar</button></div></div>`; }).join('');
  }
  if (lib.length) h += `<div class="row mt" data-act="libRecTog" style="cursor:pointer"><span class="small muted">Liberados en los últimos 7 días (${lib.length})</span><span class="grow"></span><span class="muted">${UI.libRec ? '▲' : '▼'}</span></div>`
    + (UI.libRec ? lib.map(p => { const c = cliById(p.clienteId) || { nombre: '?' }; return `<div class="small" style="padding:3px 0">${fechaUY(p.fechas.liberado, 1)} · #${p.num} · ${nomAlias(c)} · ${fmt(calc(p).total)}</div>`; }).join('') : '');
  return h + '</div>';
}
Object.assign(ACT, {
  masPlazo: d => plazoModal(String(d.ids || '').split(',').filter(Boolean)),
  plazoDias: d => { const ps = (UI.plazoIds || []).map(pedById).filter(Boolean), act = ps.map(p => p.guardadoSinPagar && p.guardadoSinPagar.hasta).filter(Boolean).sort().pop(); plazoListo(sumarDias(act && act > hoyISO() ? act : hoyISO(), +d.d)); },
  plazoFecha: () => { const f = ($('#plazo-f') || {}).value; if (!f) return toast('Elegí una fecha'); if (f < hoyISO()) return toast('La fecha ya pasó'); plazoListo(f); },
  verLiberar: () => { UI.desp.vista = 'liberar'; ACT.tab({ t: 'despacho' }); },
  libRecTog: () => { UI.libRec = !UI.libRec; render(); },
  liberarPeds: d => {
    const ps = String(d.ids || '').split(',').map(pedById).filter(p => p && !pagado(p)); if (!ps.length) return;
    const c = cliById(ps[0].clienteId) || { nombre: '?' };
    if (!confirm(`¿Liberar ${ps.map(p => '#' + p.num).join(' · ')} de ${c.nombre}?\n\nLa ropa vuelve al stock y queda como deuda en la ficha.`)) return;
    ps.forEach(p => setEstado(p, 'liberado')); guardar(); toast('❌ Liberado' + (ps.length > 1 ? 's ' : ' ') + ps.map(p => '#' + p.num).join(' · ')); render();
  }
});
// Aviso al equipo cuando hay pedidos para liberar
const _avisosMabelHTML = avisosMabelHTML;
avisosMabelHTML = function () {
  let h = _avisosMabelHTML(); const n = paraLiberar().length;
  if (n) h += `<div class="mb-av"><span class="grow">⏳ ${n} pedido${n > 1 ? 's' : ''} sin pagar con el plazo vencido: para liberar o aplazar</span><button class="b sm" data-act="verLiberar">Ver</button></div>`;
  try { if (typeof avisosRecHTML === 'function') h = avisosRecHTML() + h; } catch (e) { console.warn(e); } // 08/12: recordatorios R1/R2 (live.js)
  return h;
};
pintarAvisosMabel();

// ─── Avisos de arriba plegados (4/11) ──────────────────────────
// Se ve uno solo (el de Mabel si hay) con un botón "+N ▾" para desplegar el resto; así no tapan la pantalla en el live.
// La elección queda guardada en este equipo.
(function () {
  const st = document.createElement('style');
  st.textContent = '.mb-plg{display:flex;gap:6px;align-items:stretch}.mb-plg>.mb-av{flex:1;margin-bottom:6px}.mb-plg>button{margin-bottom:6px;white-space:nowrap}';
  document.head.appendChild(st);
})();
function avisosAbiertos() { try { return localStorage.getItem('emma_avisos_abiertos') === '1'; } catch (e) { return false; } }
pintarAvisosMabel = function () {
  let el = document.getElementById('avisos-mabel');
  if (!el) { const a = document.getElementById('avisos'); if (!a) return; el = document.createElement('div'); el.id = 'avisos-mabel'; a.after(el); }
  const tmp = document.createElement('div'); tmp.innerHTML = avisosMabelHTML();
  const items = [...tmp.children];
  let h;
  if (items.length <= 1) h = tmp.innerHTML;
  else {
    const iRec = items.findIndex(x => x.classList.contains('pri')), iPri = iRec >= 0 ? iRec : Math.max(0, items.findIndex(x => x.classList.contains('az'))); // 08/12: el cartel de recordatorios va primero
    const pri = items[iPri], resto = items.filter((_, i) => i !== iPri), ab = avisosAbiertos();
    h = `<div class="mb-plg">${pri.outerHTML}<button class="b sm" type="button" data-act="togAvisos" title="${ab ? 'Plegar' : 'Ver los otros avisos'}">${ab ? '▴' : `+${resto.length} ▾`}</button></div>` + (ab ? resto.map(x => x.outerHTML).join('') : '');
  }
  if (el.innerHTML !== h) el.innerHTML = h;
};
ACT.togAvisos = () => { try { localStorage.setItem('emma_avisos_abiertos', avisosAbiertos() ? '0' : '1'); } catch (e) {} pintarAvisosMabel(); };
pintarAvisosMabel();
