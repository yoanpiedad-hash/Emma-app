// "Nueva que no contesta el total" (02/01, config.nuevasCalladas = {activo}, apagada salvo activo:true).
// Nueva callada = clienta sin ningún pedido de un vivo anterior ni historial viejo, con el total mandado, que no escribió nada desde el total.
// Si el equipo le escribió A MANO en las 3 h antes de la hora del R1 automático (o después, ese mismo día), el R1 de ese día no le sale:
// una persona ya le preguntó. Si nadie le escribió, el R1 sale como siempre.
// La cuenta va desde la hora del R1 y no desde "ahora": el automático corre cada 5 min hasta las 21 y, si no, le llegaría a las 3 h del mensaje.
// Lógica pura (sin base) para poder probarla. Las mismas reglas están en nuevas.js de la app (la lista para Yanaina).
export const HORAS_EQUIPO = 3;
// Igual que AUTOMATICO de whatsapp-webhook/app.ts: el total o un recordatorio mandados desde el celular no son "le escribió una persona".
const AUTOMATICO = /Gracias por elegir Emma Indumentaria|mensaje autom[aá]tico de Emma|me confirm[aá]s con un S[ÍI]|Formas de pago/i;
const NO_ES_HABLAR = ['edit', 'revoke', 'reaction', 'unsupported', 'system', 'ephemeral'];
/** Le habló A ELLA: un audio, o un texto con una pregunta o el número de pedido. Una difusión ("arrancó el vivo") no cuenta. */
export const leHablo = (m: { tipo?: string; texto?: string }) => { const t = String(m.texto || ''); return m.tipo === 'audio' || (/[?]|#\s*\d/.test(t) && !/\b(en vivo|el vivo|live)\b/i.test(t)); };
const ms = (x: any) => new Date(x || 0).getTime() || 0;
export const sinHistorialViejo = (c: any) => { const h = c?.datos?.historialViejo; return !h || (Array.isArray(h) ? !h.length : typeof h === 'object' ? !Object.keys(h).length : h === '0'); };
/** ¿La conversación es de una callada a la que ya le escribió el equipo? Devuelve la hora del mensaje del equipo o null. */
export function equipoEscribio(msgs: { direccion: string; tipo?: string; texto?: string; creado: string }[], totales: string[], horaR1: number): string | null {
  const ts = totales.map(ms).filter(Boolean);
  if (!ts.length || ts.length !== totales.length) return null;
  const primero = Math.min(...ts), desde = Math.max(...ts, horaR1 - HORAS_EQUIPO * 3600e3);
  const eco = msgs.filter((m) => m.direccion === 'echo' && ms(m.creado) >= desde && !NO_ES_HABLAR.includes(String(m.tipo || 'text')) && !AUTOMATICO.test(String(m.texto || '')) && leHablo(m))
    .sort((a, b) => ms(a.creado) - ms(b.creado))[0];
  if (!eco) return null;
  // Escribió antes que el equipo → no estaba callada: le llega el R1. Si contestó DESPUÉS, ya la está atendiendo una persona: no le sale.
  if (msgs.some((m) => m.direccion === 'in' && !['system', 'ephemeral'].includes(String(m.tipo)) && ms(m.creado) > primero && ms(m.creado) < ms(eco.creado))) return null;
  return new Date(ms(eco.creado)).toISOString();
}
