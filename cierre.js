'use strict';
/* ══════════════════════════════════════════════════════════════
   EMMA · CIERRE DEL VIVO CON ESCÁNER (Parte 2 · 08/12)
   Subpestaña "🔍 Cierre" de Despacho. Reemplaza a "⏳ Para liberar" (liberar, aplazar y dar salida se hacen desde acá).
   - Lista: todo pedido SIN DESTINO, del vivo que se cierra y de los anteriores:
       · sin pagar con el plazo vencido (incluye guardados sin pagar vencidos y pedidos web vencidos)
       · con pago y sin salida (pendiente con pago, o listo) de vivos con el plazo ya vencido
       · retiros que pagan al llegar de vivos vencidos
     Quedan afuera: los que tienen plazo vigente o plazo libre, los guardados pagados, los cambios.
   - Escanear la bolsa (lector USB, 📷 o el buscador de arriba) abre la ficha con 4 destinos:
       Pago → Enviar (va a armar paquete) · Pago → Guardar · Sin pagar → Liberar · Sin pagar → Más plazo (+1, +3, fecha o plazo libre).
     Liberar con comprobante sin marcar o pendiente de pago abierto pide confirmación.
   - Lo que queda: "Escaneados sin destino" y "Sin escanear" (bolsa perdida o mal guardada).
   - Se guarda en la base POR PEDIDO, para que dos celulares hagan el mismo cierre sin pisarse:
       p.cierreEsc = { id, ts, por }  (escaneado en el cierre id)   ·   p.cierreRes = { id, accion, ts, por }  (destino elegido)
     y en el live que se cierra: l.cierre = { abierto, cerrado, resumen }. El id del cierre es el id de ese live.
   - Cartel arriba desde las 16:00 del día del R2 (día siguiente a la fecha de pago): lleva a Despacho → Cierre.
   Se carga después de ventas.js.
   ══════════════════════════════════════════════════════════════ */
(() => {
  const st = document.createElement('style');
  st.textContent = `
.ci-row{display:flex;gap:8px;align-items:center;padding:9px 4px;border-bottom:1px solid var(--bd);cursor:pointer}
.ci-row:last-child{border-bottom:none}
.ci-row:hover{background:var(--s2)}
.ci-row .nm{font-weight:700}
.ci-scan{display:flex;gap:6px;align-items:center}
.ci-scan input{font-size:18px;padding:12px;flex:1;min-width:0}
.ci-dest{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.ci-dest .b{padding:14px 6px;font-size:15px;white-space:normal;text-align:center}
.ci-fil{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
.ci-fil .b{padding:8px 4px;font-size:12.5px;white-space:normal;text-align:center}
.ci-fil .b.on{border-color:var(--ac);background:var(--ac2);color:var(--ac)}
.ci-h{font-weight:800;font-size:13px;letter-spacing:.4px;color:var(--ac);padding:10px 2px 2px;text-transform:uppercase}
`;
  document.head.appendChild(st);
})();
UI.cierre = { filtro: 'todos', vivo: 'todos', pago: new Set(), pagoTs: 0, verRes: false };

