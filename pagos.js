'use strict';
/* ══════════════════════════════════════════════════════════════
   EMMA · PAGOS DEL DÍA (control)
   Pagos por cuenta con su total, para comparar con cada banco. Los pagos se marcan en Despacho.
   Usa anularPago de despacho.js (tabla pagos).
   ══════════════════════════════════════════════════════════════ */

(() => {
  const st = document.createElement('style');
  st.textContent = `
.pg-cta{display:flex;align-items:center;gap:10px;padding:12px;border:1px solid var(--bd);border-radius:12px;background:var(--s1);margin-bottom:8px;cursor:pointer}
.pg-cta .tt{font-family:var(--mono);font-weight:800;font-size:18px;margin-left:auto}
.pg-l{display:flex;gap:8px;align-items:center;padding:7px 2px;border-bottom:1px solid var(--bd);font-size:13px;flex-wrap:wrap}
`;
  document.head.appendChild(st);
})();

UI.pag = { dia: hoyISO(), abierta: null };

// ─── Pantalla ─────────────────────────────────────────────────
function renderPagos() {
  const el = $('#p-pagos'); if (!el) return;
  if (!el.dataset.ok) {
    el.innerHTML = `<div class="row mb"><button class="b" data-act="tab" data-t="despacho">← Despacho</button><span class="card-t" style="margin:0">📊 Pagos del día</span></div>
      <div id="pg-control"></div>`;
    el.dataset.ok = '1';
  }
  $('#pg-control').innerHTML = sinAplicarHTML() + sinCobrarHTML() + controlHTML();
}

// ── Salió sin cobrar (10/12, PLA-04): enviados a los que se les anuló el pago y quedaron debiendo ──
function sinCobrarHTML() {
  const ps = typeof salioSinCobrar === 'function' ? salioSinCobrar() : [];
  if (!ps.length) return '';
  const tot = ps.reduce((s2, p) => s2 + (+p.salioSinCobrar.monto || 0), 0);
  return `<div class="card" style="border-color:var(--wa,#b26a00)"><div class="row"><span class="card-t" style="margin:0">📦 Salió sin cobrar · ${ps.length}</span><span class="grow"></span><b class="mono">${fmt(tot)}</b></div>
    <div class="small muted">Ya salieron y se les anuló el pago. No les llegan recordatorios automáticos ni entran al Cierre: escribiles a mano.</div>
    ${ps.map(p => { const c = cliById(p.clienteId) || { nombre: '?' };
      return `<div class="pg-l"><span style="flex:1;min-width:140px"><b>${esc(c.nombre)}</b> <span class="muted">#${p.num} · salió el ${fechaUY(p.fechas.enviado, 1)}${c.tel ? ' · ' + esc(c.tel) : ''}</span></span><b class="mono">${fmt(p.salioSinCobrar.monto)}</b><button class="b sm" data-act="pagSeCobro" data-id="${p.id}">✓ Se cobró</button><button class="b sm gh" data-act="pagSinCobrarQuitar" data-id="${p.id}" title="Sacar de la lista">✖</button></div>`; }).join('')}</div>`;
}

