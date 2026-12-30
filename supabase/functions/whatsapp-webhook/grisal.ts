// GrisalExpress (cadetería): reglas de diciembre y lectura del correo de envíos no entregados (09/12/2026).
// Archivo sin base ni red (se prueba con node). Lo usan Mabel (tools.ts, app.ts, envios.ts) y la función grisal-envios.
import { BARRIOS_GRISAL } from './barrios.ts';

// ─── Período de las condiciones de diciembre ─────────────────────
// Del 9/12/2026 al 6/1/2027 Mabel dice la franja de la zona. Desde el 7/1 vuelve la regla vieja ("Grisal avisa por WhatsApp
// cerca de las 17"; está en prompt.ts y no se borró). Para extender o terminar antes: cambiar estas fechas.
// 30/12 (Auditoría, Yoan 28/12): las franjas siguen iguales después del 6/1, salvo que Grisal avise otra cosa (entonces se pone acá la fecha de fin).
export const GRISAL_DIC = { desde: '2026-12-09', hasta: '2099-12-31' };
export const enDiciembre = (fecha: string) => fecha >= GRISAL_DIC.desde && fecha <= GRISAL_DIC.hasta;
/** Días sin cadetería (no entrega ni retira). */
export const SIN_CADETERIA = ['2026-12-25', '2027-01-01'];
// 30/12 (Yoan): feriados en que tampoco sale ninguna agencia (DAC, Núñez, Correo). No es una pausa: no se dice que el equipo está de viaje.
export const FERIADOS_ENVIO = ['2026-12-25', '2027-01-01'];
/** Días en que Grisal recibe hasta las 11 y entrega hasta las 18. */
export const DIAS_CORTOS = ['2026-12-24', '2026-12-31'];

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
export const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
export const diaTxt = (f: string) => { const d = new Date(f + 'T12:00:00Z'); return DIAS[d.getUTCDay()] + ' ' + d.getUTCDate() + '/' + (d.getUTCMonth() + 1); };
export const sumarDias = (f: string, n: number) => { const d = new Date(f + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const diaSemana = (f: string) => new Date(f + 'T12:00:00Z').getUTCDay();
/** ¿La cadetería entrega ese día? (no domingos, ni 25/12 ni 1/1) */
export const entregaCadete = (f: string) => diaSemana(f) !== 0 && !SIN_CADETERIA.includes(f);
/** Primer día con cadetería desde `f` (incluido). */
export function proxDiaCadete(f: string) { let d = f; for (let i = 0; i < 10 && !entregaCadete(d); i++) d = sumarDias(d, 1); return d; }

// ─── Zonas y franjas ─────────────────────────────────────────────
// Zona céntrica: entrega en el día, de 15 a 21. Resto de Montevideo: de 17 a 22 (el día de salida).
const CENTRICOS = new Set(['ciudad vieja', 'centro', 'barrio sur', 'palermo', 'cordon']);
// Canelones: lo que en la lista de barrios de Grisal viene desde "Canelones" en adelante, más otras localidades comunes.
const CANELONES = (() => {
  const i = BARRIOS_GRISAL.indexOf('Canelones');
  const s = new Set((i >= 0 ? BARRIOS_GRISAL.slice(i) : []).map(norm));
  ['canelones', 'atlantida', 'salinas', 'pinamar', 'marindia', 'neptunia', 'parque del plata', 'la floresta', 'costa azul', 'sauce', 'santa lucia', 'tala', 'san ramon', 'suarez', 'joaquin suarez',
    'empalme olmos', 'san jacinto', 'migues', 'soca', 'santa rosa', 'san bautista', 'los cerrillos', 'aguas corrientes', 'juanico', 'las toscas', 'cuchilla alta', 'el pinar', 'shangrila', 'ciudad de la costa',
    'solymar', 'lagomar', 'barros blancos', 'paso carrasco', 'colonia nicolich', 'la paz', 'las piedras', 'progreso', 'pando', 'toledo'].forEach((x) => s.add(x));
  return s;
})();
export type Zona = 'centrica' | 'resto' | 'canelones' | '';
/** Zona de un barrio (o de un texto con el barrio o la ciudad). '' = no se sabe. */
export function zonaDe(barrio: unknown, ...otros: unknown[]): Zona {
  for (const t of [barrio, ...otros]) {
    const b = norm(t); if (!b) continue;
    if (/\bcanelones\b/.test(b)) return 'canelones';
    const partes = b.split(/\s*[\/,]\s*/).filter(Boolean);
    if (partes.some((p) => CANELONES.has(p)) || CANELONES.has(b)) return 'canelones';
    if (partes.some((p) => CENTRICOS.has(p)) || CENTRICOS.has(b)) return 'centrica';
  }
  return norm(barrio) ? 'resto' : '';
}
/** Franja de entrega de la zona ese día ("15 a 21 hs"). Sin zona: las dos. */
export function franjaTxt(zona: Zona, fecha = ''): string {
  if (DIAS_CORTOS.includes(fecha)) return zona === 'centrica' ? '15 a 18 hs' : zona === 'resto' ? '17 a 18 hs' : '15 a 18 hs (ese día entregan hasta las 18)';
  if (zona === 'centrica') return '15 a 21 hs';
  if (zona === 'resto') return '17 a 22 hs';
  return '15 a 21 hs en la zona céntrica o de 17 a 22 hs en el resto de Montevideo';
}
/** Hora (HH:MM) en que termina la franja de la zona ese día. */
export const finFranja = (zona: Zona, fecha = '') => DIAS_CORTOS.includes(fecha) ? '18:00' : zona === 'centrica' ? '21:00' : '22:00';

// ─── Dirección ───────────────────────────────────────────────────
// Hace falta número de puerta. "18 de Julio y Ejido" (dos calles) no sirve. Sin número de puerta, vale con cómo llegar (referencias).
const NOMBRE_CON_NUMERO = /\b\d{1,2}\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|setiembre|septiembre|octubre|noviembre|diciembre)\b/gi;
const PARTES_INTERNAS = /\b(apto|apt|ap|apartamento|dpto|depto|departamento|piso|block|bloque|torre|casa|unidad|local|oficina|of|esc|escalera|puerta)\.?\s*[#nº°]*\s*[\w-]+/gi;
const ASENT = /\b(manzana|mz|solar|sol|lote|padron|padrón|km|kilometro|kilómetro|ruta|camino)\.?\s*[#nº°]*\s*\d+/gi;
export function revisarDireccion(dir: unknown): { ok: boolean; numero: boolean; dosCalles: boolean } {
  let s = ' ' + String(dir ?? '').replace(NOMBRE_CON_NUMERO, ' calle ').replace(PARTES_INTERNAS, ' ').replace(ASENT, ' ') + ' ';
  s = s.replace(/\b(bvar|bulevar|av|avda|avenida|calle|pasaje|psje|gral|general|dr|ing)\.?\s/gi, ' ');
  const numero = /(\b(n[º°.]?|nro\.?|numero|número|#)\s*\d{1,5}\b)|(\p{L}\.?\s+\d{2,5}(?!\s*(de|hs|h)\b)\b)|(^|\s)\d{3,5}(\s|$)/iu.test(s) || /\b\d{1,5}\s*bis\b/i.test(s);
  const dosCalles = !numero && /\s(y|e|esq|esquina|casi|entre)\.?\s/i.test(s);
  return { ok: numero, numero, dosCalles };
}

// ─── Teléfono ────────────────────────────────────────────────────
export const telKey8 = (s: unknown) => String(s ?? '').replace(/\D/g, '').slice(-8);
/** Celular uruguayo válido (09XXXXXXX) o fijo de Montevideo (2XXXXXXX). */
export const telValido = (s: unknown) => { const k = String(s ?? '').replace(/\D/g, '').replace(/^598/, '').replace(/^0/, ''); return /^9\d{7}$/.test(k) || /^2\d{7}$/.test(k); };

// ─── Correo de Grisal: "Resumen de envíos que no fueron entregados hoy, DD/MM/AAAA" ───
// Es una lista de casos abiertos (no un resumen del día). Un bloque numerado por envío: nombre, dirección, barrio, teléfono,
// monto a cobrar, "Estado: [estado] [día]" y, en No entregado, la razón (todavía no vimos ninguna: se lee de forma flexible).
export type Bloque = { n: number; nombre: string; direccion: string; barrio: string; tel: string; telKey: string; monto: number | null; orden: string;
  estado: 'no_entregado' | 'reprogramado' | 'otro'; estadoTxt: string; dia: string; fecha: string; razon: string; texto: string };
export type Correo = { fecha: string; bloques: Bloque[]; vacio: boolean; texto: string };

const ENT: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', uuml: 'ü', ordm: 'º', deg: '°', ndash: '–', mdash: '—' };
export function htmlATexto(html: string): string {
  return String(html || '')
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d|table|ol|ul)>/gi, '\n').replace(/<\/t[dh]>/gi, ' ').replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&([a-z]+);/gi, (m, k) => ENT[k] ?? m)
    .replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n').trim();
}
const ETQ: [keyof Bloque | 'cliente', RegExp][] = [
  ['nombre', /^(nombre|cliente|clienta|destinatari[oa]|recibe)\b/i], ['direccion', /^(direcci[oó]n|domicilio|calle)\b/i], ['barrio', /^(barrio|zona|localidad)\b/i],
  ['tel', /^(tel[eé]fono|tel|cel|celular|whatsapp|contacto)\b/i], ['monto', /^(monto|importe|cobrar|a cobrar|total)\b/i], ['estado', /^estado\b/i],
  ['razon', /^(raz[oó]n|motivo|observaci[oó]n(es)?|comentario|nota|detalle)\b/i], ['orden', /^(n[º°ro.]*\s*(de\s*)?orden|orden|nro|n[º°]|pedido|c[oó]digo)\b/i],
];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'setiembre', 'octubre', 'noviembre', 'diciembre'];
/** Fecha (AAAA-MM-DD) del día de reprogramación, a partir del texto ("jueves", "10/12", "jueves 10/12", "mañana") y la fecha del correo. */
export function fechaDeDia(txt: string, base: string): string {
  const t = norm(txt); if (!t || !base) return '';
  const m = t.match(/(\d{1,2})\s*[\/\-.]\s*(\d{1,2})(?:\s*[\/\-.]\s*(\d{2,4}))?/);
  if (m) {
    let y = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : +base.slice(0, 4);
    const mm = +m[2], dd = +m[1];
    if (!m[3] && mm < +base.slice(5, 7) - 6) y++;   // diciembre → enero
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) return y + '-' + String(mm).padStart(2, '0') + '-' + String(dd).padStart(2, '0');
  }
  const mt = t.match(/(\d{1,2})\s+de\s+([a-z]+)/);
  if (mt && MESES.includes(mt[2].replace('septiembre', 'setiembre'))) { const mm = MESES.indexOf(mt[2].replace('septiembre', 'setiembre')) + 1; let y = +base.slice(0, 4); if (mm < +base.slice(5, 7) - 6) y++; return y + '-' + String(mm).padStart(2, '0') + '-' + String(+mt[1]).padStart(2, '0'); }
  if (/\bpasado manana\b/.test(t)) return sumarDias(base, 2);
  if (/\bmanana\b/.test(t)) return sumarDias(base, 1);
  if (/\bhoy\b/.test(t)) return base;
  const dn = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'].findIndex((d) => new RegExp('\\b' + d + '\\b').test(t));
  if (dn >= 0) { for (let i = 1; i <= 7; i++) { const f = sumarDias(base, i); if (diaSemana(f) === dn) return f; } }
  return '';
}
function leerBloque(n: number, lineas: string[], base: string): Bloque {
  const b: Bloque = { n, nombre: '', direccion: '', barrio: '', tel: '', telKey: '', monto: null, orden: '', estado: 'otro', estadoTxt: '', dia: '', fecha: '', razon: '', texto: lineas.join(' | ') };
  const sueltas: string[] = [];
  for (const l0 of lineas) {
    // Una línea puede traer varios campos ("Nombre: Ana Teléfono: 099…"): se corta antes de cada etiqueta conocida.
    const trozos = l0.split(/\s(?=(?:Nombre|Cliente|Direcci[oó]n|Barrio|Zona|Tel[eé]fono|Celular|Monto|Importe|Estado|Raz[oó]n|Motivo|Observaci[oó]n|N[º°]?\s*(?:de\s*)?orden|Orden)\s*:)/i);
    for (const l of trozos) {
      const m = l.match(/^\s*([^:]{2,30}):\s*(.*)$/);
      const et = m ? ETQ.find(([, re]) => re.test(m[1].trim())) : null;
      if (!m || !et) { if (l.trim()) sueltas.push(l.trim()); continue; }
      const v = m[2].trim(), k = et[0];
      if (k === 'monto') { const x = v.replace(/[^\d,.]/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.'); b.monto = x ? Math.round(+x) : 0; }
      else if (k === 'estado') b.estadoTxt = v;
      else if (k === 'tel') b.tel = v;
      else if (k === 'orden') b.orden = v.replace(/^(ema)?emma/i, '').trim().toUpperCase();
      else if (k === 'razon') b.razon = v;
      else (b as any)[k] = v;
    }
  }
  if (!b.nombre && sueltas.length) b.nombre = sueltas.shift()!.replace(/^[-–•\s]+/, '');
  if (!b.tel) { const t = b.texto.match(/(?:\+?598\s*)?0?9\d[\s.-]?\d{3}[\s.-]?\d{3}/); if (t) b.tel = t[0]; }
  b.telKey = telKey8(b.tel);
  const e = norm(b.estadoTxt || b.texto);
  if (/no entregad/.test(e)) {
    b.estado = 'no_entregado';
    // Razón pegada al estado: "No entregado - no atendía" / "No entregado (cliente ausente)"
    if (!b.razon) { const r = (b.estadoTxt || '').replace(/^.*?no\s+entregad[oa]s?\s*/i, '').replace(/^[\s\-–:.,(]+|[\s)]+$/g, ''); if (r) b.razon = r; }
  } else if (/reprogramad/.test(e)) {
    b.estado = 'reprogramado';
    b.dia = (b.estadoTxt || '').replace(/^.*?reprogramad[oa]s?\s*(para\s*(el\s*)?)?/i, '').replace(/^[\s\-–:.,(]+|[\s)]+$/g, '').trim();
    b.fecha = fechaDeDia(b.dia, base);
  }
  if (b.razon && /^(-|–|n\/?a|sin (raz[oó]n|motivo)|ninguna?)$/i.test(b.razon.trim())) b.razon = '';
  return b;
}
export function leerCorreo(html: string, asunto = ''): Correo {
  const texto = htmlATexto(html);
  const fm = (asunto + '\n' + texto).match(/entregad[oa]s?\s+hoy,?\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i) || (asunto + '\n' + texto).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  const fecha = fm ? fm[3] + '-' + fm[2].padStart(2, '0') + '-' + fm[1].padStart(2, '0') : '';
  const lineas = texto.split('\n').map((l) => l.trim()).filter(Boolean);
  // Bloques: una línea que empieza con "1." "1)" "1-" "#1" o "Envío 1". Si no hay numeración, cada "Nombre:" abre un bloque.
  const RE_N = /^(?:#\s*|env[ií]o\s*(?:n[º°]\s*)?)?(\d{1,3})\s*[.)\-–:]\s*(.*)$/i;
  const bloques: Bloque[] = [];
  let actual: { n: number; l: string[] } | null = null;
  const cerrar = () => { if (actual && actual.l.some((x) => /estado|entregad|reprogramad/i.test(x))) bloques.push(leerBloque(actual.n, actual.l, fecha)); };
  const conNumero = lineas.some((l) => RE_N.test(l) && !/\d{1,2}\/\d{1,2}\/\d{4}/.test(l));
  for (const l of lineas) {
    const m = conNumero ? l.match(RE_N) : null;
    if (m && !/\d{1,2}\/\d{1,2}\/\d{4}/.test(l) && !/^\d{1,3}\s*[.)\-–:]\s*\d/.test(l)) { cerrar(); actual = { n: +m[1], l: m[2] ? [m[2]] : [] }; continue; }
    if (!conNumero && /^(nombre|cliente|clienta|destinatari[oa])\s*:/i.test(l)) { cerrar(); actual = { n: bloques.length + 1, l: [l] }; continue; }
    if (actual) actual.l.push(l);
  }
  cerrar();
  return { fecha, bloques, vacio: !bloques.length && /no hay|ning[uú]n env[ií]o|sin env[ií]os/i.test(texto), texto };
}

// ─── Parecido de nombres y direcciones (para desempatar paquetes con el mismo teléfono) ───
const pal = (s: unknown) => norm(s).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter((w) => w.length > 2);
export function parecido(a: unknown, b: unknown): number {
  const x = new Set(pal(a)), y = pal(b); if (!x.size || !y.length) return 0;
  return y.filter((w) => x.has(w)).length / Math.max(x.size, y.length);
}

// ─── 9/12 (caso #40): horario que pide la clienta vs. la franja de su zona ───
/** Franja de la zona en horas [inicio, fin]. Sin zona: de 15 a 22 (la de las dos zonas juntas). */
export function franjaHoras(zona: Zona, fecha = ''): [number, number] {
  const ini = zona === 'resto' ? 17 : 15, fin = DIAS_CORTOS.includes(fecha) ? 18 : zona === 'centrica' ? 21 : 22;
  return [ini, fin];
}
const horaNum = (h: string, m = '', sufijo = '') => {
  let n = +h + (+m || 0) / 60; const s = norm(sufijo);
  if (/manana|am\b/.test(s)) return n === 12 ? 0 : n;
  if (n >= 1 && n <= 8 && !/manana|am\b/.test(s)) n += 12; // "antes de las 2" = 14 hs (nadie pide que lleguen a las 2 de la mañana)
  return n;
};
/** Horas en que dice que puede recibir (o null si no se entiende). "No hay nadie de 17 a 20" → lo que queda libre. */
export function horasDisponibles(txt: string): Array<[number, number]> | null {
  const t = norm(txt).replace(/\bhs?\b|\bhoras?\b/g, '').replace(/\s+/g, ' ');
  if (!t) return null;
  const H = String.raw`(\d{1,2})(?:[:.](\d{2}))?\s*(de la manana|de la tarde|de la noche|am|pm)?`;
  const rs: Array<[number, number]> = [];
  let m: RegExpExecArray | null;
  const reEntre = new RegExp(String.raw`(?:de|entre|desde)\s+(?:las\s+)?${H}\s*(?:a|y|hasta)\s+(?:las\s+)?${H}`, 'g');
  let resto = t;
  while ((m = reEntre.exec(t))) { rs.push([horaNum(m[1], m[2], m[3]), horaNum(m[4], m[5], m[6])]); resto = resto.replace(m[0], ' '); }
  const reAntes = new RegExp(String.raw`(?:antes de|hasta)\s+(?:las\s+|la\s+)?${H}`, 'g');
  while ((m = reAntes.exec(resto))) rs.push([7, horaNum(m[1], m[2], m[3])]);
  const reDesp = new RegExp(String.raw`(?:despues de|desde|a partir de|pasadas)\s+(?:las\s+|la\s+)?${H}`, 'g');
  while ((m = reDesp.exec(resto))) rs.push([horaNum(m[1], m[2], m[3]), 24]);
  if (!rs.length) { const reA = new RegExp(String.raw`\ba (?:las|la)\s+${H}`, 'g'); while ((m = reA.exec(resto))) { const h = horaNum(m[1], m[2], m[3]); rs.push([h, h + 1]); } }
  if (/\b(a la|de|por la|en la) manana\b|\bmatutino\b/.test(t)) rs.push([7, 12]);
  if (/\bmediodia\b/.test(t)) rs.push([12, 14]);
  if (/\b(a la|de|por la|en la) tarde\b/.test(t) && !/de la tarde/.test(t.replace(/\d{1,2}(?:[:.]\d{2})?\s*de la tarde/g, ''))) rs.push([13, 20]);
  if (/\b(a la|de|por la|en la) noche\b/.test(t) && !/\d\s*de la noche/.test(t)) rs.push([19, 24]);
  const ok = rs.filter(([a, b]) => b > a);
  if (!ok.length) return null;
  // "no hay nadie de 17 a 20" niega el horario; "antes de las 14 porque después no hay nadie" no (la negación va después de la hora)
  const iNeg = t.search(/\bno (hay|estoy|estamos|esta|puedo|podemos)\b|\bnadie\b|\bmenos\b|\bsalvo\b|\bexcepto\b/), iHora = t.search(/\d|manana|mediodia|tarde|noche/);
  if (iNeg >= 0 && iNeg < iHora) {
    // dice cuándo NO puede: lo disponible es el resto del día (7 a 24)
    let libre: Array<[number, number]> = [[7, 24]];
    for (const [a, b] of ok) libre = libre.flatMap(([x, y]) => (b <= x || a >= y) ? [[x, y] as [number, number]] : [...(a > x ? [[x, a] as [number, number]] : []), ...(b < y ? [[b, y] as [number, number]] : [])]);
    return libre;
  }
  return ok;
}
/** true: puede recibir al menos 1 h dentro de la franja · false: el horario que pide queda fuera · null: no se entiende el horario. */
export function horarioEnFranja(txt: string, zona: Zona, fecha = ''): boolean | null {
  const d = horasDisponibles(txt); if (!d) return null;
  const [fi, ff] = franjaHoras(zona, fecha);
  return d.some(([a, b]) => Math.min(b, ff) - Math.max(a, fi) >= 1);
}
