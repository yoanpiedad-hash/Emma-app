// 19/12: pestaña 🔄 Cambios. Seguimiento de los cambios que pasa Mabel (ficha: cambiosPend) y saldo a favor a mano.
// Estados: esperando → en_camino (la clienta mandó el ticket) → llego → concretado (suma el saldo a favor).
// Al concretar, el servidor (repaso de Mabel) avisa al equipo y le escribe a la clienta si está dentro de las 24 h de WhatsApp.
(function () {
  const _render = render;
  render = function () { _render(); if (UI.tab === 'cambios') conFoco(renderCambiosTab); };
  UI.cbt = UI.cbt || { f: 'todos', cli: null };
  const EST = { esperando: '⏳ Esperando', en_camino: '📦 En camino', llego: '📥 Llegó' };
  const zona = x => x.via === 'agencia' ? 'interior' : 'montevideo';
  const fechaC = iso => { try { return new Date(iso).toLocaleDateString('es-UY', { day: '2-digit', month: '2-digit' }); } catch (_) { return ''; } };
  const nuevoId = () => 'cp' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

  function pendientes() {
    const out = [];
    for (const c of DB.clientes) for (const x of (c.cambiosPend || [])) if (x && EST[x.estado]) out.push({ c, x });
    return out.sort((a, b) => String(a.x.creado || '').localeCompare(String(b.x.creado || '')));
  }
  /** Precio de la prenda del cambio en su pedido (por defecto para el saldo). */
  function precioPrenda(c, x) {
    const ps = pedidosDe(c.id).filter(p => !p.cambio && (x.pid ? p.id === x.pid : +p.num === +x.num));
    const q = norm(x.prenda);
    for (const p of ps) {
      const pr = (p.prendas || []).find(y => q && (norm(y.nombre || y.desc || y.texto || '').includes(q) || q.includes(norm(y.nombre || y.desc || y.texto || '_'))));
      if (pr) return +pr.precio || 0;
      if ((p.prendas || []).length === 1) return +p.prendas[0].precio || 0;
    }
    return 0;
  }
  function anotarSaldo(c, monto, motivo) {
    c.saldoFavor = (+c.saldoFavor || 0) + monto;
    (c.saldoHist = c.saldoHist || []).push({ fecha: ahoraISO(), monto, motivo: String(motivo || '').slice(0, 120) });
    c.saldoHist = c.saldoHist.slice(-50);
  }

  window.renderCambiosTab = function () {
    const box = $('#cbt-lista'); if (!box) return;
    const todos = pendientes(), f = UI.cbt.f;
    const n = { montevideo: todos.filter(r => zona(r.x) === 'montevideo').length, interior: todos.filter(r => zona(r.x) === 'interior').length };
    $('#cbt-f').innerHTML = [['todos', 'Todos', todos.length], ['montevideo', 'Montevideo', n.montevideo], ['interior', 'Interior', n.interior]]
      .map(([k, t, c]) => `<button class="b sm${f === k ? ' pri' : ''}" data-act="cbtFiltro" data-f="${k}">${t} (${c})</button>`).join('');
    const rs = todos.filter(r => f === 'todos' || zona(r.x) === f);
    box.innerHTML = rs.length ? rs.map(({ c, x }) => {
      const pre = precioPrenda(c, x);
      return `<div class="card" style="padding:10px 12px;margin-bottom:8px">
        <div class="row" style="flex-wrap:wrap;gap:6px;align-items:center">
          <div style="flex:1;min-width:180px"><b>${esc(c.nombre)}</b> <span class="small muted">${x.num ? '#' + x.num : ''} ${esc(x.prenda || '')}</span>
            <div class="small muted">${EST[x.estado]} · devuelve por ${esc(x.via || '?')}${x.agencia ? ' (' + esc(x.agencia) + ')' : ''} · desde ${fechaC(x.creado)}${pre ? ' · prenda ' + fmt(pre) : ''}</div></div>
          ${x.estado !== 'llego' ? `<button class="b sm" data-act="cbtLlego" data-c="${c.id}" data-x="${x.id}">📥 Llegó</button>` : ''}
          <button class="b sm pri" data-act="cbtConcretar" data-c="${c.id}" data-x="${x.id}">✅ Concretar</button>
          <button class="b sm" data-act="cbtDescartar" data-c="${c.id}" data-x="${x.id}" title="No se hace el cambio">✖</button>
        </div></div>`;
    }).join('') : '<div class="empty">No hay cambios pendientes 🎉</div>';
    const c = UI.cbt.cli && cliById(UI.cbt.cli);
    $('#cbt-saldo-cli').innerHTML = c ? `<div class="small mt">Clienta: <b>${esc(c.nombre)}</b> · saldo a favor actual ${fmt(+c.saldoFavor || 0)}</div>` : '';
    $('#cbt-saldo-form').hidden = !c;
  };

  const buscar = (cid, xid) => { const c = cliById(cid); const x = c && (c.cambiosPend || []).find(y => y.id === xid); return { c, x }; };
  Object.assign(ACT, {
    cbtFiltro: d => { UI.cbt.f = d.f; render(); },
    cbtLlego: d => { const { c, x } = buscar(d.c, d.x); if (!x) return; x.estado = 'llego'; x.llego = ahoraISO(); saveClientes(); render(); },
    cbtDescartar: d => {
      const { c, x } = buscar(d.c, d.x); if (!x) return;
      if (!confirm('¿Descartar este cambio? No suma saldo a favor.')) return;
      x.estado = 'descartado'; x.descartado = ahoraISO(); saveClientes(); render();
    },
    cbtConcretar: d => {
      const { c, x } = buscar(d.c, d.x); if (!x) return;
      const def = precioPrenda(c, x);
      const r = prompt(`Saldo a favor para ${c.nombre} por el cambio${x.num ? ' del #' + x.num : ''} (${x.prenda || 'prenda'}):`, def ? String(def) : '');
      if (r === null) return;
      const monto = Math.round(+String(r).replace(/[^\d]/g, '') || 0);
      if (!monto) { alert('Poné un monto mayor a 0.'); return; }
      anotarSaldo(c, monto, 'Cambio' + (x.num ? ' #' + x.num : '') + (x.prenda ? ' ' + x.prenda : ''));
      x.estado = 'concretado'; x.concretado = ahoraISO(); x.monto = monto;
      saveClientes(); render();
      toast && toast(`✅ ${fmt(monto)} de saldo a favor para ${c.nombre}. Mabel le avisa a la clienta y al equipo.`);
    },
    cbtSaldo: () => {
      const c = UI.cbt.cli && cliById(UI.cbt.cli); if (!c) return;
      const monto = Math.round(+String($('#cbt-monto').value).replace(/[^\d]/g, '') || 0), motivo = $('#cbt-motivo').value.trim();
      if (!monto) { alert('Poné el monto.'); return; }
      if (!motivo) { alert('Poné el motivo (ej. no había cambio al retirar).'); return; }
      anotarSaldo(c, monto, motivo);
      saveClientes();
      $('#cbt-monto').value = ''; $('#cbt-motivo').value = '';
      toast && toast(`✅ ${fmt(monto)} de saldo a favor para ${c.nombre}.`);
      render();
    },
  });

  // El buscador de clienta se monta una vez (render solo cambia la lista).
  window.montarCambiosTab = function () {
    if (!$('#cbs-slot') || $('#cbs-slot').dataset.ok) return;
    $('#cbs-slot').dataset.ok = '1';
    cpMontar('cbs', '#cbs-slot', { placeholder: 'Buscar clienta para cargarle saldo a favor…', onPick: c => { UI.cbt.cli = c.id; render(); } });
  };
  const _setTab = setTab;
  setTab = function (t) { if (t === 'cambios') montarCambiosTab(); _setTab(t); };
})();
