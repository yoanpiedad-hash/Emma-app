// Mabel caída (08/12): estado de la API de Claude, contador de errores y avisos a Yoan.
// - config.mabelApi = { caida (ISO o null), tipo, errores (seguidos), ultimoError, detalle, avisoEn, avisoCanal, volvio, ultimaCaida, enEspera }
//   La app lo lee (cartel rojo en Mabel → Ajustes y en los avisos). Las pruebas (números 099000xxx) usan config.mabelApiPrueba y no avisan.
// - Caída = primer error de crédito/cuenta, o 3 errores seguidos (después de los reintentos). Un acierto pone el contador en 0.
// - Aviso a Yoan (mabel_ajustes.AVISO_TEL): plantilla emma_aviso_sistema (10/12; antes emma_aviso_mabel, de respaldo); si Meta todavía no la aprobó, texto común si Yoan le escribió
//   al número de Emma en las últimas 24 h; si no, solo el cartel. Como máximo 1 aviso por hora (candado 'aviso-mabel').
//   02/01: puede ir a varios números (AVISO_TEL con comas o config.avisoMabelTels). Mabel pausada a mano: pausa.ts.
// - Un solo derivado general ('mabel-sistema'), que se cierra solo cuando la API vuelve.
import { sb, registrarDerivado } from './tools.ts';

export type TipoError = 'credito' | 'cuenta' | 'pasajero' | 'pedido';
export class ErrorApi extends Error {
  esApi = true; tipo: TipoError; status: number;
  constructor(msg: string, tipo: TipoError, status = 0) { super(msg); this.tipo = tipo; this.status = status; }
}
/** Clasifica una respuesta fallida de la API de Claude. */
export function clasificar(status: number, j: any): TipoError {
  const t = String(j?.error?.type || ''), m = String(j?.error?.message || '');
  if (/credit balance|billing|purchase credits|spend limit|usage limits?|reached your specified/i.test(m) || status === 402) return 'credito';
  if (status === 401 || status === 403 || t === 'authentication_error' || t === 'permission_error') return 'cuenta';
  if (status === 429 || status === 529 || status >= 500 || t === 'overloaded_error' || t === 'rate_limit_error' || t === 'api_error') return 'pasajero';
  return 'pedido';
}
export const TXT_TIPO: Record<string, string> = {
  credito: 'la API de Claude se quedó sin crédito',
  cuenta: 'la clave de la API de Claude no funciona',
  pasajero: 'la API de Claude no responde (3 errores seguidos)',
};

