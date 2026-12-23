// 19/12 (pedido de Yoan): cita para venir a la tienda. Si el día y la hora caen dentro de un horario cargado
// (horariosRetiro de la app), Mabel la confirma sola y avisa al equipo. Si no, sigue como antes (pasa a Yanaina).
import { leerConfig, hoyUY, sinSalida, type Ctx } from './tools.ts';
import { alertarEquipo } from './alertas.ts';

const nombreDe = (c: any) => String(c?.datos?.nombre || c?.nombre || 'Sin nombre').trim();
const diaTxt = (f: string) => { const d = new Date(f + 'T12:00:00Z'); return ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][d.getUTCDay()] + ' ' + d.getUTCDate() + '/' + (d.getUTCMonth() + 1); };
const hhmm = (v: any) => { const m = String(v || '').trim().match(/^(\d{1,2})(?::|\.|h)?(\d{2})?/); if (!m) return null; const h = +m[1], mi = +(m[2] || 0); return h > 23 || mi > 59 ? null : String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0'); };

export const HERR_CITA = {
  name: 'confirmar_cita_tienda',
  description: 'La clienta quiere venir a la tienda y ya dijo día y hora. Revisa si cae dentro de un horario cargado: si cae, confirma la cita y avisa al equipo; si no, te dice que la pases a Yanaina como siempre.',
  input_schema: { type: 'object', properties: {
    fecha: { type: 'string', description: 'Día de la cita, AAAA-MM-DD' },
    hora: { type: 'string', description: 'Hora de la cita, HH:MM (24 h)' },
  }, required: ['fecha', 'hora'] },
};

export async function confirmarCita(ctx: Ctx, a: any = {}) {
  const fecha = String(a.fecha || '').slice(0, 10), hora = hhmm(a.hora);
  const fuera = { ok: false, que_hacer: 'Fuera de horario o sin horario cargado: decí "Dale bella, se lo paso al equipo para confirmarte la cita 🫶" y pasá a Yanaina (entrega, con_frase_propia=true) con "Quiere venir a la tienda: <día con nombre y fecha> <hora>". Sin dar horarios.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !hora || fecha < hoyUY()) return fuera;
  const cfg = await leerConfig();
  const h = (Array.isArray(cfg.horariosRetiro) ? cfg.horariosRetiro : []).find((x: any) => x?.fecha === fecha && !x.cerrado);
  if (!h || sinSalida(cfg, fecha, 'retiro') || !(hhmm(h.desde)! <= hora && hora < hhmm(h.hasta)!)) return fuera;
  if (fecha === hoyUY()) { const ahora = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Montevideo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()); if (hora < ahora) return fuera; }
  const dTxt = diaTxt(fecha);
  await alertarEquipo('cita|' + (ctx.clienta?.id || ctx.telKey) + '|' + fecha + '|' + hora, `📅 Cita en la tienda: ${nombreDe(ctx.clienta)} viene el ${dTxt} a las ${hora} hs. Ya se la confirmó Mabel.`,
    { tk: ctx.telKey, tipo: 'cita', inmediata: true }).catch(() => null);
  return { ok: true, confirmada: true, que_hacer: `Confirmale corto: "Listo bella, te esperamos el ${dTxt} a las ${hora} hs 🫶" No la pases a Yanaina.` };
}