// ─── Reglas ───────────────────────────────────────────────────
const HORA_CIERRE = CORTES.horaLiberar;   // 16:00 del día siguiente a la fecha de pago
const esPlazoLibre = p => !!(p.plazoLibre || (p.guardadoSinPagar && p.guardadoSinPagar.libre));
/** ¿Al vivo de este pedido ya se le venció el plazo de pago? (vivo: día siguiente a la fecha de pago, 16:00 · web: su hora) */
function vivoVencido(p) {
  if (webPendiente(p)) return webVencido(p);
  return limiteVencido(limitePagoNormal(p));
}
/** Categoría del pedido en el cierre, o null si no entra. 'sinpagar' · 'pago' · 'retiro' */
function cierreCat(p) {
  if (!p || p.borrado || p.cambio || !sinSalir(p) || !(p.prendas && p.prendas.length)) return null;
  if (esPlazoLibre(p)) return null;
  const pg = pagado(p);
  if (p.estado === 'guardado') {
    if (pg || !p.guardadoSinPagar) return null;                       // guardado pagado (o guardado normal): tiene destino
    return limiteVencido(p.guardadoSinPagar.hasta) ? 'sinpagar' : null;
  }
  if (!vivoVencido(p)) return null;
  if (pg) return 'pago';                                               // pendiente con pago o listo, sin salida
  if (pagoAlRetirar(p)) return 'retiro';
  return 'sinpagar';
}
/** El vivo que se cierra: el último live (no ventas) cuya fecha de pago ya venció (16:00 del día siguiente). */
function cierreLive() {
  const ls = DB.lives.filter(l => !l.borrado && l.tipo !== 'ventas' && l.fechaPagoISO && limiteVencido(sumarDias(l.fechaPagoISO, 1)))
    .sort((a, b) => String(a.fechaPagoISO).localeCompare(String(b.fechaPagoISO)) || String(a.fecha).localeCompare(String(b.fecha)));
  return ls[ls.length - 1] || null;
}
const cierreId = () => (cierreLive() || {}).id || 'manual';
/** Todos los pedidos del cierre (sin los que ya tienen destino elegido en ESTE cierre). */
function cierreTodos() {
  const id = cierreId();
  // "Enviar" y "Dar salida" no cambian el estado (sigue listo hasta que sale el paquete): esos se sacan por la marca.
  // Los demás salen solos (liberado, guardado pago, plazo vigente) y vuelven si el plazo nuevo vence.
  return todosPedidos().map(p => ({ p, cat: cierreCat(p) })).filter(x => x.cat && !(x.p.cierreRes && x.p.cierreRes.id === id && ['enviar', 'salida'].includes(x.p.cierreRes.accion)));
}
function cierreLista() {
  const F = UI.cierre.filtro, V = UI.cierre.vivo;
  return cierreTodos().filter(x => (F === 'todos' || x.cat === F) && (V === 'todos' || x.p.liveId === V))
    .sort((a, b) => String((liveById(a.p.liveId) || {}).fecha || '').localeCompare(String((liveById(b.p.liveId) || {}).fecha || '')) || a.p.num - b.p.num);
}
const cierreN = () => cierreTodos().length;
const escaneado = p => !!(p.cierreEsc && p.cierreEsc.id === cierreId());
const quien = () => (typeof NUBE !== 'undefined' && NUBE.user && (NUBE.user.email || NUBE.user.id)) || '';
/** ¿Mandó comprobante sin marcar o tiene un pendiente de pago abierto? (bandeja local + lo que dijo el servidor) */
function comprobanteDe(p) {
  const c = cliById(p.clienteId) || {}, k = c.tel ? telKey(c.tel) : (c.telKey || '');
  if (k && (DB.derivados || []).some(d => d && !d.resuelto && String(d.telKey || '') === k && (d.categoria === 'pago' || (Array.isArray(d.motivos) && d.motivos.some(m => m && m.categoria === 'pago'))))) return true;
  return !!(k && UI.cierre.pago.has(k));
}
/** Le pregunta al servidor (whatsapp-enviar 'revisar', no manda nada) quién mandó foto o PDF después del total. Cada 3 minutos como mucho. */
async function revisarComprobantes(forzar) {
  if (typeof NUBE === 'undefined' || !NUBE.sb) return;
  if (!forzar && Date.now() - UI.cierre.pagoTs < 180e3) return;
  UI.cierre.pagoTs = Date.now();
  const tels = new Map();
  cierreTodos().filter(x => !pagado(x.p)).forEach(x => { const c = cliById(x.p.clienteId) || {}; const k = c.tel ? telKey(c.tel) : ''; if (k) tels.set(k, c.tel); });
  if (!tels.size) return;
  try {
    const { data } = await NUBE.sb.functions.invoke('whatsapp-enviar', { body: { accion: 'revisar', items: [...tels].map(([k, tel]) => ({ ref: k, tel })) } });
    const s = new Set(); ((data && data.res) || []).forEach(x => { if (!x.ok && x.skip === 'pago') s.add(String(x.ref)); });
    UI.cierre.pago = s;
    if (UI.desp && UI.desp.vista === 'cierre') render();
  } catch (e) { console.warn('revisar comprobantes', e); }
}

// ─── Sonidos (distinto si la bolsa no es del cierre) ──────────
let _ac = null;
function cierreSonido(ok) {
  try {
    _ac = _ac || new (window.AudioContext || window.webkitAudioContext)();
    const tono = (f, t0, d) => { const o = _ac.createOscillator(), g = _ac.createGain(); o.frequency.value = f; o.type = ok ? 'sine' : 'square'; g.gain.value = 0.15; o.connect(g); g.connect(_ac.destination); o.start(_ac.currentTime + t0); o.stop(_ac.currentTime + t0 + d); };
    if (ok) tono(1320, 0, 0.12); else { tono(220, 0, 0.18); tono(180, 0.24, 0.3); }
    if (navigator.vibrate) navigator.vibrate(ok ? 60 : [120, 80, 220]);
  } catch (e) { /* sin audio */ }
}