// ── 💸 Pagos sin aplicar (10/12): comprobantes que Mabel no pudo asignar (no coinciden con lo que debe). Quedan en la ficha (c.pagosSinAplicar) hasta repartirlos. ──
const sinAplicarLista = () => (DB.clientes || []).filter(c => !c.borrado).flatMap(c => (Array.isArray(c.pagosSinAplicar) ? c.pagosSinAplicar : []).filter(x => x && !x.aplicado && !x.descartado).map(x => ({ c, x })));
const pedidosParaRepartir = c => todosPedidos().filter(p => p.clienteId === c.id && !p.pago && !p.cambio && ['pendiente', 'listo'].includes(p.estado)).sort((a, b) => (a.fechas.creado || '').localeCompare(b.fechas.creado || '') || a.num - b.num);
function sinAplicarHTML() {
  const l = sinAplicarLista(); if (!l.length) return '';
  const R = UI.pag.rep;
  return `<div class="card" style="border-color:var(--wa,#b26a00)"><div class="row"><span class="card-t" style="margin:0">💸 Pagos sin aplicar · ${l.length}</span></div>
    <div class="small muted">Comprobantes que Mabel no pudo asignar porque no coinciden con lo que debe la clienta. A la clienta no se le dijo que quedó saldado. Repartilos entre sus pedidos.</div>
    ${l.map(({ c, x }) => {
      const abierto = R && R.cid === c.id && R.id === x.id;
      const cab = `<div class="pg-l"><span style="flex:1;min-width:140px"><b>${esc(c.nombre)}</b> <span class="muted">${esc(x.cuenta || '?')} · ${x.fecha ? fechaUY(x.fecha, 1) : ''}${x.lectura && x.lectura.hora ? ' ' + esc(x.lectura.hora) : ''}${c.tel ? ' · ' + esc(c.tel) : ''}</span>${x.motivo ? `<div class="small muted">${esc(x.motivo)}</div>` : ''}</span><b class="mono">${fmt(x.monto)}</b>${abierto ? '' : `<button class="b sm" data-act="pagRepAbrir" data-c="${c.id}" data-id="${x.id}">Repartir</button><button class="b sm gh" data-act="pagRepDescartar" data-c="${c.id}" data-id="${x.id}" title="No era un pago (sacar de la lista)">✖</button>`}</div>`;
      if (!abierto) return cab;
      const ps = pedidosParaRepartir(c);
      const filas = ps.map(p => { const falta = Math.max(0, calc(p).total - parcialP(p)); return `<div class="row" style="gap:6px"><span style="flex:1">#${p.num} <span class="muted">${esc((liveById(p.liveId) || {}).nombre || '')} · debe ${fmt(falta)}</span></span><input type="number" inputmode="numeric" id="rep-${p.id}" value="${R.m[p.id] ?? ''}" style="max-width:110px"></div>`; }).join('');
      return cab + `<div class="box mb">${ps.length ? filas : '<div class="small muted">No tiene pedidos sin pagar: lo que confirmes queda como saldo a favor.</div>'}
        <div class="small muted mt">Lo que no repartas queda como saldo a favor.</div>
        <div class="row mt"><button class="b" data-act="pagRepOk">✓ Confirmar reparto</button><button class="b gh" data-act="pagRepCerrar">Cancelar</button></div></div>`;
    }).join('')}</div>`;
}
Object.assign(ACT, {
  pagRepAbrir: d => {
    const c = cliById(d.c), x = c && (c.pagosSinAplicar || []).find(y => y.id === d.id); if (!x) return;
    let resto = +x.monto || 0; const m = {};
    pedidosParaRepartir(c).forEach(p => { const v = Math.min(resto, Math.max(0, calc(p).total - parcialP(p))); m[p.id] = v; resto -= v; });
    UI.pag.rep = { cid: c.id, id: x.id, m }; render();
  },
  pagRepCerrar: () => { UI.pag.rep = null; render(); },
  pagRepDescartar: d => {
    const c = cliById(d.c), x = c && (c.pagosSinAplicar || []).find(y => y.id === d.id); if (!x) return;
    if (!confirm(`¿Sacar de la lista el pago de ${fmt(x.monto)} de ${c.nombre}? No se registra nada.`)) return;
    x.descartado = { ts: ahoraISO(), por: (typeof NUBE !== 'undefined' && NUBE.user && (NUBE.user.email || NUBE.user.id)) || '' }; guardar(); render();
  },
  pagRepOk: () => {
    const R = UI.pag.rep, c = R && cliById(R.cid), x = c && (c.pagosSinAplicar || []).find(y => y.id === R.id); if (!x) return;
    const ps = pedidosParaRepartir(c), reparto = [];
    ps.forEach(p => { const el = document.getElementById('rep-' + p.id), v = Math.max(0, num(el ? el.value : 0)); if (v > 0) reparto.push({ p, v }); });
    const usado = reparto.reduce((s2, r) => s2 + r.v, 0), monto = +x.monto || 0, sobra = monto - usado;
    if (sobra < -1) return toast(`Repartiste ${fmt(usado)}: es más que el pago (${fmt(monto)})`);
    const txt = reparto.map(r => `#${r.p.num}: ${fmt(r.v)}`).join('\n') + (sobra > 1 ? `\nSobra ${fmt(sobra)}: queda para aprobar en Cambios` : '');
    if (!confirm(`¿Confirmás el reparto del pago de ${fmt(monto)} (${x.cuenta})?\n\n${txt || 'Todo queda para aprobar en Cambios'}`)) return;
    const fecha = x.ts || ahoraISO(), hechos = [];
    reparto.forEach(({ p, v }) => {
      const g = { id: uid('g'), pedidoId: p.id, clienteId: c.id, cuenta: x.cuenta || '?', medio: medioDe(x.cuenta), monto: v, fecha, origen: 'sinaplicar', antes: p.estado, parcial: true, nota: 'Pago sin aplicar repartido' };
      if (x.media && x.media.path) g.comprobante = x.media.path;
      if (x.media && x.media.sha256) g.sha256 = x.media.sha256;
      DB.pagos.push(g);
      (p.pagosParciales = p.pagosParciales || []).push({ id: g.id, monto: v, cuenta: g.cuenta, fecha });
      if (p.cadeteCobraTodo && typeof recalcCobraTodo === 'function') recalcCobraTodo(p.clienteId); // 30/12
      const pago = completarACuenta(p);
      hechos.push({ pid: p.id, num: p.num, monto: v, gid: g.id, completo: !!pago });
    });
    // 19/12 (Yoan): lo que sobra no se carga solo como saldo: queda para aprobar en la pestaña Cambios (Pagos de más)
    if (sobra > 1) { (c.saldoPend = c.saldoPend || []).push({ id: uid('sp'), monto: Math.round(sobra), motivo: `Sobró del pago de ${fmt(monto)} (${x.cuenta || '?'}) repartido en Pagos`, creado: ahoraISO(), origen: 'app' }); c.ultimoUso = ahoraISO(); }
    x.aplicado = { ts: ahoraISO(), por: (typeof NUBE !== 'undefined' && NUBE.user && (NUBE.user.email || NUBE.user.id)) || '', reparto: hechos, saldo: sobra > 1 ? sobra : 0 };
    UI.pag.rep = null; savePagos(); guardar();
    toast('✓ Pago repartido' + (hechos.some(h => h.completo) ? ' · ' + hechos.filter(h => h.completo).map(h => '#' + h.num).join(' ') + ' pago' : '')); render();
  }
});

