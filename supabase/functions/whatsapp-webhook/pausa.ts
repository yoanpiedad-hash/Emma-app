// Aviso de Mabel en pausa (02/01): en diciembre estuvo casi 23 h pausada a mano (config.mabelActiva = false) sin que nadie lo notara.
// - Lo corre el repaso (pg_cron, cada minuto), que sigue andando con Mabel pausada. No usa la API de Claude ni le escribe a ninguna clienta.
// - config.avisoPausaMin = minutos de pausa antes de avisar (propuesta 60). Sin la clave, o en 0: apagado, todo igual que antes.
// - Avisa solo si hay clientas que escribieron desde que empezó la pausa y nadie les contestó. Como mucho cada 3 h (candado
//   'aviso-mabel-pausa'), nunca entre las 23:30 y las 8:00: lo de la noche sale a las 8. Si no salió por ningún lado, prueba de nuevo a los 15 min.
// - Pausa a propósito: config.avisoPausaHasta = 'AAAA-MM-DD' (todo ese día), 'AAAA-MM-DD HH:MM' (hora de Uruguay) o ISO: no avisa hasta ahí.
//   Con el modo ausente prendido (sin "atiende") tampoco avisa.
// - config.avisoPausa = { desde, ultimo, proximo, esperando, canal }: último aviso (lo escribe la función).
// - Desde cuándo está pausada: "actualizado" de la fila mabelActiva (lo pone la base cada vez que se toca esa fila).
import { sb } from './tools.ts';
import { avisarTels, canalTxt, salio, soltar, telsAviso, tomar } from './caida.ts';

const TZ = 'America/Montevideo', CANDADO = 'aviso-mabel-pausa', CADA = 3 * 3600, REINTENTO = 15 * 60, MAX_DIAS = 3;
const partes = (d: Date) => { const o: Record<string, string> = {}; for (const p of new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d)) o[p.type] = p.value; return { dia: `${o.year}-${o.month}-${o.day}`, hm: `${o.hour}:${o.minute}` }; };
/** De 23:30 a 8:00 (Uruguay) no se avisa. */
export const esNoche = (ahora: Date) => { const { hm } = partes(ahora); return hm >= '23:30' || hm < '08:00'; };
/** ¿Silenciado por config.avisoPausaHasta? Sin zona horaria se toma como hora de Uruguay; solo la fecha vale hasta el final de ese día. */
export function silenciado(hasta: unknown, ahora: Date) {
  let s = String(hasta || '').trim(); if (!s) return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s += 'T23:59:59';
  s = s.replace(' ', 'T'); if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(s)) s += '-03:00';
  return Date.parse(s) > ahora.getTime(); // fecha mal escrita = NaN: no silencia
}
/** "Mabel sigue en pausa desde las 16:54, hay 3 clientas esperando" (con el día si empezó otro día). */
export function textoPausa(desde: Date, n: number, ahora: Date) {
  const a = partes(desde), dia = a.dia === partes(ahora).dia ? '' : `el ${+a.dia.slice(8)}/${+a.dia.slice(5, 7)} a `;
  return `Mabel sigue en pausa desde ${dia}las ${a.hm}, hay ${n} clienta${n === 1 ? '' : 's'} esperando`;
}
const NO_CUENTA = ['edit', 'revoke', 'reaction', 'system', 'ephemeral'];
const SOLO_GRACIAS = /^(muchas |mil |muchísimas |muchisimas )?gracias( a vos| bella| hermosa| divina)?$/i;
/** Clientas cuyo último mensaje de verdad quedó sin contestar. Las plantillas y los automáticos no cuentan como respuesta; un "gracias" o un
 *  emoji solo no cuenta como pregunta. ms: del más nuevo al más viejo. */
export function sinContestar(ms: any[], o: { noClientas: string[]; solo: string[]; automatico: RegExp }) {
  const visto = new Set<string>(), esperan: string[] = [];
  for (const m of ms) {
    const tk = String(m.tel_key || ''), tipo = String(m.tipo || ''), texto = String(m.texto || '');
    if (!tk || visto.has(tk) || NO_CUENTA.includes(tipo)) continue;
    if (/^99000\d{3}$/.test(tk) || o.noClientas.includes(tk) || (o.solo.length && !o.solo.includes(tk))) continue;
    if (m.direccion === 'in') {
      if (tipo === 'sticker') continue;
      if (tipo === 'text') { const t = texto.replace(/[^\p{L}\p{N}?]+/gu, ' ').trim(); if (!t || SOLO_GRACIAS.test(t)) continue; }
      esperan.push(tk);
    } else if (['plantilla', 'ausente', 'unsupported'].includes(tipo) || o.automatico.test(texto)) continue;
    visto.add(tk);
  }
  return esperan;
}
async function mensajesDesde(desde: string) {
  const out: any[] = [];
  for (let i = 0; i < 5; i++) { // de a 1000 (tope de la base por lectura)
    const { data, error } = await sb.from('mabel_mensajes').select('tel_key,direccion,tipo,texto').gte('creado', desde).order('creado', { ascending: false }).order('id').range(i * 1000, i * 1000 + 999);
    if (error) throw new Error(error.message);
    out.push(...(data || [])); if ((data || []).length < 1000) break;
  }
  return out;
}

/** La llama el repaso con Mabel pausada. Devuelve qué hizo, o null si no había nada para hacer. */
export async function avisarPausa(cfg: any, o: { ausente: boolean; solo: string[]; noClientas: () => Promise<string[]>; automatico: RegExp }, ahora = new Date()): Promise<string | null> {
  const min = +cfg?.avisoPausaMin;
  if (!(min > 0) || cfg.mabelActiva !== false || o.ausente || silenciado(cfg.avisoPausaHasta, ahora) || esNoche(ahora)) return null;
  if (ahora.getUTCMinutes() % 5) return null; // el repaso corre cada minuto: alcanza con mirar cada 5
  if (Date.parse(cfg.avisoPausa?.proximo) > ahora.getTime()) return null;
  const { data: f, error } = await sb.from('config').select('valor,actualizado').eq('clave', 'mabelActiva').maybeSingle();
  if (error) throw new Error(error.message);
  const t = Date.parse(f?.actualizado);
  if (f?.valor !== false || !(ahora.getTime() - t >= min * 60e3)) return null; // la reactivaron recién, o lleva poco
  const ms = await mensajesDesde(new Date(Math.max(t, ahora.getTime() - MAX_DIAS * 864e5)).toISOString());
  if (!ms.some((m) => m.direccion === 'in')) return null;
  // quien recibe el aviso tampoco es clienta: si contesta "ok, lo miro" no cuenta como espera
  const n = sinContestar(ms, { ...o, noClientas: [...await o.noClientas(), ...await telsAviso()] }).length;
  if (!n || !(await tomar(CANDADO, CADA - 60))) return null; // dos corridas a la vez: avisa una sola
  const r = await avisarTels(textoPausa(new Date(t), n, ahora), n), ok = salio(r), canal = canalTxt(r);
  if (!ok) { await soltar(CANDADO); await tomar(CANDADO, REINTENTO - 60); }
  const proximo = new Date(ahora.getTime() + (ok ? CADA : REINTENTO) * 1000).toISOString();
  await sb.from('config').upsert({ clave: 'avisoPausa', valor: { desde: f.actualizado, ultimo: ahora.toISOString(), proximo, esperando: n, canal }, actualizado: ahora.toISOString() }, { onConflict: 'clave' });
  return `${n} esperando · ${canal}`;
}
