'use strict';
/* ══════════════════════════════════════════════════════════════
   EMMA PEDIDOS · TALLE EN LAS PRENDAS ESCRITAS A MANO (2/1)
   - Al cargar una prenda sin código de stock aparece una fila de botones (36 a 56, S a XXL, Único): un toque agrega " T.46" al nombre,
     igual que la descripción de stock. Por eso sale solo en el total de la clienta, la etiqueta y Despacho. Otro toque lo saca.
   - Es opcional: Enter funciona igual que siempre. Si a una prenda de abajo le falta el talle, se ve en amarillo y no frena nada.
   - Ya cargada, el talle se corrige tocándolo en la lista del pedido abierto.
   - Solo cambia el nombre: ni precio, ni stock, ni promos (las promos van por modelo de stock, y lo escrito a mano no tiene).
   Llave: config.tallesBotones (apagada por defecto; se prende en Config). Apagada, la app queda igual que antes.
   Se carga al final (envuelve qlHTML, qlInput, qlElegir, qlConfirmar y renderCarga, que ya pisaron pedidos4.js, stock.js y distrito.js).
   ══════════════════════════════════════════════════════════════ */
const TALLES_BTN = ['36', '38', '40', '42', '44', '46', '48', '50', '52', '54', '56', 'S', 'M', 'L', 'XL', 'XXL', 'Único'];
const talOn = () => { try { return DB.config.tallesBotones === true; } catch (e) { return false; } };
const esManualPr = pr => !!pr && !pr.stockId && !pr.codigo;   // las de Distrito no tienen stockId pero sí código
/** ¿Es una prenda de abajo? (con los errores de tipeo más comunes). Una campera o camisa de jean no cuenta. */
function esDeAbajo(nom) {
  const n = norm(nom);
  if (/\b(camp|camis|chaq|chal|vesti|calzado)/.test(n)) return false;
  return /\b(jea|jen|jan|bagg?y|chupin|cargo|sho|shi|berm|bemu|bermu|vermu|poll|panta|pala[sz]|calza)/.test(n);
}
/** Talle que ya dice el nombre y el nombre sin él: "SHORT T.46", "short t46", "jean talle 46" y, si es de abajo, "JEAN 46". */
function partirTalle(nom) {
  const s = String(nom || '').trim();
  const m = /^(.*\S)\s+(?:t\.\s*|t|talle\s+)(\d{2}|xs|s|m|l|xl|xxl|[uú]nico)$/i.exec(s) || (esDeAbajo(s) && /^(.*\S)\s+(3[468]|4[02468]|5[0246]|s|m|l|xl|xxl)$/i.exec(s));
  if (!m) return { base: s, talle: '' };
  return { base: m[1], talle: TALLES_BTN.find(t => norm(t) === norm(m[2])) || m[2].toUpperCase() };
}
/** El nombre con ese talle; si ya lo tenía, se lo saca. */
function nombreConTalle(nom, t) { const x = partirTalle(nom); return x.talle === t ? x.base : x.base + ' T.' + t; }

(() => {
  const st = document.createElement('style');
  st.textContent = `
.tal{display:flex;flex-wrap:wrap;gap:5px;align-items:center;margin-top:8px}
.tal[hidden]{display:none}
.tal .lb2{font-size:12.5px;color:var(--mu);font-weight:600;flex:none}
.tal .b{padding:8px 4px;min-width:40px;font-size:13px;border-radius:8px;touch-action:manipulation}
.tal .b.on{background:var(--ac);border-color:var(--ac);color:#fff}
.tal.falta .lb2{color:var(--pe)}.tal.falta .b{border-color:var(--pe)}
.tal-c{display:inline-flex;margin-top:3px;border:1px solid var(--bd);background:transparent;color:var(--mu);border-radius:6px;font:600 11.5px var(--sans);padding:4px 8px;cursor:pointer}
.tal-c.falta{background:var(--pe2);border-color:var(--pe);color:var(--pe)}
@media(max-width:560px){.tal:not([hidden]){display:grid;grid-template-columns:repeat(6,1fr)}.tal .lb2{grid-column:1/-1}.tal .b{min-width:0}.tal .b[data-t="S"]{grid-column-start:1}}
.lv .pr.ct{display:flex;gap:1mm}.lv .pr.ct span{overflow:hidden;text-overflow:ellipsis}.lv .pr.ct b{flex:none}
`;
  document.head.appendChild(st);
})();
// tabindex -1: el Tab sigue yendo de prenda a precio y a cantidad como siempre
const talBotones = (act, datos, nom) => { const { talle } = partirTalle(nom); return `<span class="lb2">${talle ? 'Talle' : esDeAbajo(nom) ? '⚠️ ¿Qué talle es?' : 'Talle (si querés)'}</span>` + TALLES_BTN.map(t => `<button type="button" tabindex="-1" class="b${t === talle ? ' on' : ''}" data-act="${act}" ${datos} data-t="${t}">${t}</button>`).join(''); };
const talClase = nom => 'tal' + (!partirTalle(nom).talle && esDeAbajo(nom) ? ' falta' : '');

