// grisal-envios (09/12/2026): envíos de cadetería no entregados. La lógica está en whatsapp-webhook/envios.ts (la comparte Mabel).
// Llamadas (cabecera x-grisal-clave = Vault 'grisal_clave'; antes mabel_ajustes.GRISAL_CORREO_CLAVE):
//   · Apps Script del Gmail de Emma, cada 10 min: {accion:'correo', id, asunto, de, recibido, html} → lee el correo y actúa.
//   · pg_cron cada 5 min: {accion:'tic'} → mensajes de las 8:00, recordatorio de las 10:30, alertas de las 11:30.
//   · Prueba sin guardar: {accion:'leer', html, asunto} → cómo lee el correo (no toca nada).
//   · Plantillas: {accion:'plantillas', modo:'crear'|'estado', solo?:[nombres]} → manda a aprobar a Meta las 6 plantillas (categoría UTILITY) o consulta su estado.
// App (sesión de alguien del equipo): {accion:'lista'} → casos abiertos y avisos a Grisal pendientes · {accion:'avisado', id} → el
//   aviso a Grisal se mandó a mano · {accion:'reintentar', id} → vuelve a mandar el aviso a Grisal · {accion:'cerrar', id} → cerrar el caso a mano.
import { sb } from '../whatsapp-webhook/tools.ts';
import { leerAjustes, procesarCorreo, tic, leerCaso, guardarCaso, avisarGrisal } from '../whatsapp-webhook/envios.ts';
import { leerCorreo } from '../whatsapp-webhook/grisal.ts';
import { PLANTILLAS_ENVIOS } from '../whatsapp-plantillas.ts';

const j = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' } });
const tomar = async () => { const { data, error } = await sb.rpc('tomar_candado', { p_nombre: 'grisal-envios', p_segundos: 240 }); return !error && data === true; };
const soltar = async () => { await sb.rpc('soltar_candado', { p_nombre: 'grisal-envios' }); };