// ─── Pantalla ─────────────────────────────────────────────────
const catTxt = { sinpagar: '<span class="chip pe">⏳ Sin pagar</span>', pago: '<span class="chip ok">✓ Pago sin salida</span>', retiro: '<span class="chip pe">💵 Paga al retirar</span>' };
function filaCierre(x) {
  const p = x.p, c = cliById(p.clienteId) || { nombre: '?' }, l = liveById(p.liveId) || { nombre: '?' }, t = calc(p);
  const ent = entregaEf(p), av = String(p.avisoDespacho || '').trim(), comp = !pagado(p) && comprobanteDe(p);
  return `<div class="ci-row" data-act="ciFicha" data-id="${p.id}">
    <span class="num">#${p.num}</span>
    <div style="flex:1;min-width:0"><div class="nm">${esc(c.nombre)}${comp ? ' <span class="chip li" title="Mandó comprobante o tiene un pago en revisión">💬 comprobante</span>' : ''}</div>
      <div class="small muted">${esc(l.nombre)} · ${t.art} art. · ${catTxt[x.cat]} ${ent !== 'sin_definir' ? ENTREGA_TXT[ent] : '<span class="chip li">sin entrega</span>'}${p.guardadoSinPagar ? ' · 💤 venció el ' + fechaUY(p.guardadoSinPagar.hasta, 1) : ''}</div>
      ${av ? `<div class="small" style="color:#a07a00">📌 ${esc(av)}</div>` : ''}${!p.pago && parcialP(p) > 0 ? `<div class="small" style="color:#a07a00">💸 Pagó ${fmt(parcialP(p))} de ${fmt(t.total)} · falta ${fmt(t.total - parcialP(p))}</div>` : ''}</div>
    <b class="mono">${fmt(t.total)}</b></div>`;
}
function cierreHTML() {
  const l = cierreLive(), todos = cierreTodos(), lista = cierreLista(), C = UI.cierre;
  const esc_ = lista.filter(x => escaneado(x.p)), sin = lista.filter(x => !escaneado(x.p));
  const n = k => todos.filter(x => k === 'todos' || x.cat === k).length;
  const fil = [['sinpagar', 'Sin pagar'], ['pago', 'Pagos sin salida'], ['retiro', 'Retiros'], ['todos', 'Todos']]
    .map(([k, t]) => `<button class="b${C.filtro === k ? ' on' : ''}" data-act="ciFiltro" data-f="${k}"><b>${n(k)}</b><br>${t}</button>`).join('');
  const vivos = [...new Set(todos.map(x => x.p.liveId))].map(liveById).filter(Boolean).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  if (C.vivo !== 'todos' && !vivos.some(v => v.id === C.vivo)) C.vivo = 'todos';
  const sel = `<select data-chg="ciVivo" style="width:auto;flex:1">${['<option value="todos">Todos los vivos vencidos</option>', ...vivos.map(v => `<option value="${v.id}"${C.vivo === v.id ? ' selected' : ''}>${esc(v.nombre)} (${todos.filter(x => x.p.liveId === v.id).length})</option>`)].join('')}</select>`;
  const res = todosPedidos().filter(p => p.cierreRes && p.cierreRes.id === cierreId());
  const cerrado = l && l.cierre && l.cierre.cerrado;
  let h = `<div class="card"><div class="card-t" style="margin-bottom:4px">🔍 Cierre${l ? ' del vivo del ' + fechaUY(l.fecha, 1) : ''} <span class="bdg">${todos.length}</span></div>
    <div class="small muted mb">Escaneá cada bolsa y elegí qué hacer. Entran los pedidos sin destino de este vivo y de los anteriores.${cerrado ? ` <b>Cierre terminado el ${fechaUY(localISO(new Date(l.cierre.cerrado)), 1)} ${horaCorta(l.cierre.cerrado)}.</b>` : ''}</div>
    <div class="ci-scan"><input id="ci-q" placeholder="🏷️ Escaneá o escribí el código" inputmode="numeric" autocomplete="off" enterkeyhint="go" data-inp="ciQ"><button class="b lg" data-act="ciCam" title="Escanear con la cámara" style="padding:12px 14px">📷</button></div>
    <div class="ci-fil mt">${fil}</div>
    <div class="row mt">${sel}</div></div>`;
  if (!lista.length) h += `<div class="empty">${todos.length ? 'Nada con este filtro' : 'No quedan pedidos sin destino 🎉'}</div>`;
  if (esc_.length) h += `<div class="card"><div class="ci-h">Escaneados sin destino (${esc_.length})</div>${esc_.map(filaCierre).join('')}</div>`;
  if (sin.length) h += `<div class="card"><div class="ci-h" style="color:var(--pe)">Sin escanear (${sin.length})</div><div class="small muted">Si la bolsa no aparece, puede estar perdida o mal guardada. Tocá la fila para resolverla sin escanear.</div>${sin.map(filaCierre).join('')}</div>`;
  if (res.length) h += `<div class="card"><div class="row" data-act="ciVerRes" style="cursor:pointer"><span class="small muted">Resueltos en este cierre (${res.length})</span><span class="grow"></span><span class="muted">${C.verRes ? '▲' : '▼'}</span></div>${C.verRes ? res.sort((a, b) => (b.cierreRes.ts || '').localeCompare(a.cierreRes.ts || '')).map(p => `<div class="small" style="padding:3px 0">#${p.num} · ${esc((cliById(p.clienteId) || {}).nombre || '?')} · ${ACC_TXT[p.cierreRes.accion] || esc(p.cierreRes.accion)}</div>`).join('') : ''}</div>`;
  h += `<div class="row mt mb"><button class="b ok lg blk" data-act="ciTerminar">✅ Terminar cierre</button></div>`;
  const lib = typeof liberadosRecientes === 'function' ? liberadosRecientes() : [];
  if (lib.length) h += `<div class="card"><div class="row" data-act="libRecTog" style="cursor:pointer"><span class="small muted">Liberados en los últimos 7 días (${lib.length})</span><span class="grow"></span><span class="muted">${UI.libRec ? '▲' : '▼'}</span></div>${UI.libRec ? lib.map(p => { const c = cliById(p.clienteId) || { nombre: '?' }; return `<div class="small" style="padding:3px 0">${fechaUY(p.fechas.liberado, 1)} · #${p.num} · ${nomAlias(c)} · ${fmt(calc(p).total)}</div>`; }).join('') : ''}</div>`;
  setTimeout(() => revisarComprobantes(false), 0);
  return h;
}
const ACC_TXT = { enviar: '📦 Enviar', guardar: '⏸️ Guardado', liberar: '❌ Liberado', plazo: '📅 Más plazo', libre: '♾️ Plazo libre', salida: '🚚 Dar salida' };

