'use strict';
/* ══════════════════════════════════════════════════════════════
   EMMA PEDIDOS · Prendas de Distrito YF en el live (14/12)
   - La búsqueda de prendas también muestra las de Distrito (código D0007, talle, precio, stock de Distrito).
   - Se cargan al pedido como una prenda más (stockId null: no tocan el stock de Emma).
   - Cada pocos segundos se compara lo que cada pedido tiene de Distrito con lo último mandado y,
     si cambió, se llama puente_sync en la base de Distrito (declarativa: deja apartado exactamente eso;
     pedido liberado, abandonado o borrado = devuelve todo).
   - La clave del puente vive en config.puenteDistritoClave (solo miembros; las copias la redactan).
     Sin clave, este archivo no hace nada.
   Se carga al final (después de stock.js y pedidos4.js, que también extienden qlInput/qlKey).
   ══════════════════════════════════════════════════════════════ */

const DIS_URL = 'https://bhtwuunoxkwesnjombuw.supabase.co';
const DIS_KEY = 'sb_publishable__emijvBRay1vB4dTazgcew_EQoEa_U9';   // clave pública de Distrito (la misma que su app)
const DIS = { sb: null, prendas: [], porCod: new Map(), cargado: 0, cargando: false, enCurso: new Set(), errorHasta: 0, avisado: 0 };
const esCodDis = c => /^D\d{4}$/i.test(String(c || '').trim());
const esPrDis = pr => !pr.stockId && esCodDis(pr.codigo);
const disClave = () => { try { return String((DB.config || {}).puenteDistritoClave || '').trim(); } catch (e) { return ''; } };
function disCliente() {
  if (!DIS.sb && typeof supabase !== 'undefined') DIS.sb = supabase.createClient(DIS_URL, DIS_KEY, { auth: { persistSession: false, autoRefreshToken: false, storageKey: 'distrito-puente' } });
  return DIS.sb;
}
function disAviso(t) { if (Date.now() - DIS.avisado > 60000) { DIS.avisado = Date.now(); toast(t, 5000); } }

// ─── Catálogo de Distrito ─────────────────────────────────────
async function disCargar(forzar) {
  const clave = disClave(); if (!clave || DIS.cargando) return;
  if (!forzar && Date.now() - DIS.cargado < 60000) return;
  const sb = disCliente(); if (!sb) return;
  DIS.cargando = true;
  try {
    const { data, error } = await sb.rpc('puente_catalogo', { clave });
    if (error || !data || !data.ok) throw new Error((error && error.message) || (data && data.error) || 'sin respuesta');
    DIS.prendas = (data.prendas || []).filter(Boolean).map(x => Object.assign({}, x, { codigo: String(x.codigo).toUpperCase() }));
    DIS.porCod = new Map(DIS.prendas.map(x => [x.codigo, x]));
    DIS.cargado = Date.now();
  } catch (e) { DIS.cargado = Date.now() - 45000; disAviso('👔 No pude leer el stock de Distrito (reintento solo)'); }
  DIS.cargando = false;
}
const disDesc = d => '👔 Distrito · ' + d.nombre + (d.variante ? ' · ' + d.variante : '') + (d.talle ? ' T.' + d.talle : '');
function disBuscar(q) {
  const qn = norm(q), qc = q.trim().toUpperCase();
  if (esCodDis(qc)) { const d = DIS.porCod.get(qc); return d ? [d] : []; }
  if (!/[a-z]/i.test(q) || qn.length < 2) return [];   // números: lo de Emma (modelo / código de 4 cifras) sigue igual
  const qq = qn.replace(/^distrito\s*/, '');
  return DIS.prendas.filter(d => qq === '' || norm(disDesc(d)).includes(qq)).sort((a, b) => (b.stock > 0) - (a.stock > 0)).slice(0, 6);
}

