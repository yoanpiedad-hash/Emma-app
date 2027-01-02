'use strict';
/* ══════════════════════════════════════════════════════════════
   EMMA PEDIDOS · NUEVAS SIN CONTESTAR (02/01)
   Arriba de Mabel → Derivados, el día de pago de 16:30 a la hora del R1 automático (17:30): clientas NUEVAS (sin pedidos de vivos anteriores ni historial viejo)
   con el total mandado, sin pagar y que no escribieron nada desde el total. El botón abre WhatsApp con el texto ya escrito:
   NO manda solo, lo manda Yanaina. Después del toque queda p.nuevaEscrita = { ts, por } y baja al final.
   Apagado salvo config.nuevasCalladas = { activo: true }. La misma llave hace que el R1 automático de ese día no le salga a la que
   el equipo YA LE ESCRIBIÓ (lo mira en los mensajes, no en este botón): whatsapp-recordatorios/nuevas.ts. Mismas reglas en los dos lados.
   Se carga al final (usa cierre.js, live.js y mabeltab.js).
   ══════════════════════════════════════════════════════════════ */
const NUEVAS_DESDE = '16:30';
const nuevasHasta = () => { const r = cfgN('recordatorios', null); return (r && r.r1 && r.r1.auto) || '17:30'; };   // desde ahí ya les sale el R1: no se les escribe dos veces
// Le habló a ella (audio, pregunta o nº de pedido); una difusión del vivo no cuenta. Igual que leHablo en nuevas.ts.
const nuevasLeHablo = m => { const t = String(m.texto || ''); return m.tipo === 'audio' || (/[?]|#\s*\d/.test(t) && !/\b(en vivo|el vivo|live)\b/i.test(t)); };
const NUEVAS_AUTO = /Gracias por elegir Emma Indumentaria|mensaje autom[aá]tico de Emma|me confirm[aá]s con un S[ÍI]|Formas de pago/i; // igual que AUTOMATICO de Mabel
UI.nuevas = { ts: 0, chats: null, error: '', cargando: false };   // chats: telKey → { ins: [ms], ecos: [ms] }

const nuevasOn = () => { const c = cfgN('nuevasCalladas', null), h = horaAhora(); return !!(c && c.activo === true) && h >= NUEVAS_DESDE && h < nuevasHasta(); };
/** Nueva = ninguna ficha con ese teléfono tiene historial viejo ni un pedido de un vivo anterior a esa fecha. */
function esNueva(k, fecha) {
  const cs = DB.clientes.filter(c => c.telKey === k), ids = new Set(cs.map(c => c.id));
  if (cs.some(c => (c.historialViejo || []).length)) return false;
  return !DB.lives.some(l => !l.borrado && String(l.fecha || '') < fecha && (l.pedidos || []).some(p => !p.borrado && ids.has(p.clienteId)));
}
/** Nuevas con el total mandado e impagas de los vivos que pagan hoy, una por teléfono. Falta mirar los mensajes (nuevasLista). */
function nuevasCandidatas() {
  const hoy = hoyISO(), m = new Map(), fuera = new Set();
  const equipo = new Set((cfgN('equipoNumeros', []) || []).map(x => telKey(x && x.tel)));
  for (const l of DB.lives) {
    if (l.borrado || l.tipo === 'ventas' || l.fechaPagoISO !== hoy) continue;
    for (const p of l.pedidos || []) {
      if (p.borrado || p.cambio || !(p.prendas && p.prendas.length) || !['pendiente', 'listo', 'guardado'].includes(p.estado) || pagado(p)) continue;
      const c = cliById(p.clienteId); if (!c) continue;
      const k = c.tel ? telKey(c.tel) : ''; if (k.length !== 8 || equipo.has(k)) continue;
      const retiraEn = (p.retiroCuando && p.retiroCuando.fecha) || '';
      if (!p.totalAPI || esPlazoLibre(p) || c.plazoLibre || p.cadeteCobraTodo || pagoAlRetirar(p) || retiraEn >= hoy || parcialP(p) > 0 || comprobanteDe(p)
        || (p.guardadoSinPagar && (!p.guardadoSinPagar.hasta || p.guardadoSinPagar.hasta >= hoy))) { fuera.add(k); continue; }
      if (!m.has(k)) m.set(k, { k, c, ps: [], fecha: '' });
      const g = m.get(k); g.ps.push(p); if (String(l.fecha || '') > g.fecha) g.fecha = String(l.fecha || '');
    }
  }
  return [...m.values()].filter(g => !fuera.has(g.k) && esNueva(g.k, g.fecha));
}
/** La lista: sin escribir primero; las que ya se les escribió (con el botón o directo desde el celular), al final. null = todavía no se miraron los mensajes. */
function nuevasLista() {
  const ch = UI.nuevas.chats; if (!ch) return null;
  return nuevasCandidatas().filter(g => ch.has(g.k)).map(g => {
    const { ins, ecos } = ch.get(g.k), tot = g.ps.map(p => Date.parse(p.totalAPI));
    const toque = g.ps.map(p => p.nuevaEscrita).filter(Boolean).sort((a, b) => String(b.ts).localeCompare(String(a.ts)))[0] || null;
    const eco = ecos.filter(x => x > Math.max(...tot)).sort((a, b) => b - a)[0];
    return Object.assign(g, { callada: !ins.some(x => x > Math.min(...tot)), abierta: ins.some(x => x > Date.now() - 864e5),
      escrita: toque || (eco ? { ts: new Date(eco).toISOString(), por: 'el celular' } : null), total: g.ps.reduce((s, p) => s + calc(p).total, 0) });
  }).filter(g => g.callada).sort((a, b) => (a.escrita ? 1 : 0) - (b.escrita ? 1 : 0) || a.ps[0].num - b.ps[0].num);
}
/** Trae los mensajes de las candidatas desde el total (y de las últimas 24 h, para la ventana). Cada 2 minutos como mucho. */
async function nuevasTraer() {
  const N = UI.nuevas;
  if (!nuevasOn() || N.cargando || Date.now() - N.ts < 120e3 || typeof NUBE === 'undefined' || !NUBE.sb) return;
  const cs = nuevasCandidatas(); N.ts = Date.now();
  if (!cs.length) { N.chats = new Map(); N.error = ''; return; }
  N.cargando = true;
  try {
    const ch = new Map(cs.map(g => [g.k, { ins: [], ecos: [] }]));
    const desde = new Date(Math.min(Date.now() - 864e5, ...cs.flatMap(g => g.ps.map(p => Date.parse(p.totalAPI))))).toISOString();
    for (let i = 0; i < cs.length; i += 10) {
      const { data, error } = await NUBE.sb.from('mabel_mensajes').select('tel_key,direccion,tipo,texto,creado').in('tel_key', cs.slice(i, i + 10).map(g => g.k)).in('direccion', ['in', 'echo']).gt('creado', desde).order('creado', { ascending: false }).limit(1000);
      if (error) throw new Error(error.message);
      (data || []).forEach(m => {
        const x = ch.get(m.tel_key), t = Date.parse(m.creado), tipo = String(m.tipo || 'text'); if (!x) return;
        if (m.direccion === 'in') { if (!['system', 'ephemeral'].includes(tipo)) x.ins.push(t); }
        else if (!['edit', 'revoke', 'reaction', 'unsupported', 'system', 'ephemeral'].includes(tipo) && !NUEVAS_AUTO.test(String(m.texto || '')) && nuevasLeHablo(m)) x.ecos.push(t);
      });
    }
    N.chats = ch; N.error = '';
  } catch (e) { N.chats = null; N.error = String(e.message || e); }
  finally { N.cargando = false; }
  nuevasPintar(); pintarAvisosMabel();
}
function textoNueva(ps) {
  const n = ps.map(p => p.num).sort((a, b) => a - b);
  return n.length < 2 ? `Hola bella! Vi que te quedó el pedido #${n[0]} apartado 💛 ¿Lo pasás a buscar o te lo mando?`
    : `Hola bella! Vi que te quedaron los pedidos #${nombresPedidos(ps)} apartados 💛 ¿Los pasás a buscar o te los mando?`;
}
function nuevasHTML() {
  if (!nuevasOn()) return '';
  const ls = nuevasLista(), tit = n => `<div class="card-t">💛 Nuevas sin contestar${n ? ` (${n})` : ''}</div>`;
  if (!ls) return UI.nuevas.error ? `<div class="card">${tit(0)}<div class="small muted">No se pudo mirar quién escribió. Se prueba de nuevo en un rato.</div></div>` : '';
  if (!ls.length) return '';
  return `<div class="card">${tit(ls.filter(g => !g.escrita).length)}
    <div class="small muted">Primera compra, pagan hoy y no escribieron nada desde el total. El botón abre WhatsApp con el mensaje escrito: lo mandás vos. Si no le escribís, le llega el recordatorio de siempre.</div>
    ${ls.map(g => `<div class="dv${g.escrita ? ' res' : ''}"><div class="row" style="align-items:flex-start"><div class="grow"><b>${nomAlias(g.c)}</b> ${g.ps.map(p => `<button class="b sm" data-act="irPedido" data-id="${p.id}" title="Abrir el pedido">#${p.num}</button>`).join('')}</div><b class="mono">${fmt(g.total)}</b></div>
      <div class="dv-chips">${g.abierta ? '<span class="chip ok">🟢 Ventana de 24 h abierta</span>' : '<span class="chip pe" title="Desde el celular se le puede escribir igual. Mabel no puede hasta que ella conteste.">⏱️ Ventana de 24 h cerrada</span>'}${g.escrita ? `<span class="chip">✍️ Escrita ${horaCorta(g.escrita.ts)} · ${esc(String(g.escrita.por || '').split('@')[0])}</span>` : ''}</div>
      <div class="row mt"><button class="b sm${g.escrita ? '' : ' wa'}" data-act="nuevaWA" data-k="${esc(g.k)}">📱 ${g.escrita ? 'Abrir de nuevo' : 'Escribirle'}</button><button class="b sm" data-act="mbVerChat" data-tel="${esc(g.k)}">💬 Chat</button></div></div>`).join('')}</div>`;
}
function nuevasPintar() {
  const der = $('#mbt-deriv'); if (!der) return;
  let el = $('#mbt-nuevas');
  if (!el) { el = document.createElement('div'); el.id = 'mbt-nuevas'; ($('#mbt-dq') || der).before(el); }
  el.hidden = UI.mb.sub !== 'derivados';
  const h = nuevasHTML(); if (el.dataset.h !== h) { el.innerHTML = h; el.dataset.h = h; }
}
ACT.nuevaWA = d => {
  const g = (nuevasLista() || []).find(x => x.k === d.k); if (!g) { toast('Ya contestó o pagó: no hace falta escribirle'); return render(); }
  if (!abrirWA(g.c.tel, textoNueva(g.ps))) return;
  const marca = { ts: ahoraISO(), por: quien() };
  g.ps.forEach(p => { p.nuevaEscrita = marca; }); guardar(); render();
};
const _renderMabel_nv = renderMabel;
renderMabel = function () { _renderMabel_nv(); try { nuevasPintar(); nuevasTraer(); } catch (e) { console.warn(e); } };
// Cartel arriba mientras quede alguna sin escribir
const _avisosMabelHTML_nv = avisosMabelHTML;
avisosMabelHTML = function () {
  let h = _avisosMabelHTML_nv();
  try { const n = nuevasOn() ? (nuevasLista() || []).filter(g => !g.escrita).length : 0; if (n) h += `<div class="mb-av"><span class="grow">💛 ${n} clienta${n > 1 ? 's nuevas' : ' nueva'} sin contestar el total</span><button class="b sm" data-act="mbIrDerivados">Ver</button></div>`; } catch (e) { console.warn(e); }
  return h;
};
setInterval(() => { try { if (!document.hidden) nuevasTraer(); if (UI.tab === 'mabel') nuevasPintar(); } catch (_) {} }, 60e3);