// Ejemplos para Meta (uno por variable, sin datos reales).
const EJEMPLOS: Record<string, string[]> = {
  envio_reprogramado: ['Ana', 'jueves 10/12', '17 a 22 hs'],
  envio_no_entregado: ['Ana', 'hoy', 'no atendió el teléfono', 'mañana jueves 10/12', 'Av. Italia 1234 apto 2', '17 a 22 hs'],
  envio_no_entregado_sin_razon: ['Ana', 'hoy', 'mañana jueves 10/12', 'Av. Italia 1234 apto 2', '17 a 22 hs'],
  envio_recordatorio: ['Ana', 'hoy jueves 10/12'],
  emma_aviso_grisal: ['Ana Pérez', '099 000 000 – orden AB12', 'la clienta confirma que lo reciban mañana en la misma dirección'],
  emma_aviso_equipo: ['Ana Pérez no contestó por su envío no entregado'],
  emma_aviso_pedido: ['51', 'Ana Pérez', 'falta cargar la entrega'],
  emma_aviso_sistema: ['la API de Claude se quedó sin crédito', '12'],
  emma_liberado_1: ['el pedido #27'],
  emma_liberado_2: ['el pedido #27'],
  emma_liberado_sin_respuesta: ['el pedido #27'],
};
async function plantillas(A: Record<string, string>, modo: string, solo: string[] = []) {
  const E = (k: string) => Deno.env.get(k) || A[k] || '';
  const base = (E('WHATSAPP_API_BASE') || 'https://graph.facebook.com/v21.0').replace(/\/+$/, '');
  if (!E('WHATSAPP_WABA_ID')) return { ok: false, error: 'falta WHATSAPP_WABA_ID' };
  const url = `${base}/${E('WHATSAPP_WABA_ID')}/message_templates`, h = { Authorization: `Bearer ${E('WHATSAPP_TOKEN')}`, 'Content-Type': 'application/json' };
  const out: any[] = [];
  for (const p of Object.values(PLANTILLAS_ENVIOS).filter((x) => !solo.length || solo.includes(x.nombre))) {
    if (out.length) await new Promise((r) => setTimeout(r, 8000)); // la cuenta acepta de a una (429 si van seguidas)
    const r = modo === 'crear'
      ? await fetch(url, { method: 'POST', headers: h, body: JSON.stringify({ name: p.nombre, language: 'es', category: 'UTILITY', components: [{ type: 'BODY', text: p.texto(Array.from({ length: p.n }, (_, i) => `{{${i + 1}}}`)), example: { body_text: [EJEMPLOS[p.nombre]] } }] }) })
      : await fetch(`${url}?name=${p.nombre}`, { headers: h });
    const jr = await r.json().catch(() => ({}));
    out.push({ nombre: p.nombre, status: r.status, ...(modo === 'crear' ? { id: jr.id, estado: jr.status, categoria: jr.category, error: jr.error?.error_user_msg || jr.error?.message } : { lista: (jr.data || []).map((x: any) => ({ estado: x.status, categoria: x.category, idioma: x.language, motivo: x.rejected_reason })) }) });
  }
  return { ok: true, plantillas: out };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return j({});
  const A = await leerAjustes();
  const body = await req.json().catch(() => ({}));
  const ck = req.headers.get('x-grisal-clave');
  if (ck) {
    // 10/12 (SEG-02, paso 7): la clave vive en Vault ('grisal_clave', mismo valor que tiene el Apps Script); mabel_ajustes queda de respaldo mientras exista.
    const okAj = !!A.GRISAL_CORREO_CLAVE && A.GRISAL_CORREO_CLAVE.length >= 24 && ck === A.GRISAL_CORREO_CLAVE;
    const okVault = !okAj && ck.length >= 24 && (await sb.rpc('clave_ok', { p_nombre: 'grisal_clave', p_clave: ck }).then((r: any) => r.data === true, () => false));
    if (!okAj && !okVault) return j({ ok: false, error: 'clave' }, 403);
    try {
      if (body.accion === 'leer') { const c = leerCorreo(String(body.html || ''), String(body.asunto || '')); return j({ ok: true, fecha: c.fecha, vacio: c.vacio, bloques: c.bloques }); }
      if (body.accion === 'correo') {
        if (!body.id || !body.html) return j({ ok: false, error: 'faltan id o html' }, 400);
        // Espera el candado hasta ~1 min (el tic puede estar corriendo); si no, el Apps Script lo vuelve a mandar en 10 min.
        let ok = false; for (let i = 0; i < 12 && !(ok = await tomar()); i++) await new Promise((r) => setTimeout(r, 5000));
        if (!ok) return j({ ok: false, error: 'ocupado, reintentar' }, 503);
        try { return j(await procesarCorreo(A, { id: String(body.id), asunto: body.asunto, html: String(body.html), recibido: body.recibido, de: body.de })); } finally { await soltar(); }
      }
      if (body.accion === 'plantillas') return j(await plantillas(A, String(body.modo || 'estado'), Array.isArray(body.solo) ? body.solo.map(String) : []));
      if (body.accion === 'tic') {
        if (!await tomar()) return j({ ok: true, hechos: [{ motivo: 'otra corrida en curso' }] });
        try { return j({ ok: true, hechos: await tic(A) }); } finally { await soltar(); }
      }
      return j({ ok: false, error: 'acción desconocida' }, 400);
    } catch (e) { return j({ ok: false, error: String((e as Error).message || e) }, 500); }
  }
  // App: solo alguien del equipo con sesión
  const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: u } = await sb.auth.getUser(jwt);
  if (!u?.user) return j({ ok: false, error: 'sin sesión' }, 401);
  const { data: m } = await sb.from('miembros').select('user_id').eq('user_id', u.user.id).maybeSingle();
  if (!m) return j({ ok: false, error: 'no es del equipo' }, 403);
  const por = u.user.email || u.user.id;
  try {
    if (body.accion === 'lista') {
      const { data } = await sb.from('envios_casos').select('datos').eq('borrado', false).eq('datos->>abierto', 'true').order('actualizado', { ascending: false }).limit(200);
      const { data: cr } = await sb.from('envios_correos').select('id,recibido,fecha_correo,activo,resultado').order('recibido', { ascending: false }).limit(5);
      const casos = (data || []).map((r: any) => r.datos).filter(Boolean);
      return j({ ok: true, casos, correos: (cr || []).map((x: any) => ({ recibido: x.recibido, fecha: x.fecha_correo, activo: x.activo, bloques: x.resultado?.bloques, error: x.resultado?.error || null, vista: x.resultado?.vista || null })) });
    }
    const c = body.id ? await leerCaso(String(body.id)) : null;
    if (!c) return j({ ok: false, error: 'caso no encontrado' }, 404);
    if (body.accion === 'avisado') {
      if (c.avisoPendiente) c.grisal = [...(c.grisal || []), { ts: new Date().toISOString(), novedad: 'a mano', texto: c.avisoPendiente.texto, ok: true, via: 'a mano', por }].slice(-10);
      c.avisoPendiente = null; await guardarCaso(c); return j({ ok: true, caso: c });
    }
    if (body.accion === 'reintentar') {
      const ult = [...(c.grisal || [])].reverse().find((g: any) => g.novedad && g.novedad !== 'a mano');
      if (!ult) return j({ ok: false, error: 'no hay aviso para reintentar' });
      const r = await avisarGrisal(A, c, ult.novedad, c.clienta?.respuesta || {}); await guardarCaso(c);
      return j({ ok: r.ok, error: r.error || null, caso: c });
    }
    if (body.accion === 'cerrar') { Object.assign(c, { abierto: false, cerrado: new Date().toISOString(), cierre: 'cerrado a mano por ' + por }); if (c.clienta) c.clienta.pendiente = null; await guardarCaso(c); return j({ ok: true }); }
    return j({ ok: false, error: 'acción desconocida' }, 400);
  } catch (e) { return j({ ok: false, error: String((e as Error).message || e) }, 500); }
});
