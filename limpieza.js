'use strict';
/* ══════════════════════════════════════════════════════════════
   EMMA · REVISIÓN DE PENDIENTES VIEJOS (modo limpieza · 10/12)
   Subpestaña "🧹 Revisión" de Despacho. Para limpiar a mano los pedidos de vivos anteriores al 8/12 (los del 8 y 9/12 van por el Cierre)
   que siguen pendientes, listos, guardados o en retiro (muchos ya salieron sin marcarse).
   - Agrupados por clienta, de la más vieja a la más nueva. Barra "Revisados N de M".
   - 💡 Lo que dice el chat: la función limpieza-chat lee la charla UNA vez y propone "probable: ya salió" /
     "probable: no vino" con la frase y la fecha. Se guarda en el pedido: p.limpiezaChat = { veredicto, frase, fecha, ts }.
   - Botones (no preguntan por pago ni stock, y NO mueven stock):
       ✅ Ya salió → estado enviado, sin pago. No cuenta en Cobrado, Ganancia, "Salió sin cobrar" ni recordatorios.
       🔓 Liberar → estado liberado, sin mensaje a la clienta (p.libError.limpieza: Mabel no avisa), sin marca 💳, sin deuda.
       ⏳ Sigue pendiente → queda igual (cuenta como revisado).
       Guardados pagos: sección aparte al final (del más viejo al más nuevo, con los días guardado):
       ✅ Ya salió o 📅 Guardado para el próximo vivo (queda igual, cuenta como revisado).
       "Todo lo de esta clienta salió" (un lote) y ↩️ Deshacer el último (lo mío; vuelve el pedido tal cual estaba).
   - Registro en cada pedido: p.limpieza = { accion, ts, por, lote, antes } y p.limpiezaLog [{ accion, ts, por }].
     Dos celulares a la vez no se pisan: cada decisión vive en su pedido.
   Se carga después de cierre.js.
   ══════════════════════════════════════════════════════════════ */
(() => {
  const st = document.createElement('style');
  st.textContent = `
.lp-bar{height:10px;border-radius:6px;background:var(--s3);overflow:hidden;margin:6px 0 2px}
.lp-bar>div{height:100%;background:var(--ok)}
.lp-cli{padding:10px 12px}
.lp-ped{border-top:1px solid var(--bd);padding:9px 0 6px}
.lp-ped.hecho{opacity:.62}
.lp-chat{font-size:12.5px;border-radius:8px;padding:6px 8px;margin-top:6px;background:var(--s2)}
.lp-chat.salio{background:var(--ok2)}.lp-chat.no_vino{background:var(--pe2)}
.lp-btns{display:flex;gap:6px;flex-wrap:wrap;margin-top:7px}
.lp-btns .b{flex:1;min-width:96px;padding:10px 6px;white-space:normal}
.lp-fil{display:flex;gap:6px;flex-wrap:wrap}
.lp-fil .b.on{border-color:var(--ac);background:var(--ac2);color:var(--ac)}
`;
  document.head.appendChild(st);
})();
UI.limp = { ver: 'pend', chat: 'todos', q: '', leyendo: false, verReg: false, auto: null };

const LIMP_CORTE = '2026-12-08';   // vivos anteriores al 8/12: los del 8 y 9/12 se resuelven por el Cierre
const quienLimp = () => (typeof NUBE !== 'undefined' && NUBE.user && (NUBE.user.email || NUBE.user.id)) || '';
const LIMP_TXT = { salio: '✅ Ya salió', liberar: '🔓 Liberado', sigue: '⏳ Sigue pendiente', guardado: '📅 Guardado para el próximo vivo', deshacer: '↩️ Deshecho' };
const CHAT_TXT = { salio: 'probable: ya salió', no_vino: 'probable: no vino', no_se: 'el chat no alcanza para decidir', sin_chat: 'no hay chat con esta clienta' };

