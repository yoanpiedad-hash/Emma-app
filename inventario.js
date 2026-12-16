'use strict';
/* ══════════════════════════════════════════════════════════════
   EMMA · INVENTARIO DE BOLSAS (13/12)
   Subpestaña "📦 Inventario" de Despacho. Se recorre el local bolsa por bolsa y se marca qué pedidos están físicamente acá.
   - Entran los pedidos abiertos (pendiente, listo, guardado) de vivos ANTERIORES a hoy (los del vivo de hoy todavía no
     están embolsados). Registro "Ventas · mes": los pedidos creados antes de hoy. Sin cambios ni pedidos sin prendas.
     Agrupados por vivo (del más viejo al más nuevo) y por número.
   - Marcar "✅ está acá": escanear el QR (📷, lector USB o el buscador de arriba de Despacho), escribir el número
     (si se repite en varios vivos, se elige de la lista con el nombre de la clienta) o tocar el pedido.
     Se guarda en el pedido al instante: p.inventario = { id, fecha, ts, por } (dos celulares a la vez no se pisan).
     Queda en el pedido como prueba de que la bolsa existe (lo ve la 🧹 Revisión).
   - "Terminar inventario": los NO marcados → pagos: "Ya salió" en lote · sin pagar: uno por uno o todos, "Ya salió" o "Liberar".
     Usa limpAplicar de limpieza.js (sin setEstado: no mueve stock ni saldo, no crea pagos; liberar con libError.limpieza:
     Mabel no avisa ni cuenta para 💳). Registro en p.limpieza (+ origen 'inventario', inv) y p.limpiezaLog.
     ↩️ Deshacer el último lote (mío) con limpRevertir. Los pagos que "salieron" siguen contando como venta en Gestión (cuentaVenta).
   16/12: escanear un pedido ENVIADO abre "↩️ Volver a guardado" (queda pago, se deshace la salida; ver CLAUDE.md).
   Se carga después de limpieza.js.
   ══════════════════════════════════════════════════════════════ */
(() => {
  const st = document.createElement('style');
  st.textContent = `
.iv-scan{display:flex;gap:6px;align-items:center}
.iv-scan input{font-size:18px;padding:12px;flex:1;min-width:0}
.iv-cnt{font-size:22px;font-weight:800;text-align:center;margin:4px 0}
.iv-vivo{font-weight:800;font-size:13px;letter-spacing:.3px;color:var(--ac);padding:10px 2px 4px;display:flex;gap:6px}
.iv-row{display:flex;gap:8px;align-items:center;padding:10px 6px;border-bottom:1px solid var(--bd);cursor:pointer;user-select:none}
.iv-row:last-child{border-bottom:none}
.iv-row.ok{background:var(--ok2)}
.iv-row .ck{font-size:20px;width:26px;text-align:center}
.iv-row .nm{font-weight:700}
.iv-fin .iv-row{cursor:default}
.iv-fin .iv-row input{width:22px;height:22px}
.iv-fin .lp-btns .b{min-width:0}
`;
  document.head.appendChild(st);
})();
UI.inv = { ver: 'faltan', q: '', fin: false, sel: new Set(), seguido: true, verReg: false };

const INV_ID = () => 'inv-' + hoyISO();
const quienInv = () => (typeof quienLimp === 'function' ? quienLimp() : '') || '';
const quienCorto = s => esc(String(s || '').split('@')[0]);
const invMarcado = p => !!(p.inventario && p.inventario.id === INV_ID());
const invResuelto = p => !!(p.limpieza && p.limpieza.inv === INV_ID());
const invTienePago = p => (typeof tienePago === 'function' ? tienePago(p) : pagado(p));
/** ¿Es de un vivo anterior a hoy? (registro de ventas: pedido creado antes de hoy) */
function invAnterior(p) {
  const l = liveById(p.liveId), hoy = hoyISO();
  if (!l || l.borrado) return false;
  if (l.tipo === 'ventas') { const f = String((p.fechas && p.fechas.creado) || l.fecha || ''); return !!f && f.slice(0, 10) < hoy; }
  return !!l.fecha && String(l.fecha).slice(0, 10) < hoy;
}
/** Abierto para el inventario: pendiente/listo/guardado, de antes de hoy, con prendas, no cambio. */
const invAbierto = p => !!p && !p.borrado && !p.cambio && sinSalir(p) && !!(p.prendas && p.prendas.length) && invAnterior(p);
const invTodos = () => todosPedidos().filter(invAbierto);
/** Por qué un pedido escaneado no entra. */
function invPorQue(p) {
  const l = liveById(p.liveId) || {};
  if (p.borrado) return 'está borrado';
  if (invResuelto(p)) return `ya se resolvió en este inventario (${(LIMP_TXT[p.limpieza.accion] || p.limpieza.accion)})`;
  if (p.estado === 'enviado') return `ya salió${p.fechas && p.fechas.enviado ? ' el ' + fechaUY(p.fechas.enviado, 1) : ''}`;
  if (!sinSalir(p)) return `está ${String(ESTADO_TXT[p.estado] || p.estado).toLowerCase()}`;
  if (p.cambio) return 'es un cambio (no entra en el inventario)';
  if (!invAnterior(p)) return l.tipo === 'ventas' ? 'es un pedido web de hoy' : 'es del vivo de hoy';
  return 'no tiene prendas';
}

