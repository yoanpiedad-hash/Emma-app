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
   17/12 · CIERRE POR VIVO: "🔍 Cierre" abre primero la lista de vivos con algo pendiente (del más nuevo al más viejo).
     Cada vivo tiene su propio cierre: solo sus pedidos, su escaneo y su "Terminar". El id del cierre de un pedido es su liveId.
     Si a un pedido se le dio más plazo y vence, vuelve solo y su vivo reaparece en la lista.
     Escanear una bolsa de otro vivo avisa de qué vivo es y ofrece ir a ese cierre.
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
.ci-fil{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.ci-fil .b{padding:8px 4px;font-size:12.5px;white-space:normal;text-align:center}
.ci-fil .b.on{border-color:var(--ac);background:var(--ac2);color:var(--ac)}
.ci-h{font-weight:800;font-size:13px;letter-spacing:.4px;color:var(--ac);padding:10px 2px 2px;text-transform:uppercase}
`;
  document.head.appendChild(st);
})();
UI.cierre = { filtro: 'todos', vivo: null, pago: new Set(), pagoTs: 0, verRes: false };   // vivo: null = lista de vivos · liveId = cierre de ese vivo

// ─── Reglas ───────────────────────────────────────────────────
const HORA_CIERRE = CORTES.horaLiberar;   // 16:00 del día siguiente a la fecha de pago
const esPlazoLibre = p => !!(p.plazoLibre || (p.guardadoSinPagar && p.guardadoSinPagar.libre));
/** ¿Al vivo de este pedido ya se le venció el plazo de pago? (vivo: día siguiente a la fecha de pago, 16:00 · web: su hora) */
function vivoVencido(p) {
  if (webPendiente(p)) return webVencido(p);
  return limiteVencido(limitePagoNormal(p)) && !retiroHasta17(p); // 30/12: retiro avisado ese día → a las 17
}
/** 17/12: el cierre por vivo va desde el vivo del 8/12 (los anteriores siguen en 🧹 Revisión). */
const CIERRE_DESDE = '2026-12-08';
const vivoDelCierre = p => { const l = liveById(p.liveId); return l && !l.borrado && String(l.fecha || '') >= CIERRE_DESDE ? l : null; };
/** Guardado sin pagar con el plazo extra ya vencido (vuelve al cierre de su vivo aunque ya se haya resuelto). */
const gspVencido = p => p.estado === 'guardado' && !!p.guardadoSinPagar && !esPlazoLibre(p) && !pagado(p) && limiteVencido(p.guardadoSinPagar.hasta);
/** Categoría del pedido en el cierre de SU vivo, o null si no entra.
    17/12: entran TODOS los pedidos del vivo que no salieron (también guardados y con plazo), para escanear bolsa por bolsa.
    'sinpagar' · 'pago' · 'retiro' · 'guardado' (guardado pago) · 'plazo' (sin pagar con plazo vigente o libre) */
function cierreCat(p) {
  if (!p || p.borrado || !sinSalir(p) || !(p.prendas && p.prendas.length)) return null;
  if (!vivoDelCierre(p)) return null;
  if (gspVencido(p)) return 'sinpagar';
  if (!vivoVencido(p)) return null;
  if (p.cierreRes && p.cierreRes.id === cierreIdDe(p)) return null;     // ya tiene destino en el cierre de su vivo
  const pg = pagado(p);
  if (p.estado === 'guardado') return pg || !p.guardadoSinPagar ? 'guardado' : 'plazo';
  if (esPlazoLibre(p)) return 'plazo';
  if (pg) return 'pago';
  if (pagoAlRetirar(p) || (p.cadeteCobraTodo && !pg)) return 'retiro'; // 30/12: o le paga todo al cadete
  return 'sinpagar';
}
/** El último live (no ventas) cuya fecha de pago ya venció (16:00 del día siguiente). Queda por compatibilidad. */
function cierreLive() {
  const ls = DB.lives.filter(l => !l.borrado && l.tipo !== 'ventas' && l.fechaPagoISO && limiteVencido(sumarDias(l.fechaPagoISO, 1)))
    .sort((a, b) => String(a.fechaPagoISO).localeCompare(String(b.fechaPagoISO)) || String(a.fecha).localeCompare(String(b.fecha)));
  return ls[ls.length - 1] || null;
}
/** 17/12: cada pedido se cierra en el cierre de SU vivo. */
const cierreIdDe = p => (p && p.liveId) || 'manual';
/** Todos los pedidos con cierre pendiente, de todos los vivos (sin los que ya tienen destino elegido en el cierre de su vivo). */
function cierreTodos() {
  // Cada destino elegido deja la marca p.cierreRes con el id del vivo: con eso sale de la lista. Si el plazo nuevo vence, vuelve.
  return todosPedidos().map(p => ({ p, cat: cierreCat(p) })).filter(x => x.cat);
}
const fechaVivo = id => String((liveById(id) || {}).fecha || '');
/** Vivos con cierre pendiente, del más nuevo al más viejo: [{ id, l, items }]. */
function cierreVivos() {
  const m = new Map();
  cierreTodos().forEach(x => { const id = cierreIdDe(x.p); if (!m.has(id)) m.set(id, []); m.get(id).push(x); });
  return [...m].map(([id, items]) => ({ id, l: liveById(id) || null, items }))
    .sort((a, b) => fechaVivo(b.id).localeCompare(fechaVivo(a.id)) || String(b.id).localeCompare(String(a.id)));
}
/** Pedidos pendientes del vivo abierto. */
const cierreDelVivo = () => cierreTodos().filter(x => cierreIdDe(x.p) === UI.cierre.vivo);
function cierreLista() {
  const F = UI.cierre.filtro;
  return cierreDelVivo().filter(x => F === 'todos' || x.cat === F).sort((a, b) => a.p.num - b.p.num);
}
const cierreN = () => cierreTodos().length;
/** Escaneado en el cierre de su vivo (después del último destino: si el pedido volvió por plazo vencido, hay que escanearlo de nuevo). */
const escaneado = p => { const id = cierreIdDe(p); return !!(p.cierreEsc && p.cierreEsc.id === id && !(p.cierreRes && p.cierreRes.id === id && String(p.cierreRes.ts || '') >= String(p.cierreEsc.ts || ''))); };
const nomVivo = id => { const l = liveById(id); return l ? 'vivo del ' + fechaUY(l.fecha, 1) : (id === 'manual' ? 'pedidos sin vivo' : 'vivo ?'); };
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
const catTxt = { sinpagar: '<span class="chip pe">⏳ Sin pagar</span>', pago: '<span class="chip ok">✓ Pago sin salida</span>', retiro: '<span class="chip pe">💵 Paga al retirar o al cadete</span>', guardado: '<span class="chip ok">⏸️ Guardado pago</span>', plazo: '<span class="chip li">📅 Con plazo</span>' };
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
const SCAN_HTML = `<div class="ci-scan"><input id="ci-q" placeholder="🏷️ Escaneá o escribí el código" inputmode="numeric" autocomplete="off" enterkeyhint="go" data-inp="ciQ"><button class="b lg" data-act="ciCam" title="Escanear con la cámara" style="padding:12px 14px">📷</button></div>`;
/** 17/12: primera pantalla del cierre: los vivos con algo pendiente, del más nuevo al más viejo. */
function cierreVivosHTML() {
  const vs = cierreVivos(), tot = vs.reduce((s, v) => s + v.items.length, 0);
  let h = `<div class="card"><div class="card-t" style="margin-bottom:4px">🔍 Cierres por vivo <span class="bdg">${vs.length}</span></div>
    <div class="small muted mb">Entrá a un vivo y escaneá TODAS sus bolsas, una por una. Las que no aparecen probablemente ya salieron: revisalas y dales salida. Si le das más plazo a alguien y se vence, el vivo vuelve a aparecer acá. Los vivos de antes del 8/12 siguen en 🧹 Revisión.</div>
    ${SCAN_HTML}</div>`;
  if (!vs.length) h += `<div class="empty">No quedan vivos con pedidos sin destino 🎉</div>`;
  else h += `<div class="card">${vs.map(v => {
    const n = k => v.items.filter(x => x.cat === k).length, esc_ = v.items.filter(x => escaneado(x.p)).length;
    const l = v.l, cerr = l && l.cierre && l.cierre.cerrado, abierto = l && l.cierre && l.cierre.abierto;
    const det = [n('sinpagar') && `⏳ ${n('sinpagar')} sin pagar`, n('plazo') && `📅 ${n('plazo')} con plazo`, n('retiro') && `💵 ${n('retiro')} pagan al retirar o al cadete`, n('pago') && `✓ ${n('pago')} pagos sin salida`, n('guardado') && `⏸️ ${n('guardado')} guardados`].filter(Boolean).join(' · ');
    const est = cerr ? 'volvió a tener pendientes' : abierto ? 'cierre empezado' : 'sin empezar';
    return `<div class="ci-row" data-act="ciVivo" data-v="${esc(v.id)}">
      <div style="flex:1;min-width:0"><div class="nm">${l ? 'Vivo del ' + fechaUY(l.fecha, 1) : esc(nomVivo(v.id))}${l && l.nombre ? ' <span class="small muted">· ' + esc(l.nombre) + '</span>' : ''}</div>
        <div class="small muted">${det}${esc_ ? ` · 🏷️ ${esc_} escaneados` : ''} · ${est}</div></div>
      <b class="bdg">${v.items.length}</b><span class="muted">›</span></div>`;
  }).join('')}</div>`;
  if (tot) h += `<div class="small muted mb" style="text-align:center">${tot} pedido${tot > 1 ? 's' : ''} en ${vs.length} vivo${vs.length > 1 ? 's' : ''}</div>`;
  const lib = typeof liberadosRecientes === 'function' ? liberadosRecientes() : [];
  if (lib.length) h += `<div class="card"><div class="row" data-act="libRecTog" style="cursor:pointer"><span class="small muted">Liberados en los últimos 7 días (${lib.length})</span><span class="grow"></span><span class="muted">${UI.libRec ? '▲' : '▼'}</span></div>${UI.libRec ? lib.map(p => { const c = cliById(p.clienteId) || { nombre: '?' }; return `<div class="small" style="padding:3px 0">${fechaUY(p.fechas.liberado, 1)} · #${p.num} · ${nomAlias(c)} · ${fmt(calc(p).total)}</div>`; }).join('') : ''}</div>`;
  setTimeout(() => revisarComprobantes(false), 0);
  return h;
}
function cierreHTML() {
  const C = UI.cierre;
  if (!C.vivo) return cierreVivosHTML();
  const id = C.vivo, l = liveById(id), todos = cierreDelVivo(), lista = cierreLista();
  const esc_ = lista.filter(x => escaneado(x.p)), sin = lista.filter(x => !escaneado(x.p));
  const n = k => todos.filter(x => k === 'todos' || x.cat === k).length;
  const fil = [['sinpagar', 'Sin pagar'], ['plazo', 'Con plazo'], ['retiro', 'Pagan al recibir'], ['pago', 'Pagos sin salida'], ['guardado', 'Guardados'], ['todos', 'Todos']]
    .map(([k, t]) => `<button class="b${C.filtro === k ? ' on' : ''}" data-act="ciFiltro" data-f="${k}"><b>${n(k)}</b><br>${t}</button>`).join('');
  const res = todosPedidos().filter(p => p.liveId === id && p.cierreRes && p.cierreRes.id === id);
  const cerrado = l && l.cierre && l.cierre.cerrado;
  const venc = l && l.fechaPagoISO ? ` Plazo de pago: ${fechaUY(l.fechaPagoISO, 1)} (venció el ${fechaUY(sumarDias(l.fechaPagoISO, 1), 1)} a las ${HORA_CIERRE}:00).` : '';
  let h = `<div class="row mb"><button class="b sm" data-act="ciVivos">‹ Todos los vivos</button></div>
    <div class="card"><div class="card-t" style="margin-bottom:4px">🔍 Cierre del ${esc(nomVivo(id))}${l && l.nombre ? ' <span class="small muted">· ' + esc(l.nombre) + '</span>' : ''} <span class="bdg">${todos.length}</span></div>
    <div class="small muted mb">Escaneá todas las bolsas de este vivo, una por una, y elegí qué hacer con cada una.${venc}${cerrado ? ` <b>Cierre terminado el ${fechaUY(localISO(new Date(l.cierre.cerrado)), 1)} ${horaCorta(l.cierre.cerrado)}.</b>` : ''}</div>
    ${SCAN_HTML}
    <div class="ci-fil mt">${fil}</div></div>`;
  if (!lista.length) h += `<div class="empty">${todos.length ? 'Nada con este filtro' : 'No quedan pedidos sin destino en este vivo 🎉'}</div>`;
  if (esc_.length) h += `<div class="card"><div class="ci-h">Escaneados sin destino (${esc_.length})</div>${esc_.map(filaCierre).join('')}</div>`;
  if (sin.length) h += `<div class="card"><div class="ci-h" style="color:var(--pe)">Sin escanear (${sin.length})</div><div class="small muted">Cuando termines de escanear, lo que queda acá probablemente ya salió (o la bolsa está perdida o mal guardada). Tocá la fila, mirá el chat y dale salida.</div>${sin.map(filaCierre).join('')}</div>`;
  if (res.length) h += `<div class="card"><div class="row" data-act="ciVerRes" style="cursor:pointer"><span class="small muted">Resueltos en este cierre (${res.length})</span><span class="grow"></span><span class="muted">${C.verRes ? '▲' : '▼'}</span></div>${C.verRes ? res.sort((a, b) => (b.cierreRes.ts || '').localeCompare(a.cierreRes.ts || '')).map(p => `<div class="small" style="padding:3px 0">#${p.num} · ${esc((cliById(p.clienteId) || {}).nombre || '?')} · ${ACC_TXT[p.cierreRes.accion] || esc(p.cierreRes.accion)}</div>`).join('') : ''}</div>`;
  if (l) h += `<div class="row mt mb"><button class="b ok lg blk" data-act="ciTerminar">✅ Terminar el cierre de este vivo</button></div>`;
  setTimeout(() => revisarComprobantes(false), 0);
  return h;
}
const ACC_TXT = { enviar: '📦 Enviar', guardar: '⏸️ Guardado', liberar: '❌ Liberado', plazo: '📅 Más plazo', libre: '♾️ Plazo libre', sigue: '✓ Sigue con su plazo', salida: '🚚 Dar salida' };

// ─── Escanear ─────────────────────────────────────────────────
/** Lo que pasa al escanear una bolsa en el cierre. */
function cierreEscanear(p) {
  if (!p) { cierreSonido(false); return toast('❌ No hay ningún pedido con ese código', 4000); }
  const c = cliById(p.clienteId) || { nombre: '?' }, cat = cierreCat(p), id = cierreIdDe(p);
  if (!cat) {
    cierreSonido(false);
    let por = '';
    if (p.cierreRes && p.cierreRes.id === id) por = `ya se resolvió en este cierre (${(ACC_TXT[p.cierreRes.accion] || p.cierreRes.accion).replace(/^\S+\s/, '')})`;
    else if (p.estado === 'enviado') { const k = p.paqueteId && paqById(p.paqueteId); por = `ya salió${k ? ' por ' + { retiro: 'retiro', agencia: 'agencia', cadeteria: 'cadetería' }[k.tipo] : ''} el ${fechaUY(p.fechas.enviado, 1)}`; }
    else if (!esActivo(p.estado)) por = `está ${ESTADO_TXT[p.estado].toLowerCase()}${p.fechas && p.fechas[p.estado] ? ' desde el ' + fechaUY(p.fechas[p.estado], 1) : ''}`;
    else if (!vivoDelCierre(p)) por = liveById(p.liveId) ? 'es de un vivo anterior al 8/12: va por 🧹 Revisión' : 'no tiene vivo';
    else por = webPendiente(p) ? `todavía está en plazo (web, hasta ${horaWebTxt(p.web.pagarHasta)})` : `todavía está en plazo (vence el ${fechaUY(limitePagoNormal(p), 1)} a las ${HORA_CIERRE}:00)`;
    return showModal(`<h3>⚠️ #${p.num} ${esc(c.nombre)} no entra en ningún cierre</h3><p>El #${p.num} ${esc(por)}.</p><div class="row mt"><button class="b sm" data-act="despAbrir" data-cid="${c.id || ''}">Ver clienta</button><span class="grow"></span><button class="b pri" data-act="closeModal">OK</button></div>`);
  }
  // 17/12: desde la lista de vivos, la bolsa te lleva a su vivo. Dentro de otro vivo, avisa de cuál es.
  if (UI.cierre.vivo && UI.cierre.vivo !== id) {
    cierreSonido(false);
    return showModal(`<h3>⚠️ #${p.num} ${esc(c.nombre)} es de otro vivo</h3><p>Esta bolsa es del <b>${esc(nomVivo(id))}</b>, no del ${esc(nomVivo(UI.cierre.vivo))}. Apartala para ese cierre o andá ahora.</p><div class="row mt"><button class="b" data-act="ciIrVivo" data-v="${esc(id)}" data-id="${p.id}">Ir al cierre del ${esc(nomVivo(id))}</button><span class="grow"></span><button class="b pri" data-act="closeModal">OK</button></div>`);
  }
  if (!UI.cierre.vivo) { UI.cierre.vivo = id; UI.cierre.filtro = 'todos'; render(); }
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
  const btns = (pg
    ? `<button class="b ok" data-act="ciEnviar">📦 Enviar / armar paquete</button><button class="b" data-act="ciGuardar">⏸️ ${p.estado === 'guardado' ? 'Sigue guardado' : 'Guardar'} para el próximo vivo</button>`
    : `<button class="b dan" data-act="ciLiberar">❌ Liberar</button><button class="b" data-act="ciPlazo">📅 Más plazo</button>`)
    + (cat === 'plazo' ? `<button class="b ok" data-act="ciSigue" style="grid-column:1/-1">✓ Sigue con su plazo${p.guardadoSinPagar && !esPlazoLibre(p) ? ' (hasta el ' + fechaUY(p.guardadoSinPagar.hasta, 1) + ')' : ' libre'}</button>` : '');
  showModal(`<h3>#${p.num} · ${esc(c.nombre)}</h3>
    ${UI.cierre.ficha.esc ? '' : '<div class="av am mb"><span class="grow">Esta bolsa no se escaneó: confirmá que la tenés (o que ya no está) antes de elegir.</span></div>'}
    ${comp ? '<div class="alert li">💬 <b>Esta clienta mandó un comprobante o tiene un pago en revisión.</b> Revisalo antes de liberar.</div>' : ''}
    ${av ? `<div class="alert" style="background:#fff3bf;border:1px solid #e0b400;color:#5a4300;font-weight:700">📌 ${esc(av)}</div>` : ''}
    <div class="small muted">${esc(l.nombre)} · código <span class="mono">${esc(p.codigo || '')}</span> · ${cat ? catTxt[cat] : ''}</div>
    <div class="mt">${prendas || '<span class="muted">sin prendas</span>'}</div>
    <div class="row mt"><span class="grow"><b>${pagoTxt}</b> · ${ENTREGA_TXT[ent] || ent}</span><b class="mono" style="font-size:18px">${fmt(t.total)}</b></div>
    ${p.notas ? `<div class="mb-nota">${esc(p.notas)}</div>` : ''}
    ${otros.length ? `<div class="small mt" style="color:var(--pe)">🔗 También tiene en el cierre: ${otros.map(x => '#' + x.num + (x.liveId !== p.liveId ? ' (' + esc(nomVivo(cierreIdDe(x))) + ')' : '')).join(' · ')}</div>` : ''}
    <div class="ci-dest mt">${btns}</div>
    <div class="row mt">${c.tel ? `<button class="b sm" data-act="waCli" data-cid="${c.id}">💬 Chat</button>` : ''}<button class="b sm" data-act="ciSalida" title="Si ya se lo llevó o ya salió y quedó sin marcar">🚚 Dar salida</button>${!pg ? `<button class="b sm" data-act="ciPago" title="Abre la clienta en Despacho para marcar el pago">💸 Marcar pago</button>` : ''}<span class="grow"></span><button class="b gh" data-act="closeModal">Cerrar</button></div>`);
}
const fichaP = () => UI.cierre.ficha && pedById(UI.cierre.ficha.id);
/** Antes de resolver una bolsa sin escanear, una confirmación. */
function okSinEscanear(p, txt) { return UI.cierre.ficha.esc || confirm(`El #${p.num} no se escaneó.\n\n¿${txt} igual?`); }
function resolver(p, accion) {
  const id = cierreIdDe(p);
  p.cierreRes = { id, accion, ts: ahoraISO(), por: quien() };
  if (!p.cierreEsc || p.cierreEsc.id !== id) p.cierreEsc = { id, ts: p.cierreRes.ts, por: quien(), sinEscanear: !UI.cierre.ficha.esc };
  const l = liveById(p.liveId); if (l && (!l.cierre || !l.cierre.abierto)) l.cierre = Object.assign({}, l.cierre || {}, { abierto: ahoraISO() });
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
  ciSigue: () => { const p = fichaP(); if (!p || !okSinEscanear(p, 'Dejarlo con su plazo')) return; resolver(p, 'sigue'); closeModal(); toast(`✓ #${p.num} sigue con su plazo`); render(); focoCierre(); },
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
    const id = UI.cierre.vivo, res = todosPedidos().filter(p => p.liveId === id && p.cierreRes && p.cierreRes.id === id), quedan = cierreDelVivo();
    const n = a => res.filter(p => p.cierreRes.accion === a).length;
    const r = { enviar: n('enviar') + n('salida'), guardar: n('guardar'), liberar: n('liberar'), plazo: n('plazo') + n('libre') + n('sigue'), sinEscanear: quedan.filter(x => !escaneado(x.p)).length, sinDestino: quedan.filter(x => escaneado(x.p)).length };
    UI.cierre.resumen = r;
    const lista = (xs) => xs.map(x => `#${x.p.num} ${esc((cliById(x.p.clienteId) || {}).nombre || '?')}`).join(' · ');
    showModal(`<h3>✅ Terminar el cierre del ${esc(nomVivo(id))}</h3>
      <div class="grid2"><div>📦 Enviados / salida: <b>${r.enviar}</b></div><div>⏸️ Guardados: <b>${r.guardar}</b></div><div>❌ Liberados: <b>${r.liberar}</b></div><div>📅 Más plazo: <b>${r.plazo}</b></div></div>
      ${quedan.length ? `<div class="alert pe mt">Quedan ${quedan.length} sin resolver: este vivo sigue en la lista de cierres hasta que se resuelvan.</div>
        ${r.sinDestino ? `<div class="small mt"><b>Escaneados sin destino (${r.sinDestino}):</b> ${lista(quedan.filter(x => escaneado(x.p)))}</div>` : ''}
        ${r.sinEscanear ? `<div class="small mt"><b>Sin escanear (${r.sinEscanear}):</b> ${lista(quedan.filter(x => !escaneado(x.p)))}</div>` : ''}` : '<div class="alert ok mt">No quedó nada sin resolver 🎉</div>'}
      <div class="row mt"><button class="b ok" data-act="ciTerminarOk">✓ Terminar</button><button class="b gh" data-act="closeModal">Seguir</button></div>`);
  },
  ciTerminarOk: () => {
    const l = liveById(UI.cierre.vivo); closeModal();
    if (!l) return toast('No encontré ese vivo');
    l.cierre = Object.assign({}, l.cierre || {}, { cerrado: ahoraISO(), por: quien(), resumen: UI.cierre.resumen || null });
    saveLives(); toast(`✅ Cierre del ${nomVivo(l.id)} terminado`);
    if (!cierreDelVivo().length) UI.cierre.vivo = null;   // vuelve a la lista de vivos
    render();
  },
  verLiberar: () => { UI.desp.vista = 'cierre'; UI.cierre.vivo = null; cerrarClientaDesp(); ACT.tab({ t: 'despacho' }); },
  verCierre: () => { UI.desp.vista = 'cierre'; UI.cierre.vivo = null; cerrarClientaDesp(); ACT.tab({ t: 'despacho' }); },
  ciVivo: d => { UI.cierre.vivo = d.v; UI.cierre.filtro = 'todos'; UI.cierre.verRes = false; render(); window.scrollTo(0, 0); focoCierre(); },
  ciVivos: () => { UI.cierre.vivo = null; render(); window.scrollTo(0, 0); focoCierre(); },
  ciIrVivo: d => { closeModal(); UI.cierre.vivo = d.v; UI.cierre.filtro = 'todos'; render(); const p = pedById(d.id); if (p) cierreEscanear(p); }
});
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
      // 17/12: un cartel con todos los vivos que tienen cierre pendiente (del más nuevo al más viejo)
      const vs = cierreVivos(), n = vs.reduce((s, v) => s + v.items.length, 0);
      if (vs.length) {
        const fs = vs.slice(0, 4).map(v => v.l ? fechaUY(v.l.fecha, 1) : 'sin vivo').join(', ') + (vs.length > 4 ? '…' : '');
        const txt = vs.length === 1 ? `🔍 Cierre pendiente del ${nomVivo(vs[0].id)} · ${n} pedido${n > 1 ? 's' : ''}` : `🔍 ${vs.length} vivos con cierre pendiente (${fs}) · ${n} pedidos`;
        h = `<div class="mb-av pri"><span class="grow">${esc(txt)}</span><button class="b sm" data-act="verCierre">Abrir</button></div>` + h;
      }
    } catch (e) { console.warn(e); }
    return h;
  };
})(avisosMabelHTML);
pintarAvisosMabel();
// 08/12: el cartel de Mabel caída (mabel.js) va siempre primero en los avisos, antes del cierre y los recordatorios.
if (typeof apiCaidaHTML === 'function') { const _avApi = avisosMabelHTML; avisosMabelHTML = function () { const r = apiCaidaHTML(false); const h = _avApi(); return r ? r + h.replace(r, '') : h; }; }