/** ¿Entra en la revisión? Vivo anterior al 8/12 (no ventas), no cambio, y sigue sin salir (o ya se revisó acá). */
function limpEntra(p) {
  if (!p || p.borrado || p.cambio) return false;
  const l = liveById(p.liveId);
  if (!l || l.borrado || l.tipo === 'ventas' || !(String(l.fecha || '') < LIMP_CORTE)) return false;
  return !!p.limpieza || sinSalir(p);
}
const limpTodos = () => todosPedidos().filter(limpEntra);
const limpRevisado = p => !!p.limpieza;
/** Guardado y pago (antes de revisarlo): va en la sección aparte del final. */
const esGuarPago = p => (p.limpieza ? p.limpieza.antes.estado : p.estado) === 'guardado' && !!(p.pago || pagado(p));
const diasGuardado = p => { const f = (p.fechas && p.fechas.guardado) || (liveById(p.liveId) || {}).fecha; return f ? Math.max(0, Math.round((Date.parse(hoyISO()) - Date.parse(String(f).slice(0, 10))) / 864e5)) : null; };
const fGuardado = p => String((p.fechas && p.fechas.guardado) || (liveById(p.liveId) || {}).fecha || '');
const tienePago = p => pagado(p) || (typeof parcialP === 'function' && parcialP(p) > 0);
/** Agrupa por clienta; la clienta con el vivo más viejo primero. */
function limpGrupos(ps) {
  const m = new Map();
  ps.forEach(p => { const k = p.clienteId || '?'; if (!m.has(k)) m.set(k, []); m.get(k).push(p); });
  const fv = p => String((liveById(p.liveId) || {}).fecha || '');
  const gs = [...m.entries()].map(([cid, xs]) => ({ cid, ps: xs.sort((a, b) => fv(a).localeCompare(fv(b)) || a.num - b.num) }));
  return gs.sort((a, b) => fv(a.ps[0]).localeCompare(fv(b.ps[0])) || String((cliById(a.cid) || {}).nombre || '').localeCompare(String((cliById(b.cid) || {}).nombre || '')));
}

// ─── Acciones ─────────────────────────────────────────────────
const CAMPOS_ANTES = ['guardadoSinPagar', 'plazoLibre', 'deudaSaldada', 'libError', 'esperaPedido'];
/** Aplica una decisión SIN mover stock ni saldo (no usa setEstado). */
function limpAplicar(p, accion, lote, motivo) {
  const ts = ahoraISO(), por = quienLimp(), hoy = hoyISO();
  const antes = { estado: p.estado, fechas: Object.assign({}, p.fechas || {}) };
  CAMPOS_ANTES.forEach(k => { if (p[k] !== undefined) antes[k] = JSON.parse(JSON.stringify(p[k])); });
  p.fechas = p.fechas || {};
  if (accion === 'salio') {
    // Fecha de salida = la del vivo (o la de listo): no se sabe cuándo salió, y "hoy" haría que Mabel lo tome como recién enviado.
    p.estado = 'enviado'; p.fechas.enviado = p.fechas.listo || (liveById(p.liveId) || {}).fecha || hoy;
    delete p.guardadoSinPagar; delete p.esperaPedido;
  } else if (accion === 'liberar') {
    p.estado = 'liberado'; p.fechas.liberado = hoy;
    p.deudaSaldada = true;                                  // no queda como deuda en la ficha
    p.libError = { ts, por, limpieza: true };               // Mabel no le avisa y no cuenta para la marca 💳
    delete p.guardadoSinPagar; delete p.esperaPedido;
  }
  p.limpieza = { accion, ts, por, lote: lote || ts, antes };
  if (motivo) p.limpieza.auto = motivo;                     // cierre automático: sin_datos | chat_salio | no_contesto | chat_no_vino
  p.limpiezaLog = (p.limpiezaLog || []).concat(motivo ? { accion, ts, por, auto: motivo } : { accion, ts, por });
}
/** Vuelve el pedido a como estaba antes de la decisión. Si alguien lo cambió después, no lo toca. */
function limpRevertir(p) {
  const L = p.limpieza; if (!L || !L.antes) return false;
  const esperado = L.accion === 'salio' ? 'enviado' : L.accion === 'liberar' ? 'liberado' : L.antes.estado;
  if (p.estado !== esperado) return false;
  p.estado = L.antes.estado; p.fechas = Object.assign({}, L.antes.fechas || {});
  CAMPOS_ANTES.forEach(k => { if (L.antes[k] === undefined) delete p[k]; else p[k] = L.antes[k]; });
  p.limpiezaLog = (p.limpiezaLog || []).concat({ accion: 'deshacer', de: L.accion, ts: ahoraISO(), por: quienLimp() });
  delete p.limpieza;
  return true;
}
/** Mi última decisión (un lote puede ser varios pedidos). */
function limpUltima() {
  const yo = quienLimp(), mias = limpTodos().filter(p => p.limpieza && p.limpieza.por === yo);
  if (!mias.length) return null;
  const ult = mias.reduce((a, b) => (String(b.limpieza.ts) > String(a.limpieza.ts) ? b : a));
  return mias.filter(p => p.limpieza.lote === ult.limpieza.lote);
}

