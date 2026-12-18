// 17/12: cuadro «🧠 Orden para Mabel» en el chat de cada clienta (pestaña Mabel).
// Yoan o Yanaina le dan una orden ("dale un día más") o tocan 👍 Sí / 👎 No a lo que pidió la clienta.
// Mabel (whatsapp-webhook, encabezado x-mabel-orden → ordenapp.ts + motor del chat madre en equipo.ts) contesta
// qué va a hacer y el texto exacto para la clienta; recién con ✅ Confirmar lo hace y le escribe.
// Pagos, precios y prendas no los hace: para eso está el atajo 🛍️ al pedido (vista rápida, como en Despacho).
// Prueba: localStorage 'mabelOrdenFn' = 'mabel-prueba' (otra función) y 'mabelOrdenPrueba' = '1' (solo clientas 099000xxx, no manda nada).
(() => {
  const st = document.createElement('style');
  st.textContent = `
.ch-ord{border-top:1px solid var(--bd);background:var(--s1);padding:6px 10px 4px}
.ch-ord .ch-ord-bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.ch-ord .ch-ord-pend{font-size:12.5px;color:var(--mu);flex:1 1 100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ch-ord .ch-ord-log{max-height:190px;overflow-y:auto;display:flex;flex-direction:column;gap:4px;margin:6px 0}
.ch-ord .ch-ord-m{font-size:13px;line-height:1.35;white-space:pre-wrap;overflow-wrap:anywhere;border-radius:10px;padding:5px 8px;max-width:92%}
.ch-ord .ch-ord-m.yo{align-self:flex-end;background:var(--s3)}
.ch-ord .ch-ord-m.mb{align-self:flex-start;background:#2f2550}
.ch-ord .ch-ord-m.err{align-self:flex-start;background:var(--s2);color:var(--mu)}
.ch-ord .ch-ord-in{display:flex;gap:6px;align-items:flex-end;margin-top:4px}
.ch-ord .ch-ord-in input{flex:1;min-width:0;border-radius:16px;padding:8px 12px;font:inherit;font-size:14px}
.ch-ord .ch-ord-prueba{font-size:11.5px;color:var(--pe,#e0a83a)}
`;
  document.head.appendChild(st);
})();

const ordFn = () => localStorage.getItem('mabelOrdenFn') || 'whatsapp-webhook';
const ordPrueba = () => localStorage.getItem('mabelOrdenPrueba') === '1';
/** Estado del cuadro, uno por chat abierto (se pierde al cerrar el chat; la orden sin confirmar vence sola a los 30 min). */
const ordEst = () => { const c = UI.chat; if (!c) return null; if (!c.ord) c.ord = { abierto: false, log: [], txt: '', enviando: false }; return c.ord; };

function ordHTML() {
  const c = UI.chat; if (!c || c.cargando) return '';
  const o = ordEst(), f = mbFicha(c.k, mbIndice());
  if (!f) return `<div class="ch-ord"><div class="ch-ord-pend">🧠 Para darle órdenes a Mabel sobre esta clienta, vinculá el número a una ficha.</div></div>`;
  const pend = dvPendientes().filter(d => d.telKey === c.k), peds = f.abiertos.slice(-3);
  const atajos = peds.map(p => `<button class="b sm" data-act="ordPedido" data-id="${p.id}" title="Ver el pedido (pagos, retiro, precios, prendas)">🛍️ #${p.num}${pagado(p) ? ' ✓' : ''}</button>`).join('');
  const ult = o.log[o.log.length - 1], esperaSi = ult && ult.role === 'assistant' && (ult.confirmar || ult.reintentar);
  const dis = o.enviando ? ' disabled' : '';
  const bar = `<div class="ch-ord-bar">
      ${pend.length ? `<div class="ch-ord-pend">⏳ Pendiente: ${esc(String(pend[0].motivo || 'sin motivo').slice(0, 140))}${pend.length > 1 ? ` (+${pend.length - 1})` : ''}</div>
      <button class="b sm ok" data-act="ordSi" title="Mabel le contesta que sí a lo que pidió"${dis}>👍 Sí</button><button class="b sm" data-act="ordNo" title="Mabel le contesta que no, amable"${dis}>👎 No</button>` : ''}
      <button class="b sm${o.abierto ? ' pri' : ''}" data-act="ordAbrir">🧠 Orden para Mabel</button>${atajos}
      ${ordPrueba() ? '<span class="ch-ord-prueba">modo prueba</span>' : ''}</div>`;
  if (!o.abierto && !o.log.length) return `<div class="ch-ord">${bar}</div>`;
  const log = o.log.map(m => `<div class="ch-ord-m ${m.role === 'user' ? 'yo' : m.error ? 'err' : 'mb'}">${m.role === 'user' ? '' : '🤖 '}${esc(m.content)}</div>`).join('')
    + (o.enviando ? '<div class="ch-ord-m err">🤖 …</div>' : '');
  const acciones = esperaSi && !o.enviando
    ? `<div class="ch-ord-bar">${ult.confirmar ? '<button class="b sm ok" data-act="ordConfirmar">✅ Confirmar</button><button class="b sm" data-act="ordCancelar">✖ Cancelar</button>' : '<button class="b sm" data-act="ordConfirmar">↻ Probar de nuevo</button><button class="b sm" data-act="ordCancelar">✖ Cancelar</button>'}</div>` : '';
  const entrada = o.abierto ? `<div class="ch-ord-in"><input id="ord-txt" placeholder="Ej: dale hasta el viernes · decile que el lunes no hay retiro" maxlength="1500" autocomplete="off"${dis}><button class="b sm pri" data-act="ordMandar"${dis}>${o.enviando ? '…' : 'Mandar'}</button></div>` : '';
  return `<div class="ch-ord">${bar}${o.log.length || o.enviando ? `<div class="ch-ord-log" id="ord-log">${log}</div>` : ''}${acciones}${entrada}</div>`;
}
/** Pinta el cuadro entre los mensajes y el pie, sin pisar lo que se está escribiendo. */
function ordPintar() {
  const c = UI.chat, col = $('#chat .ch-col'); if (!c || !col) return;
  let el = $('#ch-orden');
  if (!el) { el = document.createElement('div'); el.id = 'ch-orden'; col.insertBefore(el, $('#ch-pie')); }
  const h = ordHTML(); if (el.dataset.h === h) return;
  const t = $('#ord-txt'), foco = t && document.activeElement === t;
  if (t) ordEst().txt = t.value;
  el.innerHTML = h; el.dataset.h = h;
  const t2 = $('#ord-txt'); if (t2) { t2.value = ordEst().txt || ''; if (foco) t2.focus(); }
  const lg = $('#ord-log'); if (lg) lg.scrollTop = lg.scrollHeight;
}
const _chatPintarOrd = chatPintar;
chatPintar = function (scroll) { _chatPintarOrd(scroll); ordPintar(); };
const _chatPintarCabezaOrd = chatPintarCabeza; // los pendientes y pedidos cambian con la nube
chatPintarCabeza = function () { _chatPintarCabezaOrd(); ordPintar(); };
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target && e.target.id === 'ord-txt') { e.preventDefault(); ACT.ordMandar(); } });

