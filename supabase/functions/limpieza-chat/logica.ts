// limpieza-chat · lógica pura (sin Deno ni base): se prueba con node --experimental-strip-types.
// Arma la charla de una clienta, el pedido al modelo y lee su respuesta.

export type PedidoIn = { id: string; num: number | string; vivo: string; prendas?: string[]; total?: number; estado?: string; entrega?: string };
export type Msg = { direccion: string; texto: string | null; tipo?: string | null; creado: string };
export type Veredicto = { id: string; veredicto: 'salio' | 'no_vino' | 'no_se' | 'sin_chat'; frase: string; fecha: string };

const QUIEN: Record<string, string> = { in: 'Clienta', out: 'Mabel', echo: 'Equipo' };
/** dd/mm hh:mm en hora de Uruguay */
export function fechaHoraUY(iso: string): string {
  const d = new Date(Date.parse(iso) - 3 * 3600e3);
  if (isNaN(+d)) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
/** Desde cuándo leer: un día antes del vivo más viejo. */
export function desdeDe(peds: PedidoIn[]): string {
  const f = peds.map((p) => String(p.vivo || '').slice(0, 10)).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort()[0] || '2026-10-01';
  return new Date(Date.parse(f + 'T00:00:00-03:00') - 864e5).toISOString();
}
/** La charla en texto, de la más vieja a la más nueva. Si es muy larga se queda con lo último (ahí suele estar el desenlace). */
export function transcripcion(ms: Msg[], tope = 24000): string {
  const lineas = ms
    .filter((m) => m && QUIEN[m.direccion] && String(m.texto || '').trim())
    .sort((a, b) => String(a.creado).localeCompare(String(b.creado)))
    .map((m) => `[${fechaHoraUY(m.creado)}] ${QUIEN[m.direccion]}: ${String(m.texto).replace(/\s+/g, ' ').trim().slice(0, 400)}`);
  let out: string[] = [], n = 0;
  for (let i = lineas.length - 1; i >= 0; i--) { n += lineas[i].length + 1; if (n > tope) break; out.unshift(lineas[i]); }
  if (out.length < lineas.length) out.unshift('(…mensajes anteriores recortados…)');
  return out.join('\n');
}
export const SISTEMA = 'Ayudás a una tienda de ropa de Uruguay (vende por vivos de TikTok) a limpiar pedidos viejos que siguen figurando como pendientes, aunque muchos ya se entregaron y nadie los marcó. ' +
  'Te paso la charla de WhatsApp de UNA clienta (Clienta = ella; Mabel = el asistente automático; Equipo = alguien de la tienda escribiendo desde el celular) y sus pedidos. ' +
  'Para cada pedido decidí qué es lo más probable: "salio" (ya lo retiró, se lo mandaron, lo recibió, pagó y se coordinó el envío, agradece que le llegó…), ' +
  '"no_vino" (dijo que no lo quiere, no pagó y no volvió a hablar del tema, no fue a retirar, pidió liberarlo…) o "no_se" (la charla no alcanza para decidir). ' +
  'No adivines: si no hay una frase que lo justifique, "no_se". La frase va TEXTUAL, copiada de la charla (máximo 160 letras), y la fecha es la de esa línea (dd/mm). ' +
  'Contestá SOLO un JSON, sin texto alrededor: {"pedidos":[{"num":21,"veredicto":"salio|no_vino|no_se","frase":"…","fecha":"dd/mm"}]}';
export function pedidoUsuario(peds: PedidoIn[], charla: string): string {
  const ps = peds.map((p) => `#${p.num} · vivo del ${String(p.vivo).slice(8, 10)}/${String(p.vivo).slice(5, 7)} · ${p.estado || ''}${p.entrega ? ' · entrega ' + p.entrega : ''} · $${Math.round(+(p.total || 0))}${p.prendas?.length ? ' · ' + p.prendas.slice(0, 8).join(', ') : ''}`).join('\n');
  return `PEDIDOS:\n${ps}\n\nCHARLA:\n${charla}`;
}
const VER = new Set(['salio', 'no_vino', 'no_se']);
/** Lee la respuesta del modelo. Lo que no se entiende queda "no_se". */
export function leerRespuesta(txt: string, peds: PedidoIn[]): Veredicto[] {
  let j: any = null;
  try { j = JSON.parse((String(txt || '').match(/\{[\s\S]*\}/) || ['{}'])[0]); } catch { j = null; }
  const arr: any[] = Array.isArray(j?.pedidos) ? j.pedidos : [];
  return peds.map((p) => {
    const r = arr.find((x) => String(x?.num ?? '').replace(/\D/g, '') === String(p.num).replace(/\D/g, '')) || (peds.length === 1 && arr.length === 1 ? arr[0] : null);
    const v = r && VER.has(String(r.veredicto)) ? String(r.veredicto) as Veredicto['veredicto'] : 'no_se';
    const fecha = /^\d{1,2}\/\d{1,2}$/.test(String(r?.fecha || '').trim()) ? String(r.fecha).trim() : '';
    const frase = String(r?.frase || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    // Sin frase no hay propuesta: no se inventa
    return { id: p.id, veredicto: v !== 'no_se' && !frase ? 'no_se' : v, frase, fecha };
  });
}
