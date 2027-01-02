// node herramientas/prueba-fichas-promo.js
// Fichas por prenda en lugar de "Promo 2x1500 / 2x1000" (herramientas/sql/20270102_fichas_promo_por_prenda.sql, sin correr):
// compara el total de hoy (todo con la ficha genérica) con el total mezclando fichas nuevas, con el cálculo de la app (promos.js)
// y con la copia de Mabel (tools.ts). Necesita Node 22.13 o más nuevo.
const fs = require('fs'), path = require('path'), { stripTypeScriptTypes } = require('module');
const { calcularPedido } = require('../promos.js');
// Mabel: se toma calcPedido tal cual está en el archivo
const ts = fs.readFileSync(path.join(__dirname, '../supabase/functions/whatsapp-webhook/tools.ts'), 'utf8');
const src = ts.slice(ts.indexOf('export function calcPedido'), ts.indexOf('const plata = (n: any)')).replace('export ', '').replace('MODELO_DE.get(id)', 'null');
const calcMabel = new Function('hoyUY', 'plata', stripTypeScriptTypes(src) + '; return calcPedido;')(() => '2027-01-05', n => '$' + n);

const G15 = 'mdmy91otos7ue6', G10 = 'mdmy91ototah7t';
const N15 = ['a', 'b', 'c', 'd', 'e'].map(x => 'mdzpr15' + x), N10 = ['a', 'b', 'c'].map(x => 'mdzpr10' + x);
// Los combos como están hoy en la base (orden por id: de 20 a 3 y al final el de 2)
function combos(ini, unidad, modelos) {
  const r = [];
  for (let n = 20; n >= 2; n--) r.push({ id: ini + String(20 - n).padStart(2, '0'), tipo: 'combo', n, x: n * unidad, m: 1, modo: 'pct', valor: 0, activa: true, desde: null, hasta: null, liveId: null, nombre: n + 'x' + n * unidad, modelos });
  return r;
}
const HOY = [...combos('prmy8a', 750, [G15]), ...combos('prmy8b', 500, [G10])];
const NUEVO = [...combos('prmy8a', 750, [G15, ...N15]), ...combos('prmy8b', 500, [G10, ...N10])];
const precioDe = m => (m === G15 || N15.includes(m) ? 990 : 590);

const prenda = (m, qty) => ({ stockId: m, nombre: m, precio: precioDe(m), precioLista: precioDe(m), qty });   // en la prueba, el id de stock es el del modelo
function agrupar(ms) { const r = []; for (const m of ms) { const x = r.find(y => y.stockId === m); if (x) x.qty++; else r.push(prenda(m, 1)); } return r; }
const aMano = { stockId: null, codigo: null, nombre: 'SHORT T.46', precio: 1200, precioLista: 1200, qty: 1 };
function total(prendas, promos, pct, vip) {
  const a = calcularPedido({ prendas }, { promos, modeloDe: s => s, liveId: 'L', hoy: '2027-01-05', livePct: pct, vipPct: vip }).total;
  const b = calcMabel({ prendas, liveId: 'L', promoCalc: { fecha: '2027-01-05', promos, vipPct: vip } }, { datos: { descuento: pct } }, s => s).total;
  return [a, b];
}
let ok = 0, mal = 0;
const t = (n, c, x, callado) => { c ? ok++ : mal++; if (!c || !callado) console.log((c ? '✅ ' : '❌ ') + n + (c ? '' : ' → ' + JSON.stringify(x))); };
let semilla = 7; const azar = k => { semilla = (semilla * 1103515245 + 12345) % 2147483648; return Math.floor(semilla / 65536) % k; };

for (const [nom, G, N, unidad] of [['$1.500', G15, N15, 750], ['$1.000', G10, N10, 500]]) for (const cant of [1, 2, 3, 5, 20]) {
  const [hoy, mabHoy] = total(agrupar(Array(cant).fill(G)), HOY, 0, 0);
  const [nue, mabNue] = total(agrupar(Array.from({ length: cant }, (_, i) => N[i % N.length])), NUEVO, 0, 0);
  const esperado = cant === 1 ? precioDe(G) : cant * unidad;
  t(`Promo ${nom}, ${cant} mezclada${cant > 1 ? 's' : ''}: hoy $${hoy} = nuevas $${nue} (Mabel $${mabNue})`, hoy === nue && nue === esperado && mabHoy === hoy && mabNue === nue, { hoy, nue, mabHoy, mabNue, esperado });
}
// De 0 a 45 de cada promo, mezcla al azar de nuevas y genérica, más una escrita a mano con talle, con y sin descuento del vivo y VIP
for (let k = 0; k < 2000; k++) {
  const a = azar(46), b = azar(46), pct = [0, 10][azar(2)], vip = [0, 5][azar(2)];
  const antes = [...Array(a).fill(G15), ...Array(b).fill(G10)];
  const despues = [...Array.from({ length: a }, () => [G15, ...N15][azar(6)]), ...Array.from({ length: b }, () => [G10, ...N10][azar(4)])];
  const x = total([...agrupar(antes), aMano], HOY, pct, vip), y = total([...agrupar(despues), aMano], NUEVO, pct, vip);
  t(`azar ${a}+${b}`, x[0] === y[0] && x[1] === y[1] && x[0] === x[1], { a, b, pct, vip, x, y }, true);
}
t('Pedido de antes con 1 genérica, al que se le suma 1 JEAN nueva = $1.500', total([prenda(G15, 1), prenda(N15[0], 1)], NUEVO, 0, 0).every(v => v === 1500));
t('Si NO se suman al combo, pierden la promo (1 JEAN + 1 SHORT = $1.980)', total([prenda(N15[0], 1), prenda(N15[1], 1)], HOY, 0, 0).every(v => v === 1980));
console.log(`\n${ok} de ${ok + mal} OK`); process.exit(mal ? 1 : 0);