// ─── 💡 Lo que dice el chat ───────────────────────────────────
function itemChat(cid, ps) {
  const c = cliById(cid) || {};
  return { tel: c.tel || '', pedidos: ps.map(p => { const l = liveById(p.liveId) || {}; return { id: p.id, num: p.num, vivo: l.fecha || '', estado: ESTADO_TXT[p.estado] || p.estado, entrega: entregaEf(p), total: calc(p).total, prendas: (p.prendas || []).map(x => (x.nombre || x.desc || '') + (x.qty > 1 ? ' ×' + x.qty : '')) }; }) };
}
/** Lee los chats que falten (solo pedidos sin revisar y sin lectura guardada). De a 3 clientas por llamada. */
async function limpLeerChats(cids) {
  if (UI.limp.leyendo) return;
  if (typeof NUBE === 'undefined' || !NUBE.sb) return toast('Sin conexión con la base');
  const falta = limpGrupos(limpTodos().filter(p => !limpRevisado(p) && !p.limpiezaChat)).filter(g => !cids || cids.includes(g.cid));
  if (!falta.length) return toast('Ya están todos leídos');
  UI.limp.leyendo = { hechas: 0, total: falta.length, err: 0 }; render();
  try {
    for (let i = 0; i < falta.length && UI.limp.leyendo; i += 3) {
      const tanda = falta.slice(i, i + 3);
      try {
        const { data, error } = await NUBE.sb.functions.invoke('limpieza-chat', { body: { items: tanda.map(g => itemChat(g.cid, g.ps)) } });
        if (error || !data || !data.ok) throw new Error((data && data.error) || (error && error.message) || 'sin respuesta');
        const ts = ahoraISO();
        (data.res || []).forEach(r => { const p = pedById(r.id); if (p && !p.limpiezaChat) p.limpiezaChat = { veredicto: r.veredicto, frase: r.frase || '', fecha: r.fecha || '', ts }; });
        UI.limp.leyendo.err += (data.errores || []).length;
        saveLives();
      } catch (e) { console.warn('limpieza-chat', e); UI.limp.leyendo.err += tanda.length; }
      if (UI.limp.leyendo) UI.limp.leyendo.hechas = Math.min(falta.length, i + 3);
      if (UI.desp && UI.desp.vista === 'limpieza') render();
    }
  } finally {
    const r = UI.limp.leyendo; UI.limp.leyendo = false;
    if (r) toast(r.err ? `💡 Chats leídos, con ${r.err} que no se pudieron leer (probá de nuevo)` : '💡 Chats leídos', 4000);
    render();
  }
}