// ─── Búsqueda de prendas en el pedido ─────────────────────────
const _qlInputDis = qlInput, _qlKeyDis = qlKey, _qlElegirDis = qlElegir;
qlInput = function (px) {
  _qlInputDis(px);
  if (!disClave()) return;
  disCargar();
  const st = QL[px], q = (($('#' + px + '-txt') || {}).value || '').trim();
  const ds = q ? disBuscar(q) : [];
  if (!ds.length) return;
  const sug = $('#' + px + '-sug');
  const manual = st.items.length && st.items[st.items.length - 1].manual ? st.items.pop() : null;
  const base = st.items.length;
  ds.forEach(d => st.items.push({ d }));
  if (manual) st.items.push(manual);
  // se agregan los renglones de Distrito antes de "Prenda manual"
  const filas = ds.map((d, k) => `<div class="si" data-act="qlPick" data-px="${px}" data-i="${base + k}"${d.stock > 0 ? '' : ' style="opacity:.6"'}>${esc(disDesc(d))} <span class="muted mono small">· ${esc(d.codigo)} · ${fmt(d.precio)} · ${d.stock > 0 ? 'quedan ' + d.stock : '<span style="color:var(--pe)">⚠️ sin stock</span>'}</span></div>`).join('');
  const man = sug.querySelector('[data-act=qlPick][data-i="' + base + '"]');
  if (man) { man.dataset.i = String(base + ds.length); man.insertAdjacentHTML('beforebegin', filas); }
  else sug.insertAdjacentHTML('beforeend', filas);
  if (!base) { st.idx = 0; qlMarcar(px); }
  sug.classList.add('on');
};
qlElegir = function (px, it) {
  if (!it || !it.d) return _qlElegirDis(px, it);
  const st = QL[px], d = it.d;
  $('#' + px + '-sug').classList.remove('on');
  st.sel = { stockId: null, codigo: d.codigo, nombre: disDesc(d), precioLista: +d.precio || 0 };
  $('#' + px + '-txt').value = disDesc(d);
  const pre = $('#' + px + '-pre'); pre.value = d.precio || '';
  $('#' + px + '-info').innerHTML = `<span class="mono">${esc(d.codigo)}</span> · 👔 Distrito · lista ${fmt(d.precio)} · ` + (d.stock > 0 ? `quedan ${d.stock}` : '<span class="warn">⚠️ sin stock en Distrito (se carga igual)</span>') + ' · <span class="muted">Enter confirma, o tipeá otro precio</span>';
  pre.focus(); pre.select();
};
qlKey = function (px, e) {
  if (e.key === 'Enter' && disClave()) {
    const q = (($('#' + px + '-txt') || {}).value || '').trim().toUpperCase();
    if (esCodDis(q)) {
      e.preventDefault();
      const d = DIS.porCod.get(q);
      if (!d) { disCargar(true); return toast('👔 ' + q + ' no está en el stock de Distrito (¿archivada?)', 3500); }
      qlElegir(px, { d }); qlConfirmar(px); return;
    }
  }
  return _qlKeyDis(px, e);
};
// Cámara: el QR de Distrito dice "D0007"
if (typeof prendaEscaneada === 'function') {
  const _prendaEscaneadaDis = prendaEscaneada;
  prendaEscaneada = function (px, t) {
    const s = String(t || '').trim().toUpperCase();
    if (esCodDis(s) && disClave()) {
      const d = DIS.porCod.get(s);
      if (!d) { disCargar(true); return toast('👔 ' + s + ' no está en el stock de Distrito (¿archivada?)', 3500); }
      qlElegir(px, { d }); qlConfirmar(px);
      return toast(`✓ ${d.codigo} · ${disDesc(d)}${d.stock > 0 ? '' : ' (⚠️ figuraba sin stock)'}`);
    }
    return _prendaEscaneadaDis(px, t);
  };
}
// Que un "D0007" leído en Despacho no se tome por el pedido 00007
if (typeof codigoLeido === 'function') {
  const _codigoLeidoDis = codigoLeido;
  codigoLeido = function (t) { const s = String(t || '').trim(); return esCodDis(s) ? s.toUpperCase() : _codigoLeidoDis(t); };
}

// ─── Sincronizar con Distrito ─────────────────────────────────
const DIS_LS = 'emma_distrito_sync';
function disMemoria() { try { return JSON.parse(localStorage.getItem(DIS_LS) || '{}') || {}; } catch (e) { return {}; } }
function disGuardarMemoria(m) { try { localStorage.setItem(DIS_LS, JSON.stringify(m)); } catch (e) {} }
function disItemsDe(p) {
  if (!esActivo(p.estado)) return [];
  const t = {};
  for (const pr of p.prendas || []) if (esPrDis(pr)) { const c = pr.codigo.toUpperCase(); t[c] = (t[c] || 0) + Math.max(1, +pr.qty || 1); }
  return Object.keys(t).sort().map(codigo => ({ codigo, qty: t[codigo] }));
}
async function disSync(pid, liveFecha, items, sig, mem) {
  DIS.enCurso.add(pid);
  try {
    const { data, error } = await disCliente().rpc('puente_sync', { clave: disClave(), pedido_id: pid, live_fecha: liveFecha || null, items });
    if (error || !data || !data.ok) throw new Error((error && error.message) || (data && data.error) || 'sin respuesta');
    const m = disMemoria();
    if (items.length) m[pid] = Object.assign({}, mem, { sig }); else delete m[pid];
    disGuardarMemoria(m);
    const faltan = (data.items || []).filter(x => x.sin_stock);
    if (faltan.length) toast('👔 Sin stock en Distrito: ' + faltan.map(x => x.codigo + (x.error ? ' (' + x.error + ')' : ' (' + x.apartadas + ' de ' + x.pedidas + ')')).join(', '), 6000);
    DIS.cargado = 0;   // refrescar el stock que se ve
  } catch (e) {
    DIS.errorHasta = Date.now() + 20000;
    disAviso('👔 Distrito no respondió: la prenda queda en el pedido y reintento solo');
  } finally { DIS.enCurso.delete(pid); }
}
function disTic() {
  if (!disClave() || !disCliente() || !NUBE.listo || !(DB.lives || []).length) return;
  disCargar();
  if (Date.now() < DIS.errorHasta || !navigator.onLine) return;
  const mem = disMemoria(), vistos = new Set();
  let lanzados = 0;
  for (const l of DB.lives) for (const p of l.pedidos || []) {
    const items = disItemsDe(p), ya = mem[p.id];
    if (!items.length && !ya) continue;
    vistos.add(p.id);
    const sig = JSON.stringify(items);
    if (ya && ya.sig === sig) continue;
    if (DIS.enCurso.has(p.id) || lanzados >= 5) continue;
    lanzados++;
    disSync(p.id, l.fecha, items, sig, { liveId: l.id, fecha: l.fecha });
  }
  // Pedido borrado: si su live sigue cargado y el pedido no está, se devuelve todo
  for (const pid of Object.keys(mem)) {
    if (vistos.has(pid) || DIS.enCurso.has(pid) || lanzados >= 5) continue;
    const live = (DB.lives || []).find(l => l.id === mem[pid].liveId);
    if (!live) continue;
    lanzados++;
    disSync(pid, mem[pid].fecha, [], '[]', mem[pid]);
  }
}
setInterval(disTic, 3000);