// ── Control del día ──
function pagosDelDia(dia) { return (DB.pagos || []).filter(g => localISO(new Date(g.fecha)) === dia).sort((a, b) => a.fecha.localeCompare(b.fecha)); }
function controlHTML() {
  const P = UI.pag, gs = pagosDelDia(P.dia);
  const por = new Map();
  gs.forEach(g => { if (!por.has(g.cuenta)) por.set(g.cuenta, []); por.get(g.cuenta).push(g); });
  const total = gs.reduce((s, g) => s + (+g.monto || 0), 0);
  const hora = iso => { const d = new Date(iso); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };
  const ctas = [...por.entries()].sort((a, b) => b[1].reduce((s, g) => s + +g.monto, 0) - a[1].reduce((s, g) => s + +g.monto, 0)).map(([cta, l]) => {
    const t = l.reduce((s, g) => s + (+g.monto || 0), 0), ab = P.abierta === cta;
    return `<div class="pg-cta" data-act="pagAbrirCta" data-c="${esc(cta)}"><b style="font-size:16px">${esc(cta)}</b><span class="chip">${l.length} pago${l.length > 1 ? 's' : ''}</span><span class="tt">${fmt(t)}</span><span class="muted">${ab ? '▲' : '▼'}</span></div>
      ${ab ? `<div class="box mb">${l.map(g => { const p = pedById(g.pedidoId), c = cliById(g.clienteId || (p && p.clienteId)) || { nombre: '?' };
        return `<div class="pg-l"><span class="mono muted">${hora(g.fecha)}</span><span style="flex:1;min-width:120px"><b>${esc(c.nombre)}</b> <span class="muted">#${p ? p.num : '?'}${g.origen === 'despacho' ? ' · desde Despacho' : ''}${g.aCuenta ? ' · a cuenta (antes del total)' : g.parcial ? ' · pago parcial' : ''}</span></span><b class="mono">${fmt(g.monto)}</b><button class="b sm gh" data-act="pagHist" data-id="${g.pedidoId}" title="Historial de pagos del pedido">🧾</button><button class="b sm gh" data-act="pagAnular" data-id="${g.id}" title="Anular este pago">↩️</button></div>`; }).join('')}</div>` : ''}`;
  }).join('');
  return `<div class="card"><div class="row"><label class="small muted">Día</label><input type="date" id="pg-dia" data-chg="pagDia" value="${P.dia}" style="width:auto;flex:1"><button class="b sm" data-act="pagHoy">Hoy</button></div></div>
    ${gs.length ? `<div class="card"><div class="row"><span class="card-t" style="margin:0">Total del día · ${gs.length} pagos</span><span class="grow"></span><span class="mono" style="font-size:22px;font-weight:800">${fmt(total)}</span></div></div>
      ${ctas}
      <div class="row mt"><button class="b" data-act="pagCopiar">📋 Copiar resumen</button></div>
      <div class="small muted mt">Comparalo con lo que entró en cada cuenta. Solo cuentan los pagos marcados con cuenta (en Pagos o en Despacho).</div>`
    : '<div class="empty">No hay pagos marcados ese día</div>'}`;
}