// ─── 🤖 Cerrar los casos obvios (11/12) ───────────────────────
// Solo vivos hasta AUTO_HASTA inclusive, sin revisar, sin ningún pago (ni parcial) y no guardados pagos:
//   1. sin teléfono o sin ningún mensaje en el chat → ✅ Ya salió · "sin datos"
//   2. lectura del chat "probable: ya salió"        → ✅ Ya salió
//   3. nunca escribió desde el día del vivo, o lectura "probable: no vino" → 🔓 Liberar
// Lo demás queda en la lista. Se aplica como UN lote (↩️ Deshacer lo vuelve entero).
const AUTO_HASTA = '2026-11-30';
const AUTO_TXT = { sin_datos: 'sin datos (no hay chat)', chat_salio: 'el chat dice que salió', no_contesto: 'nunca contestó desde el pedido', chat_no_vino: 'el chat dice que no vino' };
const k8 = t => String(t || '').replace(/\D/g, '').slice(-8);
const autoCands = () => limpTodos().filter(p => !limpRevisado(p) && !tienePago(p) && !esGuarPago(p) && String((liveById(p.liveId) || {}).fecha || '') <= AUTO_HASTA);
/** Para cada teléfono: ¿tiene algún mensaje? ¿escribió ella desde el día del vivo? (lee mabel_mensajes, solo lectura) */
async function autoChats(ps) {
  const porTel = new Map();
  ps.forEach(p => { const k = k8((cliById(p.clienteId) || {}).tel); if (k.length < 8) return; const f = String((liveById(p.liveId) || {}).fecha || ''); if (!porTel.has(k) || f < porTel.get(k)) porTel.set(k, f); });
  const res = new Map(), ks = [...porTel.keys()];
  for (let i = 0; i < ks.length; i += 6) {
    await Promise.all(ks.slice(i, i + 6).map(async k => {
      const a = await NUBE.sb.from('mabel_mensajes').select('id').eq('tel_key', k).limit(1);
      if (a.error) throw a.error;
      res.set(k, { hay: (a.data || []).length > 0, desde: {} });
    }));
  }
  // "escribió desde el vivo": por pedido (cada vivo tiene su fecha)
  const pares = new Map();
  ps.forEach(p => { const k = k8((cliById(p.clienteId) || {}).tel); const f = String((liveById(p.liveId) || {}).fecha || ''); if (res.get(k) && res.get(k).hay) pares.set(k + '|' + f, { k, f }); });
  const ls = [...pares.values()];
  for (let i = 0; i < ls.length; i += 6) {
    await Promise.all(ls.slice(i, i + 6).map(async ({ k, f }) => {
      const b = await NUBE.sb.from('mabel_mensajes').select('id').eq('tel_key', k).eq('direccion', 'in').gte('creado', f + 'T03:00:00Z').limit(1);
      if (b.error) throw b.error;
      res.get(k).desde[f] = (b.data || []).length > 0;
    }));
  }
  return res;
}
function autoClasificar(ps, chats) {
  const out = { sin_datos: [], chat_salio: [], no_contesto: [], chat_no_vino: [], queda: [] };
  ps.forEach(p => {
    const k = k8((cliById(p.clienteId) || {}).tel), f = String((liveById(p.liveId) || {}).fecha || ''), c = chats.get(k), v = p.limpiezaChat && p.limpiezaChat.veredicto;
    if (k.length < 8 || !c || !c.hay) out.sin_datos.push(p);
    else if (v === 'salio') out.chat_salio.push(p);
    else if (!c.desde[f]) out.no_contesto.push(p);
    else if (v === 'no_vino') out.chat_no_vino.push(p);
    else out.queda.push(p);
  });
  return out;
}
const AUTO_ACC = { sin_datos: 'salio', chat_salio: 'salio', no_contesto: 'liberar', chat_no_vino: 'liberar' };
function autoHTML() {
  const A = UI.limp.auto;
  if (!A) return `<div class="row mt"><button class="b blk" data-act="limpAuto">🤖 Cerrar los casos obvios (vivos hasta el 30/11)</button></div>`;
  if (A.cargando) return '<div class="small mt">🤖 Mirando los chats…</div>';
  if (A.error) return `<div class="small mt" style="color:var(--dan)">🤖 No se pudo: ${esc(A.error)}</div><div class="row mt"><button class="b sm" data-act="limpAutoNo">Cerrar</button></div>`;
  const G = A.g, n = G.sin_datos.length + G.chat_salio.length + G.no_contesto.length + G.chat_no_vino.length;
  const fila = p => { const l = liveById(p.liveId) || {}, c = cliById(p.clienteId) || {}, x = p.limpiezaChat;
    return `<div class="small" style="padding:2px 0">#${p.num} · ${esc(c.nombre || '?')} · vivo ${esc(fechaUY(l.fecha || '', 1))}${x && x.frase ? ` · <span class="muted">«${esc(x.frase)}»${x.fecha ? ' (' + esc(x.fecha) + ')' : ''}</span>` : ''}</div>`; };
  const sec = (t, xs) => `<div class="mt"><b>${t} (${xs.length})</b>${xs.map(fila).join('')}</div>`;
  return `<div class="card" style="background:var(--s2);margin-top:8px"><div class="card-t">🤖 Casos obvios · vivos hasta el 30/11</div>
    <div class="small muted">Sin pago y sin revisar. Los pedidos con pago y los guardados pagos no se tocan. No crea pagos, no toca el stock y la clienta no recibe mensajes.</div>
    ${sec('✅ Ya salió · sin datos (sin teléfono o sin chat)', G.sin_datos)}
    ${sec('✅ Ya salió · el chat dice que salió', G.chat_salio)}
    ${sec('🔓 Liberar · nunca contestó desde el pedido', G.no_contesto)}
    ${sec('🔓 Liberar · el chat dice que no vino', G.chat_no_vino)}
    <div class="small mt muted">Quedan en la lista para revisar a mano: ${G.queda.length}${A.sinLeer ? ` · ⚠️ ${A.sinLeer} con el chat todavía sin leer (quedan en la lista salvo que no tengan chat o nunca hayan contestado)` : ''}</div>
    <div class="row mt" style="gap:6px">${n ? `<button class="b ok" data-act="limpAutoSi">Aplicar a ${n} pedidos (un solo lote)</button>` : ''}<button class="b" data-act="limpAutoNo">Cancelar</button></div></div>`;
}