// ─── Escanear ─────────────────────────────────────────────────
/** Lo que pasa al escanear una bolsa en el cierre. */
function cierreEscanear(p) {
  if (!p) { cierreSonido(false); return toast('❌ No hay ningún pedido con ese código', 4000); }
  const c = cliById(p.clienteId) || { nombre: '?' }, cat = cierreCat(p), id = cierreId();
  if (!cat || (p.cierreRes && p.cierreRes.id === id && ['enviar', 'salida'].includes(p.cierreRes.accion))) {
    cierreSonido(false);
    let por = '';
    if (p.cierreRes && p.cierreRes.id === id) por = `ya se resolvió en este cierre (${(ACC_TXT[p.cierreRes.accion] || p.cierreRes.accion).replace(/^\S+\s/, '')})`;
    else if (p.estado === 'enviado') { const k = p.paqueteId && paqById(p.paqueteId); por = `ya salió${k ? ' por ' + { retiro: 'retiro', agencia: 'agencia', cadeteria: 'cadetería' }[k.tipo] : ''} el ${fechaUY(p.fechas.enviado, 1)}`; }
    else if (!esActivo(p.estado)) por = `está ${ESTADO_TXT[p.estado].toLowerCase()}${p.fechas && p.fechas[p.estado] ? ' desde el ' + fechaUY(p.fechas[p.estado], 1) : ''}`;
    else if (p.cambio) por = 'es un cambio';
    else if (esPlazoLibre(p)) por = 'tiene plazo libre';
    else if (p.estado === 'guardado' && pagado(p)) por = 'está guardado y pago';
    else if (p.estado === 'guardado' && p.guardadoSinPagar) por = `tiene plazo hasta el ${fechaUY(p.guardadoSinPagar.hasta, 1)}`;
    else por = webPendiente(p) ? `todavía está en plazo (web, hasta ${horaWebTxt(p.web.pagarHasta)})` : `todavía está en plazo (vence el ${fechaUY(limitePagoNormal(p), 1)} a las ${HORA_CIERRE}:00)`;
    return showModal(`<h3>⚠️ #${p.num} ${esc(c.nombre)} no es de este cierre</h3><p>El #${p.num} ${esc(por)}.</p><div class="row mt"><button class="b sm" data-act="despAbrir" data-cid="${c.id || ''}">Ver clienta</button><span class="grow"></span><button class="b pri" data-act="closeModal">OK</button></div>`);
  }
  cierreSonido(true);
  if (!escaneado(p)) { p.cierreEsc = { id, ts: ahoraISO(), por: quien() }; saveLives(); }
  cierreFicha(p.id, true);
}
const pedPorCodigo = v => { const d = String(v).replace(/\D/g, ''); return d.length >= 3 && d.length <= 6 ? todosPedidos().find(x => x.codigo === d.padStart(5, '0')) : null; };
function cierreCodigo(v) {
  v = String(v || '').trim(); if (!v) return;
  if (typeof esGrisal === 'function' && esGrisal(v)) {
    const Q = v.toUpperCase(), o = Q.replace(/^(EMA)?EMMA/, ''), k = (DB.paquetes || []).find(x => x.grisalOrden && [Q, o].includes(x.grisalOrden.toUpperCase()));
    return cierreEscanear(k ? pedById(k.principal) : null);
  }
  cierreEscanear(pedPorCodigo(typeof codigoLeido === 'function' ? codigoLeido(v) : v));
}
// El buscador y la 📷 de arriba de Despacho también escanean para el cierre cuando está abierta esta subpestaña
const _abrirPorCodigo_ci = abrirPorCodigo;
abrirPorCodigo = function (p) {
  if (UI.desp.vista === 'cierre' && !UI.desp.cid) { UI.desp.q = ''; const q = $('#dsp-q'); if (q) q.value = ''; cerrarSug(); return cierreEscanear(p); }
  return _abrirPorCodigo_ci.apply(this, arguments);
};

