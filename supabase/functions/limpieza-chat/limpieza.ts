// limpieza-chat (10/12): lee UNA vez la charla de cada clienta y propone, para cada pedido viejo,
// "probable: ya salió" / "probable: no vino" con la frase y la fecha. No escribe nada en la base:
// la app guarda la respuesta en el pedido (p.limpiezaChat). Solo alguien del equipo con sesión.
// Se publica como Mabel: index.ts importa este archivo fijado a un commit (verify_jwt apagado).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { desdeDe, transcripcion, SISTEMA, pedidoUsuario, leerRespuesta, type PedidoIn, type Veredicto } from './logica.ts';

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const j = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' } });
const telKeyDe = (s: string) => String(s || '').replace(/\D/g, '').slice(-8);   // igual que Mabel (tools.ts)

async function leerClienta(A: Record<string, string>, tel: string, peds: PedidoIn[]): Promise<Veredicto[]> {
  const tk = telKeyDe(tel);
  if (!tk || !peds.length) return peds.map((p) => ({ id: p.id, veredicto: 'sin_chat', frase: '', fecha: '' }));
  const { data, error } = await sb.from('mabel_mensajes').select('direccion,texto,tipo,creado').eq('tel_key', tk).gte('creado', desdeDe(peds)).order('creado', { ascending: false }).limit(400);
  if (error) throw new Error('mensajes: ' + error.message);
  const charla = transcripcion(data || []);
  if (!charla.trim()) return peds.map((p) => ({ id: p.id, veredicto: 'sin_chat', frase: '', fecha: '' }));
  const key = Deno.env.get('ANTHROPIC_API_KEY') || A.ANTHROPIC_API_KEY || '';
  const modelo = Deno.env.get('LIMPIEZA_MODELO') || A.LIMPIEZA_MODELO || Deno.env.get('MABEL_MODELO_LECTURA') || 'claude-haiku-5-5';
  for (let i = 0; ; i++) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: modelo, max_tokens: 800, system: SISTEMA, messages: [{ role: 'user', content: pedidoUsuario(peds, charla) }] }),
    });
    const k = await r.json().catch(() => ({}));
    if (r.ok) return leerRespuesta((k.content || []).map((b: any) => b.text || '').join(''), peds);
    if (i < 2 && (r.status === 429 || r.status >= 500)) { await new Promise((ok) => setTimeout(ok, i ? 6000 : 2000)); continue; }
    throw new Error('Claude API ' + r.status + ': ' + JSON.stringify(k).slice(0, 200));
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return j({});
  const body = await req.json().catch(() => ({}));
  // Prueba desde el SQL Editor (net.http_post con la clave del Vault 'repaso_clave'): SOLO números de prueba 099000xxx.
  const ck = req.headers.get('x-mabel-repaso') || '';
  const prueba = ck.length >= 24 && (await sb.rpc('clave_ok', { p_nombre: 'repaso_clave', p_clave: ck }).then((r: any) => r.data === true, () => false));
  if (!prueba) {
    const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u } = await sb.auth.getUser(jwt);
    if (!u?.user) return j({ ok: false, error: 'sin sesión' }, 401);
    const { data: m } = await sb.from('miembros').select('user_id').eq('user_id', u.user.id).maybeSingle();
    if (!m) return j({ ok: false, error: 'no es del equipo' }, 403);
  }
  const items = (Array.isArray(body.items) ? body.items : []).slice(0, 6);
  if (prueba && items.some((it: any) => !/^99000\d{3}$/.test(telKeyDe(String(it?.tel || ''))))) return j({ ok: false, error: 'en prueba solo números 099000xxx' }, 403);
  if (!items.length) return j({ ok: false, error: 'nada para leer' }, 400);
  const { data: aj } = await sb.from('mabel_ajustes').select('clave,valor');
  const A = Object.fromEntries((aj || []).map((r: any) => [r.clave, String(r.valor || '')]));
  const res: Veredicto[] = [], errores: string[] = [];
  for (const it of items) {
    const peds: PedidoIn[] = (Array.isArray(it.pedidos) ? it.pedidos : []).slice(0, 12).map((p: any) => ({ id: String(p.id), num: p.num, vivo: String(p.vivo || ''), prendas: (p.prendas || []).map(String), total: +p.total || 0, estado: String(p.estado || ''), entrega: String(p.entrega || '') }));
    try { res.push(...await leerClienta(A, String(it.tel || ''), peds)); }
    catch (e) { errores.push(String((e as Error).message || e)); }
  }
  return j({ ok: true, res, errores });
});