// ─── Pantalla ─────────────────────────────────────────────────
function chatHTML(p) {
  const x = p.limpiezaChat;
  if (!x) return '<div class="lp-chat muted">💡 Chat sin leer</div>';
  const cls = ['salio', 'no_vino'].includes(x.veredicto) ? x.veredicto : '';
  return `<div class="lp-chat ${cls}">💡 <b>${esc(CHAT_TXT[x.veredicto] || x.veredicto)}</b>${x.frase ? ` · «${esc(x.frase)}»` : ''}${x.fecha ? ` <span class="muted">(${esc(x.fecha)})</span>` : ''}</div>`;
}
function pedLimpHTML(p) {
  const l = liveById(p.liveId) || { nombre: '?' }, t = calc(p), ent = entregaEf(p), L = p.limpieza;
  const prendas = (p.prendas || []).map(x => esc(x.nombre || x.desc || '') + (x.qty > 1 ? ' ×' + x.qty : '')).join(' · ');
  const pago = p.pago ? '<span class="chip ok">✓ Pago</span>' : (typeof parcialP === 'function' && parcialP(p) > 0) ? `<span class="chip pe">💸 Pagó ${fmt(parcialP(p))}</span>` : '<span class="chip pe">Sin pagar</span>';
  const est = `<span class="chip">${esc((L ? ESTADO_TXT[L.antes.estado] : ESTADO_TXT[p.estado]) || p.estado)}</span>`;
  let btns;
  if (L) btns = `<div class="small mt"><b>${LIMP_TXT[L.accion] || esc(L.accion)}</b>${L.auto ? ` · 🤖 ${esc(AUTO_TXT[L.auto] || L.auto)}` : ''} <span class="muted">· ${esc(String(L.por || '').split('@')[0])} · ${fechaUY(localISO(new Date(L.ts)), 1)} ${horaCorta(L.ts)}</span></div>`;
  else if (esGuarPago(p)) btns = `<div class="lp-btns"><button class="b ok" data-act="limpSalio" data-id="${p.id}">✅ Ya salió</button><button class="b" data-act="limpGuardado" data-id="${p.id}">📅 Guardado para el próximo vivo</button></div>`;
  else btns = `<div class="lp-btns"><button class="b ok" data-act="limpSalio" data-id="${p.id}">✅ Ya salió</button>${tienePago(p) ? '' : `<button class="b dan" data-act="limpLiberar" data-id="${p.id}">🔓 Liberar</button>`}<button class="b" data-act="limpSigue" data-id="${p.id}">⏳ Sigue pendiente</button></div>${tienePago(p) ? '<div class="small muted mt">Tiene pago: desde acá no se libera.</div>' : ''}`;
  return `<div class="lp-ped${L ? ' hecho' : ''}">
    <div class="row" style="gap:6px"><span class="num">#${p.num}</span><span class="grow small">${esc(l.nombre)} · ${est} ${pago} ${ent !== 'sin_definir' ? ENTREGA_TXT[ent] : '<span class="chip li">sin entrega</span>'}</span><b class="mono">${fmt(t.total)}</b></div>
    <div class="small mt">${prendas || '<span class="muted">sin prendas</span>'}</div>
    ${chatHTML(p)}${btns}</div>`;
}
function guarLimpHTML(p) {
  const c = cliById(p.clienteId) || { nombre: '?' }, d = diasGuardado(p);
  return `<div class="card lp-cli">
    <div class="row" style="gap:6px"><span class="grow"><b>${nomAlias(c)}</b>${c.tel ? ` <span class="small muted">${esc(c.tel)}</span>` : ''}</span>
      ${d !== null ? `<span class="chip gu">📦 guardado hace ${d} día${d === 1 ? '' : 's'}</span>` : ''}${c.tel ? `<button class="b sm" data-act="waCli" data-cid="${c.id}" title="Abrir el chat">💬</button>` : ''}</div>
    ${pedLimpHTML(p)}</div>`;
}
function cliLimpHTML(g) {
  const c = cliById(g.cid) || { nombre: '?' }, pend = g.ps.filter(p => !limpRevisado(p));
  return `<div class="card lp-cli">
    <div class="row" style="gap:6px"><span class="grow"><b>${nomAlias(c)}</b>${c.tel ? ` <span class="small muted">${esc(c.tel)}</span>` : ''}</span>
      ${c.tel ? `<button class="b sm" data-act="waCli" data-cid="${c.id}" title="Abrir el chat">💬</button>` : ''}
      ${pend.some(p => !p.limpiezaChat) ? `<button class="b sm" data-act="limpLeerCli" data-cid="${esc(g.cid)}"${UI.limp.leyendo ? ' disabled' : ''}>💡 Leer chat</button>` : ''}</div>
    ${g.ps.map(pedLimpHTML).join('')}
    ${pend.length > 1 ? `<div class="row mt"><button class="b ok blk" data-act="limpTodoSalio" data-cid="${esc(g.cid)}">✅ Todo lo de esta clienta salió (${pend.length})</button></div>` : ''}</div>`;
}
function limpiezaHTML() {
  const U = UI.limp, todos = limpTodos(), M = todos.length, N = todos.filter(limpRevisado).length;
  const q = String(U.q || '').trim().toLowerCase();
  let ps = todos.filter(p => U.ver === 'todos' || (U.ver === 'pend' ? !limpRevisado(p) : limpRevisado(p)));
  if (U.chat !== 'todos') ps = ps.filter(p => U.chat === 'sin' ? !p.limpiezaChat : p.limpiezaChat && p.limpiezaChat.veredicto === U.chat);
  if (q) ps = ps.filter(p => { const c = cliById(p.clienteId) || {}; return String(c.nombre || '').toLowerCase().includes(q) || String(c.tel || '').includes(q) || String(p.num) === q.replace('#', ''); });
  const guar = ps.filter(esGuarPago).sort((a, b) => fGuardado(a).localeCompare(fGuardado(b)) || a.num - b.num);
  ps = ps.filter(p => !esGuarPago(p));
  const gs = limpGrupos(ps), sinLeer = todos.filter(p => !limpRevisado(p) && !p.limpiezaChat).length;
  const nCli = new Set(todos.map(p => p.clienteId)).size, ult = limpUltima();
  const bt = (k, v, t) => `<button class="b sm${U[k] === v ? ' on' : ''}" data-act="limpFil" data-k="${k}" data-v="${v}">${t}</button>`;
  const cv = v => todos.filter(p => !limpRevisado(p) && p.limpiezaChat && p.limpiezaChat.veredicto === v).length;
  const L = U.leyendo;
  let h = `<div class="card"><div class="card-t" style="margin-bottom:2px">🧹 Revisión de pendientes</div>
    <div class="small muted">Pedidos de vivos anteriores al 8/12 que siguen pendientes, listos, guardados o en retiro (${M} pedidos · ${nCli} clientas). Lo que marques acá <b>no crea pagos ni toca el stock</b>, y la clienta no recibe mensajes.</div>
    <div class="lp-bar"><div style="width:${M ? Math.round(N / M * 100) : 0}%"></div></div>
    <div class="row small"><b>Revisados ${N} de ${M}</b><span class="grow"></span>${ult ? `<button class="b sm" data-act="limpDeshacer">↩️ Deshacer el último</button>` : ''}</div>
    <div class="row mt">${L ? `<span class="grow small">💡 Leyendo chats… ${L.hechas} de ${L.total} clientas</span><button class="b sm" data-act="limpParar">Parar</button>`
      : sinLeer ? `<button class="b blk" data-act="limpLeer">💡 Leer los chats (${sinLeer} pedidos sin leer)</button>` : '<span class="small muted">💡 Todos los chats leídos</span>'}</div>
    ${autoHTML()}
    <div class="lp-fil mt">${bt('ver', 'pend', `Por revisar (${M - N})`)}${bt('ver', 'hechos', `Revisados (${N})`)}${bt('ver', 'todos', 'Todos')}</div>
    <div class="lp-fil mt">${bt('chat', 'todos', 'Todos')}${bt('chat', 'salio', `💡 Probable salió (${cv('salio')})`)}${bt('chat', 'no_vino', `💡 Probable no vino (${cv('no_vino')})`)}${bt('chat', 'no_se', `No se sabe (${cv('no_se') + cv('sin_chat')})`)}${bt('chat', 'sin', `Sin leer (${sinLeer})`)}</div>
    <div class="row mt"><input id="lp-q" placeholder="🔎 Buscar clienta, teléfono o #pedido" value="${esc(U.q || '')}" data-inp="limpQ" autocomplete="off" style="flex:1"></div></div>`;
  if (!M) h += '<div class="empty">No hay pedidos viejos para revisar 🎉</div>';
  else if (!gs.length && !guar.length) h += `<div class="empty">${U.ver === 'pend' && N === M ? '¡Listo! Revisaste todo 🎉' : 'Nada con este filtro'}</div>`;
  h += gs.slice(0, 60).map(cliLimpHTML).join('');
  if (gs.length > 60) h += `<div class="small muted mb">Se muestran 60 clientas de ${gs.length}: resolvé estas o usá el buscador.</div>`;
  if (guar.length) h += `<div class="ci-h" style="margin-top:8px">📦 Guardados pagos (${guar.length})</div><div class="small muted mb">Ya están pagos. Del más viejo al más nuevo: si ya salió, marcalo; si sigue esperando el próximo vivo, tocá 📅.</div>` + guar.slice(0, 80).map(guarLimpHTML).join('') + (guar.length > 80 ? `<div class="small muted mb">Se muestran 80 de ${guar.length}.</div>` : '');
  // Registro: todo lo hecho acá (quién, cuándo, qué)
  const reg = todos.flatMap(p => (p.limpiezaLog || []).map(e => ({ p, e }))).sort((a, b) => String(b.e.ts).localeCompare(String(a.e.ts)));
  if (reg.length) h += `<div class="card"><div class="row" data-act="limpReg" style="cursor:pointer"><span class="small muted">Registro (${reg.length})</span><span class="grow"></span><span class="muted">${U.verReg ? '▲' : '▼'}</span></div>
    ${U.verReg ? reg.slice(0, 300).map(({ p, e }) => `<div class="small" style="padding:3px 0">${fechaUY(localISO(new Date(e.ts)), 1)} ${horaCorta(e.ts)} · #${p.num} ${esc((cliById(p.clienteId) || {}).nombre || '?')} · ${e.accion === 'deshacer' ? '↩️ Deshizo ' + (LIMP_TXT[e.de] || e.de || '') : (LIMP_TXT[e.accion] || esc(e.accion)) + (e.auto ? ' · 🤖 ' + esc(AUTO_TXT[e.auto] || e.auto) : '')} · <span class="muted">${esc(String(e.por || '').split('@')[0])}</span></div>`).join('') : ''}</div>`;
  return h;
}