// ─── Marcar ───────────────────────────────────────────────────
function invMarcar(p, como) {
  if (invMarcado(p)) return { ok: true, ya: true };
  p.inventario = { id: INV_ID(), fecha: hoyISO(), ts: ahoraISO(), por: quienInv(), como };
  saveLives();
  return { ok: true };
}
/** Lo que pasa al escanear, escribir o tocar. Devuelve un texto corto (para la cámara). */
function invMarcarAviso(p, como) {
  const c = cliById(p.clienteId) || { nombre: '?' };
  if (invPuedeVolver(p)) { if (typeof cierreSonido === 'function') cierreSonido(false); invVolverModal(p); return `⚠️ #${p.num} ${c.nombre}: ${invPorQue(p)}`; }
  if (!invAbierto(p)) {
    if (typeof cierreSonido === 'function') cierreSonido(false);
    const t = `⚠️ #${p.num} ${c.nombre}: ${invPorQue(p)}`; toast(t, 4500); render(); return t;
  }
  const r = invMarcar(p, como);
  if (typeof cierreSonido === 'function') cierreSonido(!r.ya);
  const t = r.ya ? `#${p.num} ${c.nombre} ya estaba marcado (${String(p.inventario.por || '').split('@')[0]} ${horaCorta(p.inventario.ts)})` : `✅ #${p.num} ${c.nombre} está acá`;
  toast(t, 2500); render(); return t;
}
// ─── 16/12: pedido que figura como salido pero la bolsa está acá → volver a guardado ───
/** Salido, de un vivo anterior, con prendas, no cambio: se puede volver a guardado desde el inventario. */
const invPuedeVolver = p => !!p && !p.borrado && !p.cambio && p.estado === 'enviado' && !invResuelto(p) && !!(p.prendas && p.prendas.length) && invAnterior(p);
/** Cómo queda el pago al volver: 'tiene' (pago marcado), 'anterior' (salió pago con la regla vieja: listo = pago) o 'sinpago'. */
function invPagoVolver(p) {
  if (p.pago) return 'tiene';
  if (p.salioSinCobrar) return 'sinpago';
  if ((DB.paquetes || []).some(k => !k.borrado && Array.isArray(k.sinPago) && k.sinPago.includes(p.id))) return 'sinpago';
  if (p.limpieza && p.limpieza.accion === 'salio' && p.limpieza.antes && p.limpieza.antes.estado !== 'listo') return 'sinpago';
  if (p.paqueteId) return 'sinpago';   // Despacho nuevo siempre deja pago o lo anota sin pago: sin p.pago es que salió sin pagar
  return 'anterior';
}
/** Los que salieron en la misma salida y siguen como salidos. */
const invCompaneros = p => (p.salida && p.salida.id) ? todosPedidos().filter(x => x !== p && !x.borrado && x.estado === 'enviado' && x.salida && x.salida.id === p.salida.id) : [];
function invVolverModal(p) {
  const c = cliById(p.clienteId) || { nombre: '?' }, l = liveById(p.liveId) || {}, pg = invPagoVolver(p);
  const cuando = p.fechas && p.fechas.enviado ? fechaUY(p.fechas.enviado, 1) : '?', tipo = p.salida && p.salida.tipo ? ` (${esc(p.salida.tipo)})` : '';
  const comp = invCompaneros(p);
  const compTxt = comp.length ? `<div class="alert pe small">Salió junto con ${comp.map(x => '#' + x.num).join(' · ')}: si esa bolsa también está, escaneala después.</div>` : '';
  const pagoTxt = pg === 'tiene' ? `Queda pago, como está (${esc(p.pago.cuenta || '')}).` : 'Queda pago, como salió (de antes de la app nueva). No se toca ningún pago ni saldo.';
  const cuerpo = pg === 'sinpago'
    ? `<div class="alert pe">Salió <b>sin pago</b> registrado, así que no lo vuelvo desde acá.${p.limpieza && p.limpieza.accion === 'salio' ? ' Lo cerraron en la revisión de pendientes: se puede deshacer desde ahí.' : ''}</div>
       <div class="row mt"><span class="grow"></span><button class="b pri" data-act="invVolverNo">Entendido</button></div>`
    : `<p class="small">La bolsa está acá, así que capaz que no salió. ¿Lo vuelvo a <b>guardado</b>?</p>
       <div class="small muted mb">${pagoTxt} Queda guardado desde el ${fechaUY(invFechaGuardado(p), 1)}, sin tocar el stock y sin mensajes. Queda anotado quién lo hizo y se deshace con ↩️.</div>${compTxt}
       <div class="row mt" style="gap:6px"><button class="b gh" data-act="invVolverNo">No, dejarlo</button><span class="grow"></span><button class="b ok" data-act="invVolver" data-id="${p.id}">↩️ Volver a guardado</button></div>`;
  showModal(`<h3>#${p.num} · ${esc(c.nombre)}</h3><div class="small muted mb">${esc(l.nombre || '')} · figura como salido el ${cuando}${tipo}</div>${cuerpo}`);
}
/** Fecha de guardado al volver: la que tenía, o la de cuando se armó (no hoy), para que se vea que es un guardado viejo. */
const invFechaGuardado = p => { const f = p.fechas || {}; return String(f.guardado || f.listo || f.enviado || hoyISO()).slice(0, 10); };
function invVolverGuardado(p) {
  if (!invPuedeVolver(p)) return false;
  const pg = invPagoVolver(p); if (pg === 'sinpago') return false;
  const ts = ahoraISO(), por = quienInv(), fg = invFechaGuardado(p);
  const antes = { estado: p.estado, fechas: Object.assign({}, p.fechas || {}), salida: p.salida || null, salioCon: p.salioCon || null, paqueteId: p.paqueteId || null, limpieza: p.limpieza || null, gsp: p.guardadoSinPagar || null, pagoAgregado: pg === 'anterior' };
  if (pg === 'anterior') p.pago = { id: null, cuenta: 'Pago anterior', anterior: true };   // sin fila en pagos: no suma plata en ningún lado, solo deja el pedido como pago
  setEstado(p, 'guardado', fg);
  delete p.fechas.enviado; delete p.salida; delete p.salioCon; delete p.paqueteId; delete p.limpieza;
  p.volvioDeSalida = { ts, por, inv: INV_ID(), antes };
  (p.salidaLog = p.salidaLog || []).push({ accion: 'volver_guardado', ts, por, salida: antes.salida && antes.salida.id, enviado: antes.fechas.enviado || null });
  p.inventario = { id: INV_ID(), fecha: hoyISO(), ts, por, como: 'volvio' };
  saveLives();
  return true;
}
/** Deshacer la vuelta: solo si sigue guardado y nadie lo tocó desde entonces. */
function invVolverDeshacer(p) {
  const V = p && p.volvioDeSalida; if (!V || p.estado !== 'guardado') return false;
  const A = V.antes, ts = ahoraISO(), por = quienInv();
  setEstado(p, A.estado);
  p.fechas = Object.assign({}, A.fechas);
  for (const k of ['salida', 'salioCon', 'paqueteId', 'limpieza']) { if (A[k]) p[k] = A[k]; else delete p[k]; }
  if (A.gsp) p.guardadoSinPagar = A.gsp; else delete p.guardadoSinPagar;
  if (A.pagoAgregado && p.pago && p.pago.anterior) delete p.pago;
  delete p.volvioDeSalida;
  (p.salidaLog = p.salidaLog || []).push({ accion: 'deshacer_volver', ts, por });
  if (p.inventario && p.inventario.como === 'volvio') delete p.inventario;
  saveLives();
  return true;
}
const invVueltos = () => todosPedidos().filter(p => p.volvioDeSalida && p.volvioDeSalida.inv === INV_ID());
function invVueltosHTML() {
  const ps = invVueltos(); if (!ps.length) return '';
  return `<div class="card"><div class="small muted mb">↩️ Vueltos a guardado en este inventario (${ps.length})</div>
    ${ps.sort((a, b) => String(b.volvioDeSalida.ts).localeCompare(String(a.volvioDeSalida.ts))).map(p => { const V = p.volvioDeSalida; return `<div class="row small" style="padding:3px 0;gap:6px"><span class="grow">${horaCorta(V.ts)} · #${p.num} ${esc((cliById(p.clienteId) || {}).nombre || '?')} · ${esc((liveById(p.liveId) || {}).nombre || '')} · salido el ${V.antes.fechas.enviado ? fechaUY(V.antes.fechas.enviado, 1) : '?'} · <span class="muted">${quienCorto(V.por)}</span></span>${p.estado === 'guardado' ? `<button class="b sm" data-act="invVolverDeshacer" data-id="${p.id}">↩️</button>` : ''}</div>`; }).join('')}</div>`;
}
/** Elegir entre varios pedidos con el mismo número. */
function invElegir(ps, n) {
  showModal(`<h3>#${n}: hay ${ps.length} pedidos con ese número</h3><p class="small muted mb">Tocá el de la bolsa que tenés en la mano.</p>
    ${ps.map(p => { const c = cliById(p.clienteId) || { nombre: '?' }, l = liveById(p.liveId) || {}; return `<div class="iv-row${invMarcado(p) ? ' ok' : ''}" data-act="invElegido" data-id="${p.id}"><span class="ck">${invMarcado(p) ? '✅' : '⬜'}</span><div style="flex:1;min-width:0"><div class="nm">${esc(c.nombre)}</div><div class="small muted">${esc(l.nombre || '')} · ${esc(ESTADO_TXT[p.estado] || p.estado)} · ${(p.prendas || []).length} art.</div></div><b class="mono">${fmt(calc(p).total)}</b></div>`; }).join('')}
    <div class="row mt"><span class="grow"></span><button class="b gh" data-act="closeModal">Cancelar</button></div>`);
}
/** Código escaneado o número escrito. */
function invCodigo(v) {
  v = String(v || '').trim(); if (!v) return '';
  if (typeof esGrisal === 'function' && esGrisal(v)) {
    const Q = v.toUpperCase(), o = Q.replace(/^(EMA)?EMMA/, ''), k = (DB.paquetes || []).find(x => x.grisalOrden && [Q, o].includes(x.grisalOrden.toUpperCase()));
    const p = k && pedById(k.principal);
    if (p) return invMarcarAviso(p, 'escaneo');
    toast('❌ Esa etiqueta de GrisalExpress no es de ningún pedido', 4000); return '❌ Etiqueta de GrisalExpress sin pedido';
  }
  if (/^p\d{3,}$/i.test(v)) { if (typeof cierreSonido === 'function') cierreSonido(false); toast('Eso es el código de una prenda, no de un pedido', 4000); return '⚠️ Código de prenda, no de pedido'; }
  const d = v.replace(/^#/, '').trim();
  if (/^\d{1,3}$/.test(d)) {
    const n = +d, todos = invTodos().filter(p => +p.num === n);
    if (!todos.length) { if (typeof cierreSonido === 'function') cierreSonido(false); const t = `❌ No hay ningún pedido abierto #${n} de vivos anteriores`; toast(t, 4000); return t; }
    if (todos.length === 1) return invMarcarAviso(todos[0], 'numero');
    invElegir(todos.sort((a, b) => String((liveById(b.liveId) || {}).fecha || '').localeCompare(String((liveById(a.liveId) || {}).fecha || ''))), n);
    return '';
  }
  const leido = typeof codigoLeido === 'function' ? codigoLeido(v) : v, dg = String(leido).replace(/\D/g, '');
  const p = dg.length >= 3 && dg.length <= 6 ? todosPedidos().find(x => x.codigo === dg.padStart(5, '0')) : null;
  if (!p) { if (typeof cierreSonido === 'function') cierreSonido(false); const t = `❌ No hay ningún pedido con el código ${dg || v}`; toast(t, 4000); return t; }
  return invMarcarAviso(p, 'escaneo');
}
/** Después del cartel de "volver a guardado", si venía de la cámara con "seguido", la vuelve a abrir. */
function invVolverCam() { if (UI.inv.volverCam) { UI.inv.volverCam = false; if (UI.inv.seguido && UI.desp.vista === 'inventario') setTimeout(() => invCamara('Apuntá a la siguiente bolsa'), 400); } }
/** Cámara: si "seguido" está prendido, se vuelve a abrir sola después de cada lectura. */
function invCamara(txt) {
  abrirCamara(t => {
    UI.inv.desdeCam = true; const r = invCodigo(t); UI.inv.desdeCam = false;
    if ($('#modal.on')) UI.inv.volverCam = true;
    if (UI.inv.seguido && UI.desp.vista === 'inventario' && !$('#modal.on')) setTimeout(() => invCamara((r ? r + ' · ' : '') + 'Apuntá a la siguiente bolsa'), 700);
  }, txt || 'Apuntá al QR de la bolsa');
}
// El buscador y la 📷 de arriba de Despacho también marcan cuando está abierta esta subpestaña
const _abrirPorCodigo_inv = abrirPorCodigo;
abrirPorCodigo = function (p) {
  if (UI.desp.vista === 'inventario' && !UI.desp.cid) { UI.desp.q = ''; const q = $('#dsp-q'); if (q) q.value = ''; cerrarSug(); return invMarcarAviso(p, 'escaneo'); }
  return _abrirPorCodigo_inv.apply(this, arguments);
};

// ─── Terminar: aplicar a los NO marcados ──────────────────────
function invAplicar(ps, accion) {
  const lote = 'inv-' + ahoraISO(), id = INV_ID();
  let n = 0;
  ps.forEach(p => {
    if (!invAbierto(p) || invMarcado(p)) return;
    if (accion === 'liberar' && invTienePago(p)) return;
    const pg = pagado(p);
    limpAplicar(p, accion, lote);
    Object.assign(p.limpieza, { origen: 'inventario', inv: id });
    if (accion === 'salio' && pg) p.limpieza.cuentaVenta = true;      // pago: la venta existió, sigue contando en Gestión
    const lg = p.limpiezaLog[p.limpiezaLog.length - 1]; if (lg) Object.assign(lg, { origen: 'inventario', inv: id });
    n++;
  });
  if (n) saveLives();
  return n;
}
/** Mi último lote del inventario. */
function invUltimo() {
  const yo = quienInv(), mias = todosPedidos().filter(p => p.limpieza && p.limpieza.origen === 'inventario' && p.limpieza.por === yo);
  if (!mias.length) return null;
  const ult = mias.reduce((a, b) => (String(b.limpieza.ts) > String(a.limpieza.ts) ? b : a));
  return mias.filter(p => p.limpieza.lote === ult.limpieza.lote);
}
const modoLimpiezaOn = () => (typeof cfgN === 'function' ? cfgN('modoLimpieza', true) : (DB.config || {}).modoLimpieza) !== false;
function avisoModo() {
  return modoLimpiezaOn() ? '<div class="small muted">🧹 Modo limpieza prendido: Mabel no le escribe a nadie por esto.</div>'
    : '<div class="alert li">⚠️ <b>El modo limpieza está apagado.</b> Igual, lo que se marque acá sale sin mensaje (liberado sin aviso, salida con fecha vieja), pero conviene prenderlo en Mabel → Ajustes antes de terminar.</div>';
}
function okModo() { return modoLimpiezaOn() || confirm('El modo limpieza está APAGADO.\n\n¿Seguir igual?'); }

// ─── Pantalla ─────────────────────────────────────────────────
const fVivo = p => String((liveById(p.liveId) || {}).fecha || '');
function invGrupos(ps) {
  const m = new Map();
  ps.forEach(p => { if (!m.has(p.liveId)) m.set(p.liveId, []); m.get(p.liveId).push(p); });
  return [...m.entries()].map(([lid, xs]) => ({ l: liveById(lid) || { nombre: '?' }, ps: xs.sort((a, b) => a.num - b.num) }))
    .sort((a, b) => String(a.l.fecha || '').localeCompare(String(b.l.fecha || '')) || String(a.l.id).localeCompare(String(b.l.id)));
}
function pagoChip(p) {
  return pagado(p) ? '<span class="chip ok">✓ Pago</span>' : (typeof parcialP === 'function' && parcialP(p) > 0) ? `<span class="chip pe">💸 Pagó ${fmt(parcialP(p))}</span>` : '<span class="chip pe">Sin pagar</span>';
}
function invFila(p) {
  const c = cliById(p.clienteId) || { nombre: '?' }, m = invMarcado(p);
  return `<div class="iv-row${m ? ' ok' : ''}" data-act="invToca" data-id="${p.id}">
    <span class="ck">${m ? '✅' : '⬜'}</span><span class="num">#${p.num}</span>
    <div style="flex:1;min-width:0"><div class="nm">${esc(c.nombre)}</div>
      <div class="small muted">${esc(ESTADO_TXT[p.estado] || p.estado)} · ${pagoChip(p)} · ${(p.prendas || []).length} art.${m ? ` · ${quienCorto(p.inventario.por)} ${horaCorta(p.inventario.ts)}` : ''}</div></div>
    <b class="mono small">${fmt(calc(p).total)}</b></div>`;
}
function invFinFila(p, conSel) {
  const c = cliById(p.clienteId) || { nombre: '?' }, l = liveById(p.liveId) || {}, tp = invTienePago(p);
  return `<div class="iv-row">${conSel ? `<input type="checkbox" data-chg="invSel" data-id="${p.id}"${UI.inv.sel.has(p.id) ? ' checked' : ''}>` : ''}
    <span class="num">#${p.num}</span><div style="flex:1;min-width:0"><div class="nm">${esc(c.nombre)}</div>
    <div class="small muted">${esc(l.nombre || '')} · ${esc(ESTADO_TXT[p.estado] || p.estado)} · ${pagoChip(p)}</div>
    ${conSel ? `<div class="lp-btns"><button class="b sm ok" data-act="invUno" data-id="${p.id}" data-a="salio">✅ Ya salió</button>${tp ? '<span class="small muted">Tiene pago: no se libera</span>' : `<button class="b sm dan" data-act="invUno" data-id="${p.id}" data-a="liberar">🔓 Liberar</button>`}</div>` : ''}</div>
    <b class="mono small">${fmt(calc(p).total)}</b></div>`;
}
function invFinHTML(todos) {
  const no = todos.filter(p => !invMarcado(p));
  const pagos = no.filter(p => pagado(p)), sinp = no.filter(p => !pagado(p));
  UI.inv.sel.forEach(id => { if (!sinp.some(p => p.id === id)) UI.inv.sel.delete(id); });
  const nSel = UI.inv.sel.size, nSelLib = sinp.filter(p => UI.inv.sel.has(p.id) && !invTienePago(p)).length;
  const orden = (a, b) => fVivo(a).localeCompare(fVivo(b)) || a.num - b.num;
  let h = `<div class="card iv-fin"><div class="card-t">🏁 Terminar inventario</div>
    <div class="small muted mb">Estos pedidos <b>no se marcaron</b>: no están en el local. Nada se aplica hasta que lo confirmes. No crea pagos, no toca el stock y la clienta no recibe mensajes.</div>
    ${avisoModo()}
    <div class="row mt"><button class="b sm" data-act="invFin" data-v="0">← Volver a marcar</button></div></div>`;
  if (!no.length) return h + '<div class="empty">Están todos marcados 🎉 No queda nada para cerrar.</div>';
  h += `<div class="card iv-fin"><div class="ci-h">✓ Pagos que no están (${pagos.length})</div>
    <div class="small muted">Ya están pagos y la bolsa no está: salieron sin marcarse.</div>
    ${pagos.sort(orden).map(p => invFinFila(p, false)).join('') || '<div class="small muted mt">Ninguno</div>'}
    ${pagos.length ? `<div class="row mt"><button class="b ok blk" data-act="invPagosSalio">✅ ${pagos.length === 1 ? 'Ya salió el pago' : `Ya salieron los ${pagos.length} pagos`}</button></div>` : ''}</div>`;
  h += `<div class="card iv-fin"><div class="ci-h" style="color:var(--pe)">⏳ Sin pagar que no están (${sinp.length})</div>
    <div class="small muted">Elegí uno por uno, o marcá varios y aplicá abajo. 🔓 Liberar no devuelve las prendas al stock.</div>
    ${sinp.length ? `<div class="row mt" style="gap:6px"><button class="b sm" data-act="invSelTodo" data-v="1">Elegir todos</button><button class="b sm" data-act="invSelTodo" data-v="0">Ninguno</button><span class="grow small muted">${nSel} elegidos</span></div>` : ''}
    ${sinp.sort(orden).map(p => invFinFila(p, true)).join('') || '<div class="small muted mt">Ninguno</div>'}
    ${sinp.length ? `<div class="lp-btns mt"><button class="b ok" data-act="invSelAplicar" data-a="salio"${nSel ? '' : ' disabled'}>✅ Ya salió (${nSel})</button><button class="b dan" data-act="invSelAplicar" data-a="liberar"${nSelLib ? '' : ' disabled'}>🔓 Liberar (${nSelLib})</button></div>` : ''}</div>`;
  return h;
}
function inventarioHTML() {
  const U = UI.inv, todos = invTodos(), Y = todos.length, X = todos.filter(invMarcado).length;
  const res = todosPedidos().filter(invResuelto), ult = invUltimo();
  let h = `<div class="card"><div class="card-t" style="margin-bottom:2px">📦 Inventario de bolsas · ${fechaUY(hoyISO(), 1)}</div>
    <div class="small muted">Pedidos abiertos (pendiente, listo o guardado) de vivos anteriores a hoy. Marcá cada bolsa que está en el local: escaneando, escribiendo el número o tocando el pedido. Se guarda al instante y se ve en los dos celus.</div>
    <div class="lp-bar"><div style="width:${Y ? Math.round(X / Y * 100) : 0}%"></div></div>
    <div class="iv-cnt">Marcados ${X} de ${Y}</div>
    ${ult ? `<div class="row small"><span class="grow"></span><button class="b sm" data-act="invDeshacer">↩️ Deshacer mi último lote (${ult.length})</button></div>` : ''}</div>`;
  if (U.fin) return h + invFinHTML(todos) + invVueltosHTML() + invRegHTML(res);
  const q = String(U.q || '').trim().toLowerCase();
  let ps = todos.filter(p => U.ver === 'todos' || (U.ver === 'faltan' ? !invMarcado(p) : invMarcado(p)));
  if (q) ps = ps.filter(p => { const c = cliById(p.clienteId) || {}; return String(c.nombre || '').toLowerCase().includes(q) || String(c.tel || '').includes(q); });
  const bt = (v, t) => `<button class="b sm${U.ver === v ? ' on' : ''}" data-act="invVer" data-v="${v}">${t}</button>`;
  h += `<div class="card"><div class="iv-scan"><input id="iv-q" placeholder="🏷️ Escaneá o escribí el número" inputmode="numeric" autocomplete="off" enterkeyhint="go"><button class="b lg" data-act="invCam" title="Escanear con la cámara" style="padding:12px 14px">📷</button></div>
    <label class="small row mt" style="gap:6px"><input type="checkbox" data-chg="invSeguido"${U.seguido ? ' checked' : ''} style="width:auto"> 📷 Escanear seguido (la cámara se vuelve a abrir sola)</label>
    <div class="lp-fil mt">${bt('faltan', `Faltan (${Y - X})`)}${bt('marcados', `Marcados (${X})`)}${bt('todos', 'Todos')}</div>
    <div class="row mt"><input id="iv-b" placeholder="🔎 Filtrar por clienta" value="${esc(U.q || '')}" data-inp="invQ" autocomplete="off" style="flex:1"></div></div>`;
  const gs = invGrupos(ps);
  if (!Y) h += '<div class="empty">No hay pedidos abiertos de vivos anteriores 🎉</div>';
  else if (!gs.length) h += `<div class="empty">${U.ver === 'faltan' && !q ? '¡Están todos marcados! 🎉' : 'Nada con este filtro'}</div>`;
  h += gs.map(g => { const tot = todos.filter(p => p.liveId === g.l.id), m = tot.filter(invMarcado).length;
    return `<div class="card" style="padding:6px 10px"><div class="iv-vivo"><span class="grow">${esc(g.l.nombre || '?')}</span><span>${m} de ${tot.length}</span></div>${g.ps.map(invFila).join('')}</div>`; }).join('');
  h += `<div class="row mt mb"><button class="b ok lg blk" data-act="invFin" data-v="1">🏁 Terminar inventario (${Y - X} sin marcar)</button></div>`;
  return h + invVueltosHTML() + invRegHTML(res);
}
function invRegHTML(res) {
  if (!res.length) return '';
  const U = UI.inv;
  return `<div class="card"><div class="row" data-act="invReg" style="cursor:pointer"><span class="small muted">Cerrados en este inventario (${res.length})</span><span class="grow"></span><span class="muted">${U.verReg ? '▲' : '▼'}</span></div>
    ${U.verReg ? res.sort((a, b) => String(b.limpieza.ts).localeCompare(String(a.limpieza.ts))).map(p => `<div class="small" style="padding:3px 0">${horaCorta(p.limpieza.ts)} · #${p.num} ${esc((cliById(p.clienteId) || {}).nombre || '?')} · ${esc((liveById(p.liveId) || {}).nombre || '')} · ${LIMP_TXT[p.limpieza.accion] || esc(p.limpieza.accion)} · antes ${esc(ESTADO_TXT[p.limpieza.antes.estado] || p.limpieza.antes.estado)} · <span class="muted">${quienCorto(p.limpieza.por)}</span></div>`).join('') : ''}</div>`;
}

Object.assign(ACT, {
  invToca: d => {
    const p = pedById(d.id); if (!p) return;
    if (invMarcado(p)) {
      const c = cliById(p.clienteId) || { nombre: '?' };
      if (!confirm(`¿Desmarcar el #${p.num} de ${c.nombre}?\n\nQueda como que la bolsa NO está.`)) return;
      delete p.inventario; saveLives(); toast(`⬜ #${p.num} desmarcado`); render(); return;
    }
    invMarcarAviso(p, 'toque');
  },
  invElegido: d => { const p = pedById(d.id); closeModal(); if (p) invMarcarAviso(p, 'numero'); },
  invCam: () => invCamara(),
  invVolver: d => {
    const p = pedById(d.id); closeModal(); if (!p) return invVolverCam();
    const c = cliById(p.clienteId) || { nombre: '?' };
    if (invVolverGuardado(p)) { if (typeof cierreSonido === 'function') cierreSonido(true); toast(`↩️ #${p.num} ${c.nombre} volvió a guardado`, 3500); }
    else toast('No se pudo: cambió mientras tanto', 4000);
    render(); invVolverCam();
  },
  invVolverNo: () => { closeModal(); invVolverCam(); },
  invVolverDeshacer: d => {
    const p = pedById(d.id); if (!p || !p.volvioDeSalida) return;
    const A = p.volvioDeSalida.antes;
    if (!confirm(`¿Deshacer? El #${p.num} vuelve a salido${A.fechas.enviado ? ' el ' + fechaUY(A.fechas.enviado, 1) : ''}, como estaba.`)) return;
    toast(invVolverDeshacer(p) ? `↩️ #${p.num} quedó como salido otra vez` : 'No se pudo: lo cambiaron después', 4000); render();
  },
  invVer: d => { UI.inv.ver = d.v; render(); },
  invReg: () => { UI.inv.verReg = !UI.inv.verReg; render(); },
  invFin: d => { UI.inv.fin = d.v === '1'; if (!UI.inv.fin) UI.inv.sel.clear(); render(); window.scrollTo(0, 0); },
  invPagosSalio: () => {
    const ps = invTodos().filter(p => !invMarcado(p) && pagado(p)); if (!ps.length) return;
    if (!okModo()) return;
    if (!confirm(`¿Ya salieron estos ${ps.length} pedidos pagos?\n\n${ps.map(p => '#' + p.num).join(' · ')}\n\nPasan a Enviado con la fecha del vivo. Sin tocar el stock ni los pagos, sin mensajes. Se deshace con ↩️.`)) return;
    const n = invAplicar(ps, 'salio'); toast(`✅ ${n} pedidos pagos cerrados (ya salieron)`, 4000); render();
  },
  invUno: d => {
    const p = pedById(d.id); if (!p) return;
    const c = cliById(p.clienteId) || { nombre: '?' };
    if (d.a === 'liberar' && invTienePago(p)) return toast('Tiene pago: no se libera desde acá');
    if (!okModo()) return;
    if (!confirm(`¿${d.a === 'liberar' ? '🔓 Liberar' : '✅ Ya salió'} el #${p.num} de ${c.nombre}?\n\n${d.a === 'liberar' ? 'Sin mensaje a la clienta y sin devolver las prendas al stock.' : 'Pasa a Enviado con la fecha del vivo, sin pago.'}`)) return;
    UI.inv.sel.delete(p.id);
    const n = invAplicar([p], d.a); toast(n ? `${d.a === 'liberar' ? '🔓' : '✅'} #${p.num} listo` : 'No se pudo (cambió mientras tanto)'); render();
  },
  invSelTodo: d => { const sinp = invTodos().filter(p => !invMarcado(p) && !pagado(p)); UI.inv.sel = new Set(d.v === '1' ? sinp.map(p => p.id) : []); render(); },
  invSelAplicar: d => {
    let ps = invTodos().filter(p => UI.inv.sel.has(p.id) && !invMarcado(p) && !pagado(p));
    if (d.a === 'liberar') ps = ps.filter(p => !invTienePago(p));
    if (!ps.length) return;
    if (!okModo()) return;
    if (!confirm(`¿${d.a === 'liberar' ? '🔓 Liberar' : '✅ Ya salió'} ${ps.length} pedidos sin pagar?\n\n${ps.map(p => '#' + p.num).join(' · ')}\n\n${d.a === 'liberar' ? 'Sin mensaje a las clientas y sin devolver las prendas al stock.' : 'Pasan a Enviado con la fecha del vivo, sin pago.'} Se deshace con ↩️.`)) return;
    const n = invAplicar(ps, d.a); ps.forEach(p => UI.inv.sel.delete(p.id));
    toast(`${d.a === 'liberar' ? '🔓' : '✅'} ${n} pedidos listos`, 4000); render();
  },
  invDeshacer: () => {
    const ps = invUltimo(); if (!ps || !ps.length) return toast('No hay nada tuyo para deshacer');
    const L = ps[0].limpieza;
    if (!confirm(`¿Deshacer "${LIMP_TXT[L.accion] || L.accion}" de ${ps.length} pedido${ps.length > 1 ? 's' : ''}?\n\n${ps.map(p => '#' + p.num).join(' · ')}\n\nVuelven a como estaban.`)) return;
    const no = ps.filter(p => !limpRevertir(p));
    saveLives(); render();
    toast(no.length ? `↩️ Deshecho, salvo ${no.map(p => '#' + p.num).join(' · ')} (lo cambiaron después)` : '↩️ Deshecho', 4000);
  }
});
Object.assign(CHG, {
  invSel: (d, el) => { if (el.checked) UI.inv.sel.add(d.id); else UI.inv.sel.delete(d.id); render(); },
  invSeguido: (d, el) => { UI.inv.seguido = el.checked; }
});
Object.assign(INP, {
  invQ: el => {
    UI.inv.q = el.value; const pos = el.selectionStart; render();
    const n = $('#iv-b'); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* */ } }
  }
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || !e.target || e.target.id !== 'iv-q') return;
  e.preventDefault(); const v = e.target.value; e.target.value = ''; invCodigo(v);
  setTimeout(() => { const n = $('#iv-q'); if (n && !$('#modal.on')) n.focus(); }, 30);
});