// ─── Ficha del pedido y destinos ──────────────────────────────
function cierreFicha(id, porEscaneo) {
  const p = pedById(id); if (!p) return;
  const c = cliById(p.clienteId) || { nombre: '?' }, l = liveById(p.liveId) || { nombre: '?' }, t = calc(p), cat = cierreCat(p), pg = pagado(p);
  const ent = entregaEf(p), av = String(p.avisoDespacho || '').trim(), comp = !pg && comprobanteDe(p);
  const otros = cierreTodos().filter(x => x.p.clienteId === p.clienteId && x.p.id !== p.id).map(x => x.p);
  UI.cierre.ficha = { id, esc: !!porEscaneo || escaneado(p) };
  const prendas = (p.prendas || []).map(x => esc(x.nombre || x.desc || '') + (x.qty > 1 ? ' ×' + x.qty : '')).join(' · ');
  const pagoTxt = p.cambio ? '🔄 Cambio' : pg ? `✓ Pagado${p.pago ? ' · ' + esc(p.pago.cuenta) + (p.pago.fecha ? ' · ' + fechaUY(localISO(new Date(p.pago.fecha)), 1) : '') : ''}` : pagoAlRetirar(p) ? '💵 Paga al retirar' : '⏳ Sin pagar';
  const btns = pg
    ? `<button class="b ok" data-act="ciEnviar">📦 Enviar / armar paquete</button><button class="b" data-act="ciGuardar">⏸️ Guardar para el próximo vivo</button>`
    : `<button class="b dan" data-act="ciLiberar">❌ Liberar</button><button class="b" data-act="ciPlazo">📅 Más plazo</button>`;
  showModal(`<h3>#${p.num} · ${esc(c.nombre)}</h3>
    ${UI.cierre.ficha.esc ? '' : '<div class="av am mb"><span class="grow">Esta bolsa no se escaneó: confirmá que la tenés (o que ya no está) antes de elegir.</span></div>'}
    ${comp ? '<div class="alert li">💬 <b>Esta clienta mandó un comprobante o tiene un pago en revisión.</b> Revisalo antes de liberar.</div>' : ''}
    ${av ? `<div class="alert" style="background:#fff3bf;border:1px solid #e0b400;color:#5a4300;font-weight:700">📌 ${esc(av)}</div>` : ''}
    <div class="small muted">${esc(l.nombre)} · código <span class="mono">${esc(p.codigo || '')}</span> · ${cat ? catTxt[cat] : ''}</div>
    <div class="mt">${prendas || '<span class="muted">sin prendas</span>'}</div>
    <div class="row mt"><span class="grow"><b>${pagoTxt}</b> · ${ENTREGA_TXT[ent] || ent}</span><b class="mono" style="font-size:18px">${fmt(t.total)}</b></div>
    ${p.notas ? `<div class="mb-nota">${esc(p.notas)}</div>` : ''}
    ${otros.length ? `<div class="small mt" style="color:var(--pe)">🔗 También tiene en el cierre: ${otros.map(x => '#' + x.num).join(' · ')}</div>` : ''}
    <div class="ci-dest mt">${btns}</div>
    <div class="row mt">${c.tel ? `<button class="b sm" data-act="waCli" data-cid="${c.id}">💬 Chat</button>` : ''}<button class="b sm" data-act="ciSalida" title="Si ya se lo llevó o ya salió y quedó sin marcar">🚚 Dar salida</button>${!pg ? `<button class="b sm" data-act="ciPago" title="Abre la clienta en Despacho para marcar el pago">💸 Marcar pago</button>` : ''}<span class="grow"></span><button class="b gh" data-act="closeModal">Cerrar</button></div>`);
}
const fichaP = () => UI.cierre.ficha && pedById(UI.cierre.ficha.id);
/** Antes de resolver una bolsa sin escanear, una confirmación. */
function okSinEscanear(p, txt) { return UI.cierre.ficha.esc || confirm(`El #${p.num} no se escaneó.\n\n¿${txt} igual?`); }
function resolver(p, accion) {
  const id = cierreId();
  p.cierreRes = { id, accion, ts: ahoraISO(), por: quien() };
  if (!p.cierreEsc || p.cierreEsc.id !== id) p.cierreEsc = { id, ts: p.cierreRes.ts, por: quien(), sinEscanear: !UI.cierre.ficha.esc };
  const l = cierreLive(); if (l && (!l.cierre || !l.cierre.abierto)) l.cierre = Object.assign({}, l.cierre || {}, { abierto: ahoraISO() });
  guardar();
}
function plazoCierreModal(p) {
  UI.cierre.plazoId = p.id;
  const c = cliById(p.clienteId) || { nombre: '?' };
  showModal(`<h3>📅 Más plazo · #${p.num} ${esc(c.nombre)}</h3>
    <p class="small muted mb">Pasa a <b>Guardado sin pagar</b> hasta la fecha que elijas. No recibe recordatorios y, si vence, vuelve al cierre.</p>
    <div class="row"><button class="b" data-act="ciPlazoD" data-d="1">+1 día</button><button class="b" data-act="ciPlazoD" data-d="3">+3 días</button></div>
    <div class="row mt"><input type="date" id="ci-plazo-f" min="${hoyISO()}" style="flex:1"><button class="b ok" data-act="ciPlazoF">✓ Hasta esa fecha</button></div>
    <div class="row mt"><button class="b" data-act="ciPlazoLibre" title="Sin fecha: no vence, no recibe recordatorios y no vuelve al cierre">♾️ Plazo libre (sin fecha)</button></div>
    <div class="row mt"><span class="grow"></span><button class="b gh" data-act="closeModal">Cancelar</button></div>`);
}
function aplicarPlazoCierre(hasta, libre) {
  const p = pedById(UI.cierre.plazoId); if (!p) return;
  aplicarPlazo([p.id], hasta);
  if (libre) { p.plazoLibre = true; p.guardadoSinPagar.libre = true; } else { delete p.plazoLibre; if (p.guardadoSinPagar) delete p.guardadoSinPagar.libre; }
  resolver(p, libre ? 'libre' : 'plazo');
  closeModal(); toast(libre ? `♾️ #${p.num} con plazo libre` : `📅 #${p.num} guardado hasta el ${fechaUY(hasta)}`); render(); focoCierre();
}
const PLAZO_LIBRE_HASTA = '2099-12-31';   // "sin fecha": guardadoSinPagar.libre = true (la fecha solo existe para que nada lo dé por vencido)
function focoCierre() { if (typeof esTactil === 'function' && esTactil()) return; setTimeout(() => { const el = $('#ci-q'); if (el) el.focus(); }, 30); }