// ─── Acciones ─────────────────────────────────────────────────
Object.assign(ACT, {
  pagAbrirCta: d => { UI.pag.abierta = UI.pag.abierta === d.c ? null : d.c; render(); },
  pagAnular: (d, el, e) => {
    if (e) e.stopPropagation();
    const g = DB.pagos.find(x => x.id === d.id); if (!g) return;
    const p = pedById(g.pedidoId), c = cliById(g.clienteId) || { nombre: '?' };
    if (!confirm(`¿Anular el pago de ${c.nombre}${p ? ' #' + p.num : ''} (${fmt(g.monto)} · ${g.cuenta})?\n\nEl pedido vuelve a "sin pagar".`)) return;
    const pids = pedidosDePagos([d.id]);
    anularPago(d.id); trasAnular(pids); savePagos(); guardar(); toast('↩️ Pago anulado'); render();
  },
  pagSeCobro: d => {
    const p = pedById(d.id); if (!p) return;
    const ctas = cuentasPago(), r = prompt(`¿Por dónde pagó #${p.num}? Escribí el número:\n${ctas.map((x, i) => (i + 1) + '. ' + x).join('\n')}`, '1');
    const cta = ctas[(+r || 0) - 1] || (r && isNaN(+r) ? String(r).trim() : ''); if (!cta) return;
    const monto = +p.salioSinCobrar.monto || 0, g = marcarPago(p, cta, 'pago'); g.monto = monto;
    savePagos(); guardar(); toast('✓ Pago marcado'); render();
  },
  pagSinCobrarQuitar: d => {
    const p = pedById(d.id); if (!p) return;
    if (!confirm(`¿Sacar #${p.num} de "Salió sin cobrar"? Queda sin pago marcado.`)) return;
    delete p.salioSinCobrar; guardar(); render();
  },
  pagHist: async (d, el, e) => {
    if (e) e.stopPropagation();
    if (typeof NUBE === 'undefined' || !NUBE.sb) return toast('Sin conexión con la nube');
    const { data, error } = await NUBE.sb.from('pagos_registro').select('ts,accion,antes,despues,por_nombre').eq('pedido_id', d.id).order('ts');
    if (error) return toast('No se pudo leer el historial');
    const p = pedById(d.id), h = iso => fechaUY(iso, 1) + ' ' + new Date(iso).toTimeString().slice(0, 5);
    const ac = { alta: 'Marcó', cambio: 'Cambió', anulado: 'Anuló', restaurado: 'Volvió a poner' };
    const v = x => x ? `${fmt(x.monto)} · ${x.cuenta || '?'}${x.parcial ? ' (parcial)' : ''}` : '';
    const lin = (data || []).map(r => `${h(r.ts)} · ${r.por_nombre || '?'}: ${ac[r.accion] || r.accion} ${r.accion === 'cambio' ? v(r.antes) + ' → ' + v(r.despues) : v(r.despues)}`);
    alert(`Historial de pagos${p ? ' · #' + p.num : ''}\n\n` + (lin.length ? lin.join('\n') : 'Sin movimientos registrados (el registro empezó el 10/12).'));
  },
  pagHoy: () => { UI.pag.dia = hoyISO(); render(); },
  pagCopiar: async () => {
    const P = UI.pag, gs = pagosDelDia(P.dia), por = new Map();
    gs.forEach(g => por.set(g.cuenta, (por.get(g.cuenta) || 0) + (+g.monto || 0)));
    const txt = `Pagos ${fechaUY(P.dia)}\n` + [...por.entries()].map(([c, t]) => `${c}: ${fmt(t)}`).join('\n') + `\nTotal: ${fmt(gs.reduce((s, g) => s + (+g.monto || 0), 0))} (${gs.length} pagos)`;
    toast(await copiarTexto(txt) ? '📋 Resumen copiado' : 'No se pudo copiar');
  }
});
Object.assign(CHG, { pagDia: (d, el) => { UI.pag.dia = el.value || hoyISO(); UI.pag.abierta = null; render(); } });

