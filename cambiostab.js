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

  const visible = x => x.via === 'cadete' || (x.via === 'agencia' && (x.estado === 'en_camino' || (x.estado === 'llego' && x.enCamino)));
  function pendientes() {
    const out = [];
    // 30/12 (Yoan): solo cadetería y agencia. Los de tienda se resuelven en el momento y no se listan (quedan en la ficha).
    // Agencia (25/12): solo cuando la clienta ya mandó el comprobante de envío. Cadetería: siempre, aunque no haya comprobante.
    for (const c of DB.clientes) for (const x of (c.cambiosPend || [])) if (x && EST[x.estado] && visible(x)) out.push({ c, x });
    return out.sort((a, b) => String(a.x.creado || '').localeCompare(String(b.x.creado || '')));
  }
  // 19/12 (Yoan): el saldo a favor se crea SOLO acá. Lo que sobra de un pago (Mabel o Pagos) queda en c.saldoPend hasta que el equipo lo aprueba.
  function deMas() {
    const out = [];
    for (const c of DB.clientes) for (const y of (c.saldoPend || [])) if (y && +y.monto > 0) out.push({ c, y });
    return out.sort((a, b) => String(a.y.creado || '').localeCompare(String(b.y.creado || '')));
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

  // 30/12 (Yoan): retiro del cambio por cadete. Mabel lo anota (retiroCadete) cuando la clienta confirma; el equipo lo carga en la planilla
  // de Grisal ("Emma Ind. envios": Enviotipo "Retiro" y "Retiro" en Detalles) y lo marca acá. No toca el pedido ni marca salidas.
  function retiroHTML(c, x) {
    const r = x.retiroCadete; if (!r || !r.confirmado) return '';
    const hoy = hoyISO(), dia = r.dia || r.diaPrevisto || '';
    const cobro = r.pago === 'transferencia' ? (r.pagado ? 'envío transferido ✅' : 'transfiere el envío (todavía no llegó)') : r.pago === 'cadete' ? 'cobra ' + fmt(+r.monto || 0) + ' el cadete' : '';
    const alerta = !r.cargado && dia && dia <= hoy ? ' <span class="chip" style="background:#fde2e1">⚠️ ' + (dia === hoy ? 'es hoy' : 'ya pasó el día') + ' y no está cargado</span>' : '';
    return `<div class="small" style="margin-top:3px">🛵 Retiro por cadete${dia ? ' para el ' + esc(dia) : ''}: ${esc(r.direccion || c.direccion || '')}${r.barrio ? ' (' + esc(r.barrio) + ')' : ''}${r.nota ? ' · ' + esc(r.nota) : ''}${cobro ? ' · ' + cobro : ''} · ${r.cargado ? '✅ cargado en Grisal' : '<b>falta cargarlo en Grisal</b>'}${alerta}</div>`;
  }
  // Misma fila que copiarGrisalHoy (despacho.js): N Orden, Enviotipo, nombre, teléfono, dirección, barrio, cobro, tamaño, fecha, Detalles (J).
  function filaGrisal(c, x) {
    const r = x.retiroCadete || {};
    const [y, mo, d] = hoyISO().split('-'), fecha = d + '/' + mo + '/' + y.slice(2);
    const lim = typeof limpioTSV === 'function' ? limpioTSV : (v => String(v ?? '').replace(/[\t\n\r]+/g, ' ').trim());
    const tel = typeof telLegible === 'function' ? telLegible(r.tel || c.tel) : (r.tel || c.tel || '');
    const cobro = r.pagado ? 0 : (+r.monto || 0); // 02/01: cobro 0 solo si la transferencia ya llegó; si no, lo cobra el cadete
    return ['', 'Retiro', c.nombre || '', tel, r.direccion || c.direccion || '', r.barrio || c.barrio || '', cobro, 'Paquete chico', fecha, 'Retiro' + (x.num ? ' · cambio #' + x.num : '') + (r.pago === 'transferencia' && !r.pagado ? ' · transferencia sin llegar: cobrar' : '') + (r.nota ? ' · ' + r.nota : '')].map(lim).join('\t');
  }
  window.renderCambiosTab = function () {
    const box = $('#cbt-lista'); if (!box) return;
    const todos = pendientes(), f = UI.cbt.f;
    const n = { montevideo: todos.filter(r => zona(r.x) === 'montevideo').length, interior: todos.filter(r => zona(r.x) === 'interior').length };
    const dm = deMas();
    $('#cbt-f').innerHTML = [['todos', 'Todos', todos.length], ['montevideo', 'Montevideo', n.montevideo], ['interior', 'Interior', n.interior], ['demas', 'Pagos de más', dm.length]]
      .map(([k, t, c]) => `<button class="b sm${f === k ? ' pri' : ''}" data-act="cbtFiltro" data-f="${k}">${t} (${c})</button>`).join('');
    const rs = f === 'demas' ? [] : todos.filter(r => f === 'todos' || zona(r.x) === f);
    const htmlDm = (f === 'demas' || f === 'todos') ? dm.map(({ c, y }) => `<div class="card" style="padding:10px 12px;margin-bottom:8px">
        <div class="row" style="flex-wrap:wrap;gap:6px;align-items:center">
          <div style="flex:1;min-width:180px"><b>${esc(c.nombre)}</b> <span class="chip ac">💸 ${fmt(+y.monto)} de más</span>
            <div class="small muted">${esc(y.motivo || '')} · ${fechaC(y.creado)}</div></div>
          <button class="b sm pri" data-act="cbtSpOk" data-c="${c.id}" data-y="${y.id}">✅ Aprobar saldo</button>
          <button class="b sm" data-act="cbtSpNo" data-c="${c.id}" data-y="${y.id}" title="No queda como saldo a favor">✖</button>
        </div></div>`).join('') : '';
    if (f === 'demas') { box.innerHTML = htmlDm || '<div class="empty">No hay pagos de más para aprobar 🎉</div>'; }
    else box.innerHTML = htmlDm + (rs.length ? rs.map(({ c, x }) => {
      const pre = precioPrenda(c, x);
      return `<div class="card" style="padding:10px 12px;margin-bottom:8px">
        <div class="row" style="flex-wrap:wrap;gap:6px;align-items:center">
          <div style="flex:1;min-width:180px"><b>${esc(c.nombre)}</b> <span class="small muted">${x.num ? '#' + x.num : ''} ${esc(x.prenda || '')}</span>
            <div class="small muted">${EST[x.estado]} · devuelve por ${esc(x.via || '?')}${x.agencia ? ' (' + esc(x.agencia) + ')' : ''} · desde ${fechaC(x.creado)}${pre ? ' · prenda ' + fmt(pre) : ''}</div>${retiroHTML(c, x)}</div>
          ${x.retiroCadete?.confirmado && !x.retiroCadete.cargado ? `<button class="b sm" data-act="cbtGrisalCopiar" data-c="${c.id}" data-x="${x.id}" title="Copia los datos para la planilla de Grisal (Enviotipo Retiro, Detalles Retiro)">📋 Copiar para Grisal</button>
          <button class="b sm" data-act="cbtGrisalOk" data-c="${c.id}" data-x="${x.id}" title="Ya está en la planilla de Grisal: no se carga dos veces. No marca ninguna salida de pedido.">🛵 Cargado en Grisal</button>` : ''}
          ${x.retiroCadete?.confirmado && x.retiroCadete.pago === 'transferencia' && !x.retiroCadete.pagado ? `<button class="b sm" data-act="cbtRetiroPago" data-c="${c.id}" data-x="${x.id}" title="La transferencia del envío del retiro llegó: el cadete no cobra">💸 Llegó la transferencia</button>` : ''}
          <button class="b sm pri" data-act="cbtConcretar" data-c="${c.id}" data-x="${x.id}" title="Pide el monto y carga el saldo a favor; Mabel le avisa a la clienta">${x.estado === 'llego' ? '✅ Cargar saldo' : '📥 Llegó'}</button>
          <button class="b sm" data-act="cbtDescartar" data-c="${c.id}" data-x="${x.id}" title="No se hace el cambio">✖</button>
        </div></div>`;
    }).join('') : (htmlDm ? '' : '<div class="empty">No hay cambios por cadetería ni con comprobante de agencia 🎉</div>'));
    const c = UI.cbt.cli && cliById(UI.cbt.cli);
    $('#cbt-saldo-cli').innerHTML = c ? `<div class="small mt">Clienta: <b>${esc(c.nombre)}</b> · saldo a favor actual ${fmt(+c.saldoFavor || 0)}</div>` : '';
    $('#cbt-saldo-form').hidden = !c;
  };

  const buscar = (cid, xid) => { const c = cliById(cid); const x = c && (c.cambiosPend || []).find(y => y.id === xid); return { c, x }; };
  const buscarSp = (cid, yid) => { const c = cliById(cid); const y = c && (c.saldoPend || []).find(z => z.id === yid); return { c, y }; };
  const cerrarSp = (c, y, estado, monto) => {
    c.saldoPend = (c.saldoPend || []).filter(z => z.id !== y.id);
    (c.saldoPendHist = c.saldoPendHist || []).push({ ...y, estado, montoFinal: monto || 0, cerrado: ahoraISO() });
    c.saldoPendHist = c.saldoPendHist.slice(-30);
  };
  Object.assign(ACT, {
    cbtSpOk: d => {
      const { c, y } = buscarSp(d.c, d.y); if (!y) return;
      const r = prompt(`Saldo a favor para ${c.nombre}:\n${y.motivo || ''}`, String(+y.monto || ''));
      if (r === null) return;
      const monto = Math.round(+String(r).replace(/[^\d]/g, '') || 0);
      if (!monto) { alert('Poné un monto mayor a 0.'); return; }
      anotarSaldo(c, monto, 'Pago de más aprobado: ' + (y.motivo || ''));
      cerrarSp(c, y, 'aprobado', monto); saveClientes(); render();
      toast && toast(`✅ ${fmt(monto)} de saldo a favor para ${c.nombre}.`);
    },
    cbtSpNo: d => {
      const { c, y } = buscarSp(d.c, d.y); if (!y) return;
      if (!confirm(`¿Descartar los ${fmt(+y.monto)} de más de ${c.nombre}? No quedan como saldo a favor.`)) return;
      cerrarSp(c, y, 'descartado', 0); saveClientes(); render();
    },
    cbtFiltro: d => { UI.cbt.f = d.f; render(); },
    cbtGrisalCopiar: d => {
      const { c, x } = buscar(d.c, d.x); if (!x) return;
      const t = filaGrisal(c, x);
      const ok = typeof copiarTexto === 'function' ? copiarTexto(t) : (navigator.clipboard ? navigator.clipboard.writeText(t).then(() => true, () => false) : Promise.resolve(false));
      Promise.resolve(ok).then(v => v ? (toast && toast('📋 Fila copiada (Enviotipo "Retiro", Detalles "Retiro"): pegala en la columna N Orden de la planilla de Grisal.', 5000)) : prompt('Copiá esto para la planilla de Grisal:', t));
    },
    cbtGrisalOk: d => {
      const { c, x } = buscar(d.c, d.x); if (!x || !x.retiroCadete) return;
      const r = prompt(`¿Qué día pasa la cadetería a buscar el cambio de ${c.nombre}? (AAAA-MM-DD; vacío si no lo sabés)`, x.retiroCadete.diaPrevisto || '');
      if (r === null) return;
      const dia = String(r).trim();
      if (dia && !/^\d{4}-\d{2}-\d{2}$/.test(dia)) { alert('Poné la fecha como AAAA-MM-DD, o dejalo vacío.'); return; }
      x.retiroCadete.cargado = ahoraISO(); if (dia) x.retiroCadete.dia = dia;
      saveClientes(); render(); toast && toast('🛵 Marcado como cargado en Grisal' + (dia ? ' para el ' + dia : '') + '.');
    },
    // 02/01 (prueba): si la transferencia del envío del retiro llegó sin que Mabel la registre, el equipo la marca y la fila de Grisal sale con cobro 0.
    cbtRetiroPago: d => {
      const { c, x } = buscar(d.c, d.x); if (!x || !x.retiroCadete) return;
      if (!confirm(`¿Llegó la transferencia de $${x.retiroCadete.monto || 250} del envío del retiro de ${c.nombre}? El cadete ya no le cobra.`)) return;
      x.retiroCadete.pagado = { fecha: ahoraISO(), monto: +x.retiroCadete.monto || 0, marcadoPor: 'equipo' };
      saveClientes(); render(); toast && toast('💸 Envío del retiro marcado pago.');
    },
    // 30/12 (Yoan): "Llegó" ya pide el monto y carga el saldo (antes había que tocar también Concretar). Si se cancela, no se marca nada.
    cbtLlego: d => ACT.cbtConcretar(d),
    cbtDescartar: d => {
      const { c, x } = buscar(d.c, d.x); if (!x) return;
      if (!confirm('¿Descartar este cambio? No suma saldo a favor.')) return;
      x.estado = 'descartado'; x.descartado = ahoraISO(); saveClientes(); render();
    },
    cbtConcretar: d => {
      const { c, x } = buscar(d.c, d.x); if (!x) return;
      const def = precioPrenda(c, x);
      const r = prompt(`Llegó la prenda${x.num ? ' del #' + x.num : ''} (${x.prenda || 'prenda'}). Saldo a favor para ${c.nombre}:`, def ? String(def) : '');
      if (r === null) return;
      const monto = Math.round(+String(r).replace(/[^\d]/g, '') || 0);
      if (!monto) { alert('Poné un monto mayor a 0.'); return; }
      anotarSaldo(c, monto, 'Cambio' + (x.num ? ' #' + x.num : '') + (x.prenda ? ' ' + x.prenda : ''));
      if (!x.llego) x.llego = ahoraISO();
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