Object.assign(ACT, {
  ciFicha: d => cierreFicha(d.id, false),
  ciFiltro: d => { UI.cierre.filtro = d.f; render(); },
  ciVerRes: () => { UI.cierre.verRes = !UI.cierre.verRes; render(); },
  ciCam: () => abrirCamara(t => cierreCodigo(t), 'Apuntá al QR de la bolsa'),
  ciEnviar: () => {
    const p = fichaP(); if (!p || !okSinEscanear(p, 'Mandarlo a armar paquete')) return;
    resolver(p, 'enviar'); closeModal();
    const ids = cierreTodos().filter(x => x.p.clienteId === p.clienteId && pagado(x.p)).map(x => x.p.id).concat(p.id);
    UI.desp.res = null; abrirClientaDesp(p.clienteId, [...new Set(ids)], entregaEf(p));
    if (entregaEf(p) === 'sin_definir') toast('Elegí cómo sale (la entrega no está definida)', 4000);
  },
  ciGuardar: () => {
    const p = fichaP(); if (!p || !okSinEscanear(p, 'Guardarlo')) return;
    setEstado(p, 'guardado'); resolver(p, 'guardar'); closeModal(); toast(`⏸️ #${p.num} guardado: sale con el próximo vivo`); render(); focoCierre();
  },
  ciLiberar: () => {
    const p = fichaP(); if (!p) return;
    const c = cliById(p.clienteId) || { nombre: '?' };
    if (comprobanteDe(p) && !confirm(`⚠️ Esta clienta mandó un comprobante: revisalo antes de liberar.\n\n¿Liberar el #${p.num} de ${c.nombre} igual?`)) return;
    if (!okSinEscanear(p, 'Liberarlo')) return;
    if (!confirm(`¿Liberar el #${p.num} de ${c.nombre}?\n\nLa ropa vuelve al stock y queda como deuda en la ficha.`)) return;
    setEstado(p, 'liberado'); resolver(p, 'liberar'); closeModal(); toast(`❌ #${p.num} liberado`); render(); focoCierre();
  },
  ciPlazo: () => { const p = fichaP(); if (!p || !okSinEscanear(p, 'Darle más plazo')) return; plazoCierreModal(p); },
  ciPlazoD: d => { const p = pedById(UI.cierre.plazoId); if (!p) return; aplicarPlazoCierre(sumarDias(hoyISO(), +d.d), false); },
  ciPlazoF: () => { const f = ($('#ci-plazo-f') || {}).value; if (!f) return toast('Elegí una fecha'); if (f < hoyISO()) return toast('La fecha ya pasó'); aplicarPlazoCierre(f, false); },
  ciPlazoLibre: () => { if (!confirm('Plazo libre: no vence, no recibe recordatorios y no vuelve al cierre hasta que lo resuelvas a mano.\n\n¿Seguro?')) return; aplicarPlazoCierre(PLAZO_LIBRE_HASTA, true); },
  ciSalida: () => {
    const p = fichaP(); if (!p) return;
    if (!okSinEscanear(p, 'Darle salida')) return;
    resolver(p, 'salida'); closeModal(); UI.desp.res = null;
    abrirClientaDesp(p.clienteId, [p.id], entregaEf(p));
    if (ENVIOS.has(entregaEf(p))) { elegirSalida(entregaEf(p)); render(); }
  },
  ciPago: () => { const p = fichaP(); if (!p) return; closeModal(); UI.desp.res = null; abrirClientaDesp(p.clienteId, [p.id]); },
  ciTerminar: () => {
    const id = cierreId(), res = todosPedidos().filter(p => p.cierreRes && p.cierreRes.id === id), quedan = cierreTodos();
    const n = a => res.filter(p => p.cierreRes.accion === a).length;
    const r = { enviar: n('enviar') + n('salida'), guardar: n('guardar'), liberar: n('liberar'), plazo: n('plazo') + n('libre'), sinEscanear: quedan.filter(x => !escaneado(x.p)).length, sinDestino: quedan.filter(x => escaneado(x.p)).length };
    UI.cierre.resumen = r;
    const lista = (xs) => xs.map(x => `#${x.p.num} ${esc((cliById(x.p.clienteId) || {}).nombre || '?')}`).join(' · ');
    showModal(`<h3>✅ Terminar cierre</h3>
      <div class="grid2"><div>📦 Enviados: <b>${r.enviar}</b></div><div>⏸️ Guardados: <b>${r.guardar}</b></div><div>❌ Liberados: <b>${r.liberar}</b></div><div>📅 Más plazo: <b>${r.plazo}</b></div></div>
      ${quedan.length ? `<div class="alert pe mt">Quedan ${quedan.length} sin resolver: el cartel sigue arriba hasta que se resuelvan.</div>
        ${r.sinDestino ? `<div class="small mt"><b>Escaneados sin destino (${r.sinDestino}):</b> ${lista(quedan.filter(x => escaneado(x.p)))}</div>` : ''}
        ${r.sinEscanear ? `<div class="small mt"><b>Sin escanear (${r.sinEscanear}):</b> ${lista(quedan.filter(x => !escaneado(x.p)))}</div>` : ''}` : '<div class="alert ok mt">No quedó nada sin resolver 🎉</div>'}
      <div class="row mt"><button class="b ok" data-act="ciTerminarOk">✓ Terminar</button><button class="b gh" data-act="closeModal">Seguir</button></div>`);
  },
  ciTerminarOk: () => {
    const l = cierreLive(); closeModal();
    if (!l) return toast('No hay ningún vivo vencido para cerrar');
    l.cierre = Object.assign({}, l.cierre || {}, { cerrado: ahoraISO(), por: quien(), resumen: UI.cierre.resumen || null });
    saveLives(); toast('✅ Cierre terminado'); render();
  },
  verLiberar: () => { UI.desp.vista = 'cierre'; cerrarClientaDesp(); ACT.tab({ t: 'despacho' }); },
  verCierre: () => { UI.desp.vista = 'cierre'; cerrarClientaDesp(); ACT.tab({ t: 'despacho' }); }
});
Object.assign(CHG, { ciVivo: (d, el) => { UI.cierre.vivo = el.value; render(); } });
Object.assign(INP, { ciQ: el => { /* el lector USB escribe y manda Enter: se maneja en keydown */ } });
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || !e.target || e.target.id !== 'ci-q') return;
  e.preventDefault(); const v = e.target.value; e.target.value = ''; cierreCodigo(v);
});

