// 17/12: cuadro «Orden para Mabel» en el chat de una clienta (app, pestaña Mabel).
// Mismo motor que el chat madre (equipo.ts: entiende, propone, pide confirmación y recién con «sí» ejecuta con código fijo),
// pero atado a la clienta del chat abierto. Solo miembros del equipo con sesión iniciada (tabla miembros).
// Pedido: POST con encabezado x-mabel-orden y body { tel, clientaId, texto, historial?, prueba? }.
// prueba=true → modo prueba (dry): solo actúa sobre clientas 099000xxx y no manda nada por WhatsApp.
import { sb, telKeyDe } from './tools.ts';
import { ordenEquipo, type Deps } from './equipo.ts';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-mabel-orden', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
export const corsOrden = () => new Response('ok', { headers: CORS });
const j = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });

type Turno = { role: 'user' | 'assistant'; content: string };
/** Lo último de la charla con Mabel en el cuadro (lo guarda la app): turnos alternados, empezando por el equipo, cortos. */
function limpiarHistorial(h: unknown): Turno[] {
  const out: Turno[] = [];
  for (const x of (Array.isArray(h) ? h : []).slice(-8)) {
    const role = x?.role === 'assistant' ? 'assistant' : x?.role === 'user' ? 'user' : null, t = String(x?.content || '').trim().slice(0, 800);
    if (!role || !t) continue;
    if (out.length && out[out.length - 1].role === role) out[out.length - 1].content += '\n' + t; else out.push({ role, content: t });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

export async function ordenDesdeApp(req: Request, raw: string, deps: Omit<Deps, 'dry'> & { env: (k: string) => string; modelo: string }) {
  const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!jwt) return j({ error: 'Sin sesión' }, 401);
  const { data: u } = await sb.auth.getUser(jwt);
  if (!u?.user) return j({ error: 'La sesión venció: volvé a entrar' }, 401);
  const { data: m } = await sb.from('miembros').select('*').eq('user_id', u.user.id).maybeSingle();
  if (!m) return j({ error: 'Solo el equipo puede darle órdenes a Mabel' }, 403);
  let b: any = {}; try { b = JSON.parse(raw || '{}'); } catch (_) { /* vacío */ }
  const texto = String(b.texto || '').trim().slice(0, 1500), tk = telKeyDe(String(b.tel || ''));
  if (!texto || !tk) return j({ error: 'Falta la orden o la clienta' }, 400);
  const { data: c } = await sb.from('clientas').select('id,nombre,tel_key').eq('id', String(b.clientaId || '')).eq('borrado', false).maybeSingle();
  if (!c || c.tel_key !== tk) return j({ error: 'No encontré la ficha de esta clienta: abrí la ficha y fijate que tenga el teléfono' }, 400);
  const nombre = String(m.nombre || u.user.user_metadata?.name || u.user.user_metadata?.nombre || String(u.user.email || '').split('@')[0] || 'Equipo').trim();
  const dry = b.prueba === true;
  try {
    const r = await ordenEquipo({ texto, quien: { nombre, tel: '' }, tk: 'ap' + tk + String(u.user.id).replace(/-/g, '').slice(0, 8), origen: 'app', historial: limpiarHistorial(b.historial), clienta: { id: c.id, nombre: String(c.nombre || 'la clienta'), telKey: tk } }, { ...deps, dry });
    const respuesta = r.respuesta ? r.respuesta.replace(/ sí\/no(\n|$)/, '$1').replace(/\*\*(.+?)\*\*/g, '$1') : null;
    return j({ respuesta, confirmar: r.motivo === 'equipo: pide confirmación', reintentar: /esperando turno/.test(r.motivo), motivo: r.motivo, prueba: dry });
  } catch (e) {
    console.error('orden app:', (e as Error).message);
    return j({ error: 'No pude procesar la orden ahora (falla técnica). Probá en un rato.' }, 500);
  }
}