// ─── Al cargar ────────────────────────────────────────────────
const _qlHTMLTal = qlHTML, _qlInputTal = qlInput, _qlElegirTal = qlElegir, _qlConfirmarTal = qlConfirmar;
qlHTML = px => _qlHTMLTal(px) + `<div id="${px}-tal" hidden></div>`;
/** Nombre que se está por cargar a mano ('' si es de stock, de Distrito, un código o no hay nada). */
function talNombre(px) {
  const st = QL[px]; if (!st) return '';
  if (st.sel) return esManualPr(st.sel) ? st.sel.nombre : '';
  const q = $('#' + px + '-txt').value.trim();
  return /[a-z]{2}/i.test(q) ? q : '';
}
function talPintar(px, ver) {
  const el = document.getElementById(px + '-tal'); if (!el) return;
  const nom = ver && talOn() ? talNombre(px) : '';
  el.hidden = !nom;
  el.className = talClase(nom);
  el.innerHTML = nom ? talBotones('talQl', `data-px="${px}"`, nom) : '';
}
qlInput = function (px) { const r = _qlInputTal(px); talPintar(px, false); return r; };
qlElegir = function (px, it) { const r = _qlElegirTal(px, it); talPintar(px, true); return r; };
qlConfirmar = function (px) { const r = _qlConfirmarTal(px); talPintar(px, true); return r; };
// Escribió la prenda y tocó el precio sin dar Enter
document.addEventListener('focusin', e => { const px = e.target.dataset && e.target.dataset.qlp; if (px && talOn()) talPintar(px, true); });
// El toque en un talle no le saca el foco al precio (en el celular, no se cierra el teclado)
document.addEventListener('mousedown', e => { if (e.target.closest('.tal .b')) e.preventDefault(); });

// ─── Ya cargada: ver, corregir o sacar el talle ───────────────
const _renderCargaTal = renderCarga;
renderCarga = function () {
  _renderCargaTal();
  const p = UI.cargaId && pedById(UI.cargaId); if (!p || !talOn()) return;
  const ab = UI.talPr;
  document.querySelectorAll('#cr-head .pr').forEach((fila, i) => {
    const pr = p.prendas[i], n = fila.querySelector('.pr-n'); if (!n || !esManualPr(pr)) return;
    const { talle } = partirTalle(pr.nombre), datos = `data-id="${esc(p.id)}" data-i="${i}"`;
    n.insertAdjacentHTML('beforeend', `<div><button type="button" class="tal-c${!talle && esDeAbajo(pr.nombre) ? ' falta' : ''}" data-act="talAbrir" ${datos}>${talle ? '✎ Talle ' + esc(talle) : esDeAbajo(pr.nombre) ? '⚠️ Falta el talle' : '+ Talle'}</button></div>`);
    if (ab && ab.id === p.id && ab.i === i && ab.nombre === pr.nombre) fila.insertAdjacentHTML('afterend', `<div class="${talClase(pr.nombre)} mb">${talBotones('talPr', datos, pr.nombre)}</div>`);
  });
};
Object.assign(ACT, {
  talQl: d => {
    const st = QL[d.px], nom = talNombre(d.px); if (!nom) return;
    const nuevo = nombreConTalle(nom, d.t), pre = $('#' + d.px + '-pre');
    st.sel = Object.assign({ stockId: null, codigo: null, precioLista: null }, st.sel, { nombre: nuevo });
    $('#' + d.px + '-txt').value = nuevo;
    talPintar(d.px, true); pre.focus();
  },
  talAbrir: d => {
    const p = pedById(d.id), pr = p && p.prendas[+d.i], ab = UI.talPr; if (!pr) return;
    UI.talPr = ab && ab.id === d.id && ab.i === +d.i && ab.nombre === pr.nombre ? null : { id: d.id, i: +d.i, nombre: pr.nombre };
    renderCarga();
  },
  talPr: d => {
    const p = pedById(d.id), pr = p && p.prendas[+d.i], ab = UI.talPr;
    if (!pr || !esManualPr(pr) || !ab || ab.nombre !== pr.nombre) { UI.talPr = null; return render(); }   // cambió en otro equipo mientras tanto
    pr.nombre = nombreConTalle(pr.nombre, d.t); UI.talPr = null;
    guardar(); render();
  },
  talCfg: d => { saveConfig({ tallesBotones: d.v === '1' }); talPintarCfg(); render(); toast(d.v === '1' ? '✓ Botones de talle prendidos' : 'Botones de talle apagados'); }
});

// ─── Etiqueta del live: el talle no se corta aunque el nombre sea largo ───
function talEtiqueta(nom) {
  const { base, talle } = partirTalle(nom);
  return talOn() && talle ? `<div class="pr ct"><span>${esc(base)}</span><b>T.${esc(talle)}</b></div>` : `<div class="pr">${esc(nom)}</div>`;
}

// ─── Config: prender y apagar (vale para todos los equipos) ───
function talPintarCfg() {
  const panel = document.getElementById('p-config'); if (!panel) return;
  let el = document.getElementById('cf-talle');
  if (!el) { el = document.createElement('div'); el.className = 'card'; el.id = 'cf-talle'; panel.insertBefore(el, panel.firstChild); }
  const on = talOn();
  el.innerHTML = `<div class="card-t">📏 Botones de talle al cargar (todos los equipos)</div>
    <p class="small muted mb">Cuando cargás una prenda escrita a mano, aparecen los talles para tocar uno. Queda en el nombre (ej.: SHORT T.46) y sale en el total de la clienta, la etiqueta y Despacho. No es obligatorio.</p>
    <div class="row"><button class="b seg${on ? ' on' : ''}" data-act="talCfg" data-v="1">✓ Prendidos</button><button class="b seg${on ? '' : ' on'}" data-act="talCfg" data-v="0">Apagados</button></div>`;
}
const _renderConfigTal = renderConfig;
renderConfig = function () { _renderConfigTal(); talPintarCfg(); };