Object.assign(ACT, {
  limpSalio: d => { const p = pedById(d.id); if (!p || p.limpieza) return; limpAplicar(p, 'salio'); saveLives(); toast(`✅ #${p.num} cerrado en limpieza (ya salió)`); render(); },
  limpLiberar: d => {
    const p = pedById(d.id); if (!p || p.limpieza) return;
    if (tienePago(p)) return toast('Tiene pago: no se libera desde acá');
    limpAplicar(p, 'liberar'); saveLives(); toast(`🔓 #${p.num} liberado (sin mensaje y sin tocar el stock)`); render();
  },
  limpGuardado: d => { const p = pedById(d.id); if (!p || p.limpieza) return; limpAplicar(p, 'guardado'); saveLives(); toast(`📅 #${p.num} sigue guardado para el próximo vivo`); render(); },
  limpSigue: d => { const p = pedById(d.id); if (!p || p.limpieza) return; limpAplicar(p, 'sigue'); saveLives(); toast(`⏳ #${p.num} sigue pendiente`); render(); },
  limpTodoSalio: d => {
    const ps = limpTodos().filter(p => p.clienteId === d.cid && !p.limpieza && !esGuarPago(p)); if (!ps.length) return;
    const c = cliById(d.cid) || { nombre: '?' };
    if (!confirm(`¿Todo lo de ${c.nombre} salió?\n\n${ps.map(p => '#' + p.num).join(' · ')}\n\nSe cierran en limpieza: sin pago y sin tocar el stock.`)) return;
    const lote = ahoraISO(); ps.forEach(p => limpAplicar(p, 'salio', lote)); saveLives();
    toast(`✅ ${ps.length} pedidos de ${c.nombre} cerrados en limpieza`); render();
  },
  limpDeshacer: () => {
    const ps = limpUltima(); if (!ps || !ps.length) return toast('No hay nada tuyo para deshacer');
    const L = ps[0].limpieza, c = cliById(ps[0].clienteId) || { nombre: '?' };
    const qu = String(L.lote || '').startsWith('auto-') ? `el cierre automático (${ps.length} pedidos)` : `"${LIMP_TXT[L.accion]}" de ${c.nombre} (${ps.map(p => '#' + p.num).join(' · ')})`;
    if (!confirm(`¿Deshacer ${qu}?\n\nVuelve a como estaba.`)) return;
    const no = ps.filter(p => !limpRevertir(p));
    saveLives(); render();
    toast(no.length ? `↩️ Deshecho, salvo ${no.map(p => '#' + p.num).join(' · ')} (lo cambiaron después)` : '↩️ Deshecho', 4000);
  },
  limpAuto: async () => {
    if (typeof NUBE === 'undefined' || !NUBE.sb) return toast('Sin conexión con la base');
    UI.limp.auto = { cargando: true }; render();
    try {
      const ps = autoCands(), chats = await autoChats(ps);
      UI.limp.auto = { g: autoClasificar(ps, chats), sinLeer: ps.filter(p => !p.limpiezaChat).length };
    } catch (e) { console.warn('limpAuto', e); UI.limp.auto = { error: (e && e.message) || 'error' }; }
    render();
  },
  limpAutoNo: () => { UI.limp.auto = null; render(); },
  limpAutoSi: () => {
    const A = UI.limp.auto; if (!A || !A.g) return;
    const xs = []; Object.keys(AUTO_ACC).forEach(m => A.g[m].forEach(p => { if (!p.limpieza && !tienePago(p) && !esGuarPago(p)) xs.push([p, m]); }));
    if (!xs.length) return;
    const nS = xs.filter(x => AUTO_ACC[x[1]] === 'salio').length;
    if (!confirm(`¿Cerrar ${xs.length} pedidos?\n\n✅ Ya salió: ${nS}\n🔓 Liberar: ${xs.length - nS}\n\nSin pagos, sin tocar el stock y sin mensajes. Se deshace entero con ↩️ Deshacer el último.`)) return;
    const lote = 'auto-' + ahoraISO();
    xs.forEach(([p, m]) => limpAplicar(p, AUTO_ACC[m], lote, m));
    UI.limp.auto = null; saveLives(); render();
    toast(`🤖 ${xs.length} pedidos cerrados en un lote`, 4000);
  },
  limpLeer: () => limpLeerChats(null),
  limpLeerCli: d => limpLeerChats([d.cid]),
  limpParar: () => { UI.limp.leyendo = false; render(); },
  limpFil: d => { UI.limp[d.k] = d.v; render(); },
  limpReg: () => { UI.limp.verReg = !UI.limp.verReg; render(); }
});
Object.assign(INP, {
  limpQ: el => {
    UI.limp.q = el.value; const pos = el.selectionStart; render();
    const n = $('#lp-q'); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* */ } }
  }
});

// ─── Subpestaña en Despacho ───────────────────────────────────
inicioHTML = (function (orig) {
  return function () {
    const h = orig.apply(this, arguments), todos = limpTodos();
    if (!todos.length && UI.desp.vista !== 'limpieza') return h;
    const n = todos.filter(p => !limpRevisado(p)).length;
    const tmp = document.createElement('div'); tmp.innerHTML = h;
    const bar = tmp.querySelector('.dsp-vistas'); if (!bar) return h;
    const b = document.createElement('button');
    b.className = 'b' + (UI.desp.vista === 'limpieza' ? ' on' : '') + (n ? ' warn' : '');
    b.dataset.act = 'despVista'; b.dataset.v = 'limpieza'; b.innerHTML = `<b>${n}</b>🧹 Revisión`;
    bar.appendChild(b);
    if (UI.desp.vista === 'limpieza') { bar.querySelectorAll('.b').forEach(x => x.classList.toggle('on', x.dataset.v === 'limpieza')); return bar.outerHTML + limpiezaHTML(); }
    return tmp.innerHTML;
  };
})(inicioHTML);