/** Lo que se le manda a Mabel: la orden + lo último de esta charla (sin los sí/no). */
async function ordMandar(texto, mostrar) {
  const c = UI.chat, o = ordEst(); if (!c || !o || o.enviando) return;
  const f = mbFicha(c.k, mbIndice()); if (!f) return toast('Vinculá el número a una ficha primero');
  if (!navigator.onLine) return toast('Sin internet: no se puede mandar');
  const historial = o.log.filter(m => !m.error && !m.corto).slice(-8).map(m => ({ role: m.role, content: m.content }));
  o.log.push({ role: 'user', content: mostrar || texto, corto: /^(sí|no)$/.test(texto) });
  o.abierto = true; o.enviando = true; ordPintar();
  try {
    const { data, error } = await NUBE.sb.functions.invoke(ordFn(), { headers: { 'x-mabel-orden': '1' }, body: { tel: c.k, clientaId: f.c.id, texto, historial, prueba: ordPrueba() } });
    let r = data;
    if (error) { try { r = error.context && await error.context.json(); } catch (_) { r = null; } if (!r || !r.error) throw error; }
    if (UI.chat !== c) return;
    if (r.error) o.log.push({ role: 'assistant', content: '⚠️ ' + r.error, error: true });
    else o.log.push({ role: 'assistant', content: r.respuesta || 'No te entendí. ¿Me lo decís de otra forma?', confirmar: !!r.confirmar, reintentar: !!r.reintentar, corto: /^(sí|no)$/.test(texto) });
    if (/^Listo ✅/.test(r.respuesta || '')) { setTimeout(() => { if (UI.chat === c) chatTraer(true).then(() => chatPintar('abajo')); }, 1500); }
  } catch (e) { if (UI.chat === c) o.log.push({ role: 'assistant', content: '⚠️ No llegó a Mabel: ' + (e.message || e), error: true }); }
  finally { if (UI.chat === c) { o.enviando = false; ordPintar(); } }
}
const ordExtra = () => { const t = $('#ord-txt'), v = t ? t.value.trim() : ''; if (t) t.value = ''; const o = ordEst(); if (o) o.txt = ''; return v; };
Object.assign(ACT, {
  ordAbrir: () => { const o = ordEst(); if (!o) return; o.abierto = !o.abierto; ordPintar(); if (o.abierto) { const t = $('#ord-txt'); if (t) t.focus(); } },
  ordMandar: () => { const t = $('#ord-txt'), v = t ? t.value.trim() : ''; if (!v) return; ordExtra(); ordMandar(v); },
  // 👍 / 👎: lo que haya escrito en el cuadro va como detalle ("👍" + "hasta el viernes"). El motivo de la clienta no se copia: Mabel lo lee como dato.
  ordSi: () => { const x = ordExtra(); ordMandar('Respuesta positiva: decile que sí a lo que pidió en su pendiente.' + (x ? ' Detalle: ' + x : ''), '👍 Sí' + (x ? ': ' + x : '')); },
  ordNo: () => { const x = ordExtra(); ordMandar('Respuesta negativa: decile que no a lo que pidió en su pendiente, amable.' + (x ? ' Detalle: ' + x : ''), '👎 No' + (x ? ': ' + x : '')); },
  ordConfirmar: () => ordMandar('sí', '✅ Confirmar'),
  ordCancelar: () => ordMandar('no', '✖ Cancelar'),
  // Atajo al pedido, como en Despacho: vista rápida encima del chat; desde ahí «Abrir en Live» para pagos, precios y prendas.
  ordPedido: d => { if (typeof verPedidoDesp === 'function' && pedById(d.id)) verPedidoDesp(d.id); else { chatCerrar(); irPedido(d.id); } }
});
// «Abrir en Live» desde la vista rápida: primero se cierra el chat (si no, queda tapando el pedido).
const _irPedidoOrd = ACT.irPedido;
ACT.irPedido = (d, el, e) => { if (UI.chat) { closeModal(); chatCerrar(); } return _irPedidoOrd(d, el, e); };