// ─── Pagos hacia Distrito (14/12) ─────────────────────────────
// Cuando un pedido con prendas de Distrito queda pago (p.pago), le avisa a Distrito qué se cobró de esas prendas.
// Si se anula el pago, se libera o se borra el pedido, lo anula allá. Va aparte del apartado: si falla, el apartado sigue igual.
const DIS_LS_PAGO = 'emma_distrito_pago';
function disMemPago() { try { return JSON.parse(localStorage.getItem(DIS_LS_PAGO) || '{}') || {}; } catch (e) { return {}; } }
function disGuardarMemPago(m) { try { localStorage.setItem(DIS_LS_PAGO, JSON.stringify(m)); } catch (e) {} }
function disMedio(cuenta) {
  const c = String(cuenta || '');
  if (c.includes('+')) return 'mixto';
  if (/efectivo/i.test(c)) return 'efectivo';
  if (/mercado\s*pago/i.test(c)) return 'mercadopago';
  return 'transferencia';
}
function disPagoDe(p) {
  if (!p || !p.pago || p.pago.anterior || !esActivo(p.estado)) return null;   // 16/12: el "Pago anterior" (pedido vuelto a guardado en el inventario) no es un cobro nuevo
  const t = {};
  for (const pr of p.prendas || []) if (esPrDis(pr)) {
    const c = pr.codigo.toUpperCase(), precio = Math.max(0, Math.round(+(pr.precio ?? pr.precioLista) || 0)), k = c + '|' + precio;
    t[k] = t[k] || { codigo: c, qty: 0, precio }; t[k].qty += Math.max(1, +pr.qty || 1);
  }
  const items = Object.keys(t).sort().map(k => t[k]);
  return items.length ? { medio: disMedio(p.pago.cuenta), items } : null;
}
async function disPagoSync(pid, liveFecha, pago, psig, mem) {
  DIS.pagoEnCurso.add(pid);
  try {
    const { data, error } = await disCliente().rpc('puente_pago', { clave: disClave(), pedido_id: pid, live_fecha: liveFecha || null, medio: pago ? pago.medio : 'transferencia', items: pago ? pago.items : [] });
    if (error || !data || !data.ok) throw new Error((error && error.message) || (data && data.error) || 'sin respuesta');
    const m = disMemPago();
    if (pago) m[pid] = Object.assign({}, mem, { psig }); else delete m[pid];
    disGuardarMemPago(m);
  } catch (e) {
    DIS.pagoErrorHasta = Date.now() + 30000;
    disAviso('👔 Distrito no recibió un pago: reintento solo');
  } finally { DIS.pagoEnCurso.delete(pid); }
}
function disTicPago() {
  if (!disClave() || !disCliente() || !NUBE.listo || !(DB.lives || []).length) return;
  if (Date.now() < (DIS.pagoErrorHasta || 0) || !navigator.onLine) return;
  const mem = disMemPago(), vistos = new Set();
  let lanzados = 0;
  for (const l of DB.lives) for (const p of l.pedidos || []) {
    const pago = disPagoDe(p), ya = mem[p.id];
    if (!pago && !ya) continue;
    vistos.add(p.id);
    const psig = pago ? JSON.stringify(pago) : '';
    if (ya && ya.psig === psig) continue;
    if (DIS.pagoEnCurso.has(p.id) || lanzados >= 5) continue;
    lanzados++;
    disPagoSync(p.id, l.fecha, pago, psig, { liveId: l.id, fecha: l.fecha });
  }
  for (const pid of Object.keys(mem)) {
    if (vistos.has(pid) || DIS.pagoEnCurso.has(pid) || lanzados >= 5) continue;
    if (!(DB.lives || []).some(l => l.id === mem[pid].liveId)) continue;
    lanzados++;
    disPagoSync(pid, mem[pid].fecha, null, '', mem[pid]);
  }
}
DIS.pagoEnCurso = new Set(); DIS.pagoErrorHasta = 0;
setInterval(() => { try { disTicPago(); } catch (e) {} }, 4000);
setTimeout(() => disCargar(true), 4000);