// ─── En la 🧹 Revisión: la bolsa estaba en el local ───────────
if (typeof pedLimpHTML === 'function') {
  const _pedLimpHTML = pedLimpHTML;
  pedLimpHTML = function (p) {
    const h = _pedLimpHTML.apply(this, arguments);
    return p && p.inventario ? h.replace('</div>', ` <span class="chip ok">📦 Estaba en el local (inventario ${fechaUY(p.inventario.fecha, 1)})</span></div>`) : h;
  };
}

// ─── Subpestaña en Despacho ───────────────────────────────────
inicioHTML = (function (orig) {
  return function () {
    const h = orig.apply(this, arguments);
    const tmp = document.createElement('div'); tmp.innerHTML = h;
    const bar = tmp.querySelector('.dsp-vistas'); if (!bar) return h;
    const todos = invTodos(), n = todos.filter(p => !invMarcado(p)).length;
    const b = document.createElement('button');
    b.className = 'b' + (UI.desp.vista === 'inventario' ? ' on' : '');
    b.dataset.act = 'despVista'; b.dataset.v = 'inventario'; b.innerHTML = `<b>${n}</b>📦 Inventario`;
    bar.appendChild(b);
    if (UI.desp.vista === 'inventario') { bar.querySelectorAll('.b').forEach(x => x.classList.toggle('on', x.dataset.v === 'inventario')); return bar.outerHTML + inventarioHTML(); }
    return tmp.innerHTML;
  };
})(inicioHTML);

// Link directo: …/index.html#inventario abre Despacho → 📦 Inventario
iniciarApp = (function (orig) {
  return function () {
    const r = orig.apply(this, arguments);
    if (location.hash === '#inventario') { UI.desp.vista = 'inventario'; setTab('despacho'); }
    return r;
  };
})(iniciarApp);