const CLAVE = (prueba: boolean) => prueba ? 'mabelApiPrueba' : 'mabelApi';
let cache: { prueba: boolean; v: any; hasta: number } | null = null;
async function leer(prueba: boolean) {
  const { data } = await sb.from('config').select('valor').eq('clave', CLAVE(prueba)).maybeSingle();
  return (data?.valor && typeof data.valor === 'object') ? data.valor : {};
}
async function guardar(prueba: boolean, v: any) {
  await sb.from('config').upsert({ clave: CLAVE(prueba), valor: v, actualizado: new Date().toISOString() }, { onConflict: 'clave' });
  cache = { prueba, v, hasta: Date.now() + 60e3 };
}
export async function estadoApi(prueba = false) {
  if (cache && cache.prueba === prueba && Date.now() < cache.hasta) return cache.v;
  const v = await leer(prueba); cache = { prueba, v, hasta: Date.now() + 60e3 }; return v;
}
/** Conversaciones esperando por una falla técnica (las cuenta el cartel y el aviso de vuelta). */
export async function contarEspera() {
  const { count } = await sb.from('conversaciones').select('id', { count: 'exact', head: true }).eq('datos->>estado', 'espera_tecnica');
  return count || 0;
}
async function ajustes() {
  const { data } = await sb.from('mabel_ajustes').select('clave,valor');
  const A: Record<string, string> = {}; for (const r of data || []) A[r.clave] = String(r.valor || '');
  return (k: string) => Deno.env.get(k) || A[k] || '';
}
const telKey = (t: string) => String(t || '').replace(/\D/g, '').replace(/^598/, '').replace(/^0/, '');
// 02/01: el aviso puede ir a varios números: AVISO_TEL separado por comas y, además, config.avisoMabelTels (lista o texto con comas).
const partirTels = (v: unknown) => (Array.isArray(v) ? v : String(v || '').split(/[,;\n]/)).map((x: any) => telKey(x && typeof x === 'object' ? x.tel : x)).filter(Boolean);
type Aviso = { tk: string; canal: string };
/** Números que reciben el aviso, sin repetir. De config.avisoMabelTels solo valen los celulares de Uruguay bien escritos (9 + 7 cifras). */
export async function telsAviso(E?: (k: string) => string): Promise<string[]> {
  E ||= await ajustes();
  let extra: unknown = null; try { extra = (await sb.from('config').select('valor').eq('clave', 'avisoMabelTels').maybeSingle()).data?.valor; } catch (_) { /* va a AVISO_TEL igual */ }
  return [...new Set([...partirTels(E('AVISO_TEL')), ...partirTels(extra).filter((x) => /^9\d{7}$/.test(x))])];
}
/** Manda el aviso a todos los números. Cada uno por su lado: si uno falla, el otro sale igual. */
export async function avisarTels(texto: string, enEspera: number): Promise<Aviso[]> {
  const E = await ajustes(), tks = await telsAviso(E);
  return await Promise.all(tks.map(async (tk) => ({ tk, canal: await avisarUno(E, tk, texto, enEspera).catch((e) => 'solo cartel (error: ' + String((e as Error).message || e).slice(0, 120) + ')') })));
}
export const salio = (r: Aviso[]) => r.some((x) => x.canal === 'plantilla' || x.canal === 'texto');
/** Por dónde salió, para el cartel. Con un solo número, igual que siempre; con varios, cada uno con sus últimas 3 cifras. */
export const canalTxt = (r: Aviso[]) => !r.length ? 'solo cartel (falta AVISO_TEL)' : r.length === 1 ? r[0].canal : r.map((x) => '…' + x.tk.slice(-3) + ': ' + x.canal).join(' · ');
export const avisarYoan = async (texto: string, enEspera: number) => canalTxt(await avisarTels(texto, enEspera));
/** Un número. Devuelve por dónde salió: 'plantilla' | 'texto' | 'solo cartel (…)'. */
async function avisarUno(E: (k: string) => string, tk: string, texto: string, enEspera: number): Promise<string> {
  const url = `${(E('WHATSAPP_API_BASE') || 'https://graph.facebook.com/v21.0').replace(/\/+$/, '')}/${E('WHATSAPP_PHONE_NUMBER_ID')}/messages`;
  const h = { Authorization: `Bearer ${E('WHATSAPP_TOKEN')}`, 'Content-Type': 'application/json' };
  const post = async (body: any) => { const r = await fetch(url, { method: 'POST', headers: h, body: JSON.stringify({ messaging_product: 'whatsapp', to: '598' + tk, ...body }) }); const j = await r.json().catch(() => ({})); return { ok: r.ok && !!j?.messages?.[0]?.id, j }; };
  try {
    let p = await post({ type: 'template', template: { name: 'emma_aviso_sistema', language: { code: 'es' }, components: [{ type: 'body', parameters: [{ type: 'text', text: texto.slice(0, 300) }, { type: 'text', text: String(enEspera) }] }] } });
    if (!p.ok) p = await post({ type: 'template', template: { name: 'emma_aviso_mabel', language: { code: 'es' }, components: [{ type: 'body', parameters: [{ type: 'text', text: texto.slice(0, 300) }, { type: 'text', text: String(enEspera) }] }] } }); // 10/12 (v137): la vieja, por si Meta la aprobó igual
    if (p.ok) return 'plantilla';
    // Sin plantilla aprobada: texto común solo si Yoan escribió al número de Emma en las últimas 24 h (si no, WhatsApp no lo entrega)
    const { count } = await sb.from('mabel_mensajes').select('id', { count: 'exact', head: true }).eq('tel_key', tk).eq('direccion', 'in').gte('creado', new Date(Date.now() - 23.5 * 3600e3).toISOString());
    if (!count) return 'solo cartel (plantilla sin aprobar y Yoan no escribió en 24 h)';
    const t = await post({ type: 'text', text: { body: '⚠️ Aviso del sistema de Emma: ' + texto + '. Conversaciones en espera: ' + enEspera + '. Más detalle en la app, en Mabel > Ajustes.' } });
    return t.ok ? 'texto' : 'solo cartel (falló el envío: ' + JSON.stringify(t.j).slice(0, 120) + ')';
  } catch (e) { return 'solo cartel (error: ' + String((e as Error).message || e).slice(0, 120) + ')'; }
}
export async function tomar(nombre: string, seg: number) {
  const { data } = await sb.rpc('tomar_candado', { p_nombre: nombre, p_segundos: seg });
  return data === true;
}
export const soltar = async (nombre: string) => { await sb.rpc('soltar_candado', { p_nombre: nombre }); };
const DV_TEL = 'mabel-sistema';
async function derivadoGeneral(texto: string) {
  await registrarDerivado(DV_TEL, { id: null, datos: { tel: 'Mabel (sistema)' } }, '⚠️ Mabel caída: ' + texto + '. Las clientas quedan en espera técnica y Mabel las contesta sola cuando vuelva.', 'otros', true, 'regla');
}
async function cerrarDerivadoGeneral() {
  const { data } = await sb.from('derivados').select('id,datos').eq('datos->>telKey', DV_TEL).eq('borrado', false);
  for (const r of data || []) if (r.datos && !r.datos.resuelto) await sb.from('derivados').update({ datos: { ...r.datos, resuelto: new Date().toISOString(), resueltoPor: 'la API volvió' } }).eq('id', r.id);
}

