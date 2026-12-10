// Plantilla de WhatsApp del aviso de Mabel caída (08/12). Crea o consulta emma_aviso_mabel en la cuenta de WhatsApp.
// Se llama solo con la cabecera x-recordatorios-clave = Vault 'recordatorios_clave' (desde SQL con net.http_post; antes mabel_ajustes.RECORDATORIOS_CLAVE).
// Body: {"accion":"crear"}, {"accion":"editar","id":"<id de la plantilla>"} o {"accion":"estado"}. Devuelve la respuesta de la API (sin claves). verify_jwt apagado.
// Publicada entera (no es un cargador). v3 (10/12): clave en Vault.
import { createClient } from 'npm:@supabase/supabase-js@2';
const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const NOMBRE = 'emma_aviso_mabel';
// 09/12: texto de aviso de servicio para el equipo (Meta la había puesto como marketing). "editar" la cambia sin cambiar el nombre.
const TEXTO = 'Alerta de servicio de Emma: {{1}}. Conversaciones esperando respuesta: {{2}}. Revisá Mabel > Ajustes en la app.';
const EJEMPLO = [['la API de Claude se quedó sin crédito', '12']];
const CUERPO = { category: 'UTILITY', components: [{ type: 'BODY', text: TEXTO, example: { body_text: EJEMPLO } }] };
Deno.serve(async (req) => {
  const { data } = await sb.from('mabel_ajustes').select('clave,valor');
  const A: Record<string, string> = {}; for (const r of data || []) A[r.clave] = String(r.valor || '');
  const E = (k: string) => Deno.env.get(k) || A[k] || '';
  const clave = req.headers.get('x-recordatorios-clave') || '';
  // 10/12 (SEG-02, paso 7): la clave vive en Vault ('recordatorios_clave'); la base solo responde sí/no. mabel_ajustes queda de respaldo mientras exista.
  const okAj = !!A.RECORDATORIOS_CLAVE && A.RECORDATORIOS_CLAVE.length >= 24 && clave === A.RECORDATORIOS_CLAVE;
  const okVault = !okAj && clave.length >= 24 && (await sb.rpc('clave_ok', { p_nombre: 'recordatorios_clave', p_clave: clave }).then((r: any) => r.data === true, () => false));
  if (!okAj && !okVault) return new Response('no', { status: 401 });
  const body = await req.json().catch(() => ({}));
  const base = (E('WHATSAPP_API_BASE') || 'https://graph.facebook.com/v21.0').replace(/\/+$/, '');
  const url = `${base}/${E('WHATSAPP_WABA_ID')}/message_templates`;
  const h = { Authorization: `Bearer ${E('WHATSAPP_TOKEN')}`, 'Content-Type': 'application/json' };
  const r = body.accion === 'crear'
    ? await fetch(url, { method: 'POST', headers: h, body: JSON.stringify({ name: NOMBRE, language: 'es', ...CUERPO }) })
    : body.accion === 'editar' && /^\d+$/.test(String(body.id || ''))
    ? await fetch(`${base}/${body.id}`, { method: 'POST', headers: h, body: JSON.stringify(CUERPO) })
    : await fetch(`${url}?name=${NOMBRE}`, { headers: h });
  const j = await r.json().catch(() => ({}));
  return Response.json({ status: r.status, respuesta: j });
});