// ─── Subpestaña en Despacho (reemplaza a "Para liberar") ──────
inicioHTML = (function (orig) {
  return function () {
    if (UI.desp.vista === 'liberar') UI.desp.vista = 'cierre';
    const h = orig.apply(this, arguments), n = cierreN();
    // La barra de subpestañas viene arriba: cambiamos "⏳ Para liberar" por "🔍 Cierre"
    const tmp = document.createElement('div'); tmp.innerHTML = h;
    const bar = tmp.querySelector('.dsp-vistas');
    if (bar) {
      const b = bar.querySelector('[data-v="liberar"]');
      if (b) { b.dataset.v = 'cierre'; b.innerHTML = `<b>${n}</b>🔍 Cierre`; b.classList.toggle('on', UI.desp.vista === 'cierre'); b.classList.toggle('warn', !!n); }
      if (UI.desp.vista === 'cierre') { bar.querySelectorAll('.b').forEach(x => x.classList.toggle('on', x.dataset.v === 'cierre')); return bar.outerHTML + cierreHTML(); }
    }
    return tmp.innerHTML;
  };
})(inicioHTML);

// ─── Cartel de arriba desde las 16:00 del día del R2 ──────────
avisosMabelHTML = (function (orig) {
  return function () {
    // El aviso viejo de "Para liberar" se reemplaza por el del cierre
    let h = orig.apply(this, arguments).replace(/<div class="mb-av"><span class="grow">⏳ \d+ pedidos? sin pagar con el plazo vencido[\s\S]*?<\/div>/, '');
    try {
      const l = cierreLive(), n = l ? cierreN() : 0;
      if (l && n) {
        const cerrado = l.cierre && l.cierre.cerrado;
        h = `<div class="mb-av pri"><span class="grow">🔍 Cierre del vivo del ${fechaUY(l.fecha, 1)} · ${n} ${cerrado ? 'sin resolver' : 'pedido' + (n > 1 ? 's' : '') + ' para revisar'}</span><button class="b sm" data-act="verCierre">Abrir</button></div>` + h;
      }
    } catch (e) { console.warn(e); }
    return h;
  };
})(avisosMabelHTML);
pintarAvisosMabel();
// 08/12: el cartel de Mabel caída (mabel.js) va siempre primero en los avisos, antes del cierre y los recordatorios.
if (typeof apiCaidaHTML === 'function') { const _avApi = avisosMabelHTML; avisosMabelHTML = function () { const r = apiCaidaHTML(false); const h = _avApi(); return r ? r + h.replace(r, '') : h; }; }