/** Anota un error de la API (ya sin reintentos). Declara la caída y avisa si corresponde. */
export async function apiError(tipo: TipoError, detalle: string, prueba = false) {
  if (tipo === 'pedido') return; // un pedido mal armado es de esa conversación, no una caída
  const e: any = { ...(await leer(prueba)) }, ahora = new Date().toISOString();
  e.errores = (+e.errores || 0) + 1; e.ultimoError = ahora; e.tipo = tipo; e.detalle = String(detalle || '').slice(0, 200);
  if (!e.caida && (tipo === 'credito' || tipo === 'cuenta' || e.errores >= 3)) { e.caida = ahora; delete e.volvio; }
  let avisar = false;
  if (e.caida && (!e.avisoEn || Date.parse(e.avisoEn) < Date.now() - 3600e3)) avisar = prueba || await tomar('aviso-mabel', 3600);
  if (avisar) e.avisoEn = ahora;
  e.enEspera = await contarEspera();
  await guardar(prueba, e);
  if (!avisar) return;
  const txt = 'Mabel no puede responder: ' + (TXT_TIPO[e.tipo] || 'falla de la API de Claude');
  e.avisoCanal = prueba ? 'prueba (no se manda)' : await avisarYoan(txt, e.enEspera);
  if (!prueba) await derivadoGeneral(TXT_TIPO[e.tipo] || 'falla de la API de Claude');
  await guardar(prueba, e);
}
/** La API contestó bien: pone el contador en 0 y, si estaba caída, avisa que volvió. Barato: usa la caché de 1 minuto. */
export async function apiOk(prueba = false) {
  const c = await estadoApi(prueba);
  if (!c.caida && !(+c.errores > 0)) return;
  const e: any = { ...(await leer(prueba)) }, ahora = new Date().toISOString();
  if (!e.caida) { e.errores = 0; await guardar(prueba, e); return; }
  const n = await contarEspera();
  const nuevo = { volvio: ahora, ultimaCaida: { desde: e.caida, hasta: ahora, tipo: e.tipo, detalle: e.detalle }, errores: 0, caida: null, enEspera: n, avisoEn: e.avisoEn || null } as any;
  await guardar(prueba, nuevo);
  if (prueba) { nuevo.avisoCanal = 'prueba (no se manda)'; await guardar(prueba, nuevo); return; }
  if (await tomar('aviso-mabel-volvio', 600)) {
    nuevo.avisoCanal = await avisarYoan('Mabel volvió a responder. Las conversaciones en espera las contesta sola en los próximos minutos', n);
    await cerrarDerivadoGeneral();
    await guardar(prueba, nuevo);
  }
}
/** Para el repaso: actualiza cuántas conversaciones quedan en espera (el cartel lo muestra). */
export async function actualizarEspera(prueba = false) {
  const e: any = { ...(await leer(prueba)) }, n = await contarEspera();
  if (e.enEspera === n) return n;
  e.enEspera = n; await guardar(prueba, e); return n;
}
