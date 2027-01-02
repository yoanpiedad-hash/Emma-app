// Entorno de mentira para correr Mabel de verdad (app.ts completa) sin tocar nada real: base Postgres local con la misma estructura
// (base.sql), WhatsApp y Claude falsos, y reloj corrido. Ver correr.ts.
import pg from 'npm:pg@8.13.1';

export const db = new pg.Client({ connectionString: Deno.env.get('BASE_LOCAL') || 'postgres://postgres@127.0.0.1:5499/postgres' });
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(Deno.env.get('BASE_LOCAL') || '@127.0.0.1:')) throw new Error('BASE_LOCAL tiene que ser de esta computadora');
await db.connect();
let cola: Promise<unknown> = Promise.resolve();
export const q = (t: string, v: unknown[] = []): Promise<any> => { const p = cola.then(() => db.query(t, v)); cola = p.catch(() => {}); return p; };
const tipos: Record<string, Record<string, string>> = {};
for (const r of (await q(`select c.relname t, a.attname c, format_type(a.atttypid, a.atttypmod) ty from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace`)).rows) (tipos[r.t] ||= {})[r.c] = r.ty;
const PK: Record<string, string> = { config: 'clave', mabel_ajustes: 'clave', candados: 'nombre', mabel_turnos: 'tel_key', miembros: 'user_id' };

// ─── Reloj ───
const FechaReal = Date, esperarReal = globalThis.setTimeout;
let corrido = 0;
globalThis.Date = class extends FechaReal { constructor(...a: any[]) { if (a.length) super(...(a as [any])); else super(FechaReal.now() + corrido); } static override now() { return FechaReal.now() + corrido; } } as any;
export async function ponerHora(iso: string) { corrido = FechaReal.parse(iso) - FechaReal.now(); await q('update reloj set corrido = make_interval(secs => $1)', [corrido / 1000]); }
export async function pasar(min: number) { corrido += min * 60e3; await q('update reloj set corrido = make_interval(secs => $1)', [corrido / 1000]); }
export const real = (ms: number) => new Promise((r) => esperarReal(r, ms));
// Las esperas de Mabel (silencio de la clienta, reintentos) no se esperan de verdad: se adelanta el reloj.
globalThis.setTimeout = ((f: any, ms = 0, ...a: any[]) => {
  if (ms >= 1000 && /whatsapp-(webhook|recordatorios)\//.test(new Error().stack || '')) return esperarReal(async () => { await pasar(ms / 60e3); f(...a); }, 15);
  return esperarReal(f, ms, ...a);
}) as any;

// ─── Base: lo que usa supabase-js de PostgREST, traducido a SQL ───
const id = (s: string) => { if (!/^\w+$/.test(s)) throw new Error('nombre raro: ' + s); return '"' + s + '"'; };
const camino = (c: string) => { const p = c.split(/(->>|->)/); let s = id(p[0]); for (let i = 1; i < p.length; i += 2) s += p[i] + "'" + p[i + 1].replace(/'/g, "''") + "'"; return s; };
const partir = (s: string) => { const out: string[] = []; let n = 0, c = false, a = ''; for (let i = 0; i < s.length; i++) { const x = s[i]; if (c) { a += x; if (x === '\\') a += s[++i]; else if (x === '"') c = false; continue; } if (x === '"') c = true; if (x === '(' || x === '{') n++; if (x === ')' || x === '}') n--; if (x === ',' && !n) { out.push(a); a = ''; } else a += x; } if (a) out.push(a); return out; };
const sinComillas = (s: string) => /^".*"$/s.test(s) ? s.slice(1, -1).replace(/\\(.)/g, '$1') : s;
function cond(tabla: string, col: string, expr: string, v: unknown[]): string {
  let no = ''; if (expr.startsWith('not.')) { no = 'not '; expr = expr.slice(4); }
  const k = expr.indexOf('.'), op = expr.slice(0, k); let val = expr.slice(k + 1);
  const js = col.includes('->'), ty = js ? (/->>[^>]*$/.test(col) ? 'text' : 'jsonb') : tipos[tabla]?.[col]; if (!ty) throw new Error(`columna inexistente: ${tabla}.${col}`);
  const c = camino(col), poner = (x: string, t = ty) => { v.push(x); return `$${v.length}::text::${t}`; };
  const S: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' };
  if (op === 'is') { if (!['null', 'true', 'false'].includes(val)) throw new Error('is.' + val); return `${no}(${c} is ${val})`; }
  if (op === 'in') return `${no}(${c} = any(array[${partir(val.slice(1, -1)).map((x) => poner(sinComillas(x))).join(',')}]::${ty}[]))`;
  if (op === 'like' || op === 'ilike') return `${no}(${c} ${op} ${poner(sinComillas(val).replace(/\*/g, '%'), 'text')})`;
  if (op === 'cs') return `${no}(${c} @> ${poner(val)})`;
  if (op === 'ov') return `${no}(${c} && ${poner(val)})`;
  if (S[op]) return `${no}(${c} ${S[op]} ${poner(val)})`;
  throw new Error('operador no previsto: ' + expr);
}
function grupo(tabla: string, modo: string, s: string, v: unknown[]): string { // or=(a.eq.1,and(b.gt.2,...))
  return '(' + partir(s).map((x) => { const m = /^(and|or|not\.and|not\.or)\((.*)\)$/s.exec(x); if (m) return (m[1].startsWith('not.') ? 'not ' : '') + grupo(tabla, m[1].replace('not.', ''), m[2], v);
    const d = /^((?:\w+)(?:->>?[\w]+)*)\.(.*)$/s.exec(x); if (!d) throw new Error('or raro: ' + x); const e = d[2]; const k = /^(not\.)?(\w+)\./.exec(e)!; return cond(tabla, d[1], k[0] + (k[2] === 'in' ? e.slice(k[0].length) : sinComillas(e.slice(k[0].length))), v); }).join(` ${modo} `) + ')';
}
const columnas = (s: string) => s === '*' || !s ? '*' : partir(s).map((c) => { const m = /^(\w+):(.*)$/.exec(c); const col = m ? m[2] : c; return camino(col) + ' as ' + id(m ? m[1] : col.split(/->>?/).pop()!); }).join(', ');
const resp = (b: unknown, status = 200, h: Record<string, string> = {}) => new Response(status === 204 || b === null ? null : JSON.stringify(b), { status, headers: { 'content-type': 'application/json', ...h } });
export const fallas: string[] = [];
async function rest(u: URL, o: any): Promise<Response> {
  const met = o.method || 'GET', H = new Headers(o.headers), prefer = H.get('prefer') || '', cuerpo = o.body ? JSON.parse(String(o.body)) : null;
  const ruta = u.pathname.replace('/rest/v1/', '');
  try {
    if (ruta.startsWith('rpc/')) {
      const f = ruta.slice(4), ar = (await q(`select unnest(proargnames) n, format_type(unnest(proargtypes::oid[]), null) t, prorettype::regtype::text r from pg_proc where proname = $1`, [f])).rows; if (!ar.length) throw new Error('función inexistente: ' + f);
      const ks = Object.keys(cuerpo || {}), T = Object.fromEntries(ar.map((x: any) => [x.n, x.t]));
      const vs = ks.map((k) => T[k] === 'jsonb' ? JSON.stringify(cuerpo[k]) : cuerpo[k]);
      const r = await q(`select to_json(${id(f)}(${ks.map((k, i) => { if (!T[k]) throw new Error(f + ': parámetro ' + k); return `${id(k)} => $${i + 1}::${T[k]}`; }).join(', ')})) x`, vs);
      return ar[0].r === 'void' ? resp(null, 204) : resp(r.rows[0].x);
    }
    const t = ruta; if (!tipos[t]) throw new Error('tabla inexistente: ' + t);
    const v: unknown[] = [], donde: string[] = []; let orden = '', lim = 1000, des = 0, sel = '*', onc = '';
    let cols: string[] = [];
    for (const [k, x] of u.searchParams) {
      if (k === 'select') sel = x; else if (k === 'order') orden = ' order by ' + x.split(',').map((y) => { const [c, ...m] = y.split('.'); return camino(c) + (m.includes('desc') ? ' desc' : '') + (m.includes('nullsfirst') ? ' nulls first' : m.includes('nullslast') ? ' nulls last' : ''); }).join(', ');
      else if (k === 'limit') lim = Math.min(1000, +x); else if (k === 'offset') des = +x; else if (k === 'on_conflict') onc = x; else if (k === 'columns') cols = x.split(',').map(sinComillas);
      else if (k === 'or' || k === 'and') donde.push(grupo(t, k, x.slice(1, -1), v)); else donde.push(cond(t, k, x, v));
    }
    const w = donde.length ? ' where ' + donde.join(' and ') : ''; let filas: any[] | null = null, cont = '*';
    if (met === 'GET' || met === 'HEAD') {
      if (/count=exact/.test(prefer)) cont = String((await q(`select count(*) n from ${id(t)}${w}`, v)).rows[0].n);
      if (met === 'HEAD') return new Response(null, { status: 200, headers: { 'content-range': '*/' + cont } });
      filas = (await q(`select coalesce(json_agg(z), '[]') x from (select ${columnas(sel)} from ${id(t)}${w}${orden} limit ${lim} offset ${des}) z`, v)).rows[0].x;
    } else if (met === 'POST') {
      const l = Array.isArray(cuerpo) ? cuerpo : [cuerpo]; if (!cols.length) cols = [...new Set(l.flatMap((x: any) => Object.keys(x)))];
      for (const c of cols) if (!tipos[t][c]) throw new Error(`columna inexistente: ${t}.${c}`);
      const conf = /resolution=(\w+)/.exec(prefer)?.[1], pk = onc || PK[t] || 'id', up = cols.filter((c) => c !== pk);
      const r = await q(`insert into ${id(t)} (${cols.map(id)}) select ${cols.map(id)} from jsonb_populate_recordset(null::${id(t)}, $1::jsonb)${conf === 'merge' ? ` on conflict (${id(pk)}) do ${up.length ? 'update set ' + up.map((c) => `${id(c)} = excluded.${id(c)}`) : 'nothing'}` : conf === 'ignore' ? ` on conflict (${id(pk)}) do nothing` : ''} returning to_json(${id(t)}.*) j`, [JSON.stringify(l)]);
      filas = r.rows.map((x: any) => x.j);
    } else if (met === 'PATCH') {
      cols = Object.keys(cuerpo); for (const c of cols) if (!tipos[t][c]) throw new Error(`columna inexistente: ${t}.${c}`);
      v.push(JSON.stringify(cuerpo)); const r = await q(`update ${id(t)} set ${cols.map((c) => `${id(c)} = (jsonb_populate_record(null::${id(t)}, $${v.length}::jsonb)).${id(c)}`)}${w} returning to_json(${id(t)}.*) j`, v); filas = r.rows.map((x: any) => x.j);
    } else if (met === 'DELETE') { if (!w) throw new Error('borrado sin filtro'); filas = (await q(`delete from ${id(t)}${w} returning to_json(${id(t)}.*) j`, v)).rows.map((x: any) => x.j); }
    if (met !== 'GET') { if (!/return=representation/.test(prefer)) return resp(null, met === 'POST' ? 201 : 204); if (sel !== '*') filas = filas!.map((f) => Object.fromEntries(partir(sel).map((c) => [c, f[c]]))); }
    if (/pgrst\.object/.test(H.get('accept') || '')) return filas!.length === 1 ? resp(filas![0]) : resp({ code: 'PGRST116', message: 'no es una sola fila', details: `The result contains ${filas!.length} rows`, hint: null }, 406);
    return resp(filas, met === 'POST' ? 201 : 200, { 'content-range': '0-' + filas!.length + '/' + cont });
  } catch (e: any) { if (!e.code || /^(42|22)/.test(e.code)) fallas.push(`${met} ${decodeURIComponent(u.pathname + u.search).slice(0, 260)} → ${e.message}`); return resp({ code: e.code || 'XX', message: e.message, details: null, hint: null }, 400); }
}

// ─── WhatsApp, archivos y Claude falsos ───
export type Envio = { a: string; que: string; texto: string; ok: boolean };
export const mandados: Envio[] = [];
export const mundo: { waFalla: (b: any) => boolean; claude: (b: any) => any; lectura: any; pedidosClaude: any[]; alPedir: null | (() => Promise<void>) } = { waFalla: () => false, claude: () => 'Hola bella!', lectura: { es_comprobante: false }, pedidosClaude: [], alPedir: null };
const archivos = new Map<string, Uint8Array>(); let nwa = 0;
function revisarPedido(b: any) { // lo que la API de verdad rechazaría
  const m = b.messages || []; if (!m.length) fallas.push('Claude: sin mensajes'); if (m[0]?.role !== 'user') fallas.push('Claude: no empieza con user');
  m.forEach((x: any, i: number) => { if (!x.content || (Array.isArray(x.content) && !x.content.length)) fallas.push('Claude: turno vacío');
    const us = i && Array.isArray(m[i - 1].content) ? m[i - 1].content.filter((c: any) => c.type === 'tool_use').map((c: any) => c.id) : []; const rs = Array.isArray(x.content) ? x.content.filter((c: any) => c.type === 'tool_result').map((c: any) => c.tool_use_id) : []; if (us.join() !== rs.join()) fallas.push('Claude: herramientas sin su resultado'); });
  const s = JSON.stringify([b.system, m]); for (const w of ['undefined', 'NaN', '[object Object]', 'Invalid Date']) if (s.includes(w)) fallas.push(`Claude: "${w}" en el texto: …${s.slice(Math.max(0, s.indexOf(w) - 60), s.indexOf(w) + 40)}…`);
}
globalThis.fetch = (async (e: any, o: any = {}) => {
  if (e instanceof Request) { o = { method: e.method, headers: e.headers, body: ['GET', 'HEAD'].includes(e.method) ? undefined : await e.text(), ...o }; e = e.url; }
  const u = new URL(String(e));
  if (u.hostname === 'base.local') {
    if (u.pathname.startsWith('/rest/v1/')) return rest(u, o);
    if (u.pathname.startsWith('/storage/v1/object/')) { const k = u.pathname.replace('/storage/v1/object/', ''); if ((o.method || 'GET') === 'GET') { const a = archivos.get(k); return a ? new Response(a as any, { headers: { 'content-type': 'image/jpeg' } }) : resp({ error: 'no está' }, 404); } const b = o.body; archivos.set(k, b instanceof Uint8Array ? b : new Uint8Array(await new Response(b).arrayBuffer())); return resp({ Key: k, path: k, Id: '1' }); }
  }
  if (u.hostname === 'wa.local') {
    if (u.pathname.startsWith('/archivo/')) return new Response(new TextEncoder().encode('foto ' + u.pathname), { headers: { 'content-type': 'image/jpeg' } });
    if (!u.pathname.endsWith('/messages')) return resp({ url: 'https://wa.local/archivo/' + u.pathname.split('/').pop(), mime_type: 'image/jpeg' });
    const b = JSON.parse(String(o.body)); if (b.status === 'read') return resp({ success: true });
    const mal = mundo.waFalla(b); mandados.push({ a: String(b.to).replace(/^598/, ''), que: b.type === 'template' ? 'plantilla ' + b.template.name : b.type, texto: b.type === 'template' ? (b.template.components?.find((c: any) => c.type === 'body')?.parameters || []).map((p: any) => p.text).join(' | ') : b.text?.body || '', ok: !mal });
    return mal ? resp({ error: { message: 'Recipient not available', code: 131026 } }, 400) : resp({ messages: [{ id: 'wamid.sal' + ++nwa }] });
  }
  if (u.hostname === 'api.anthropic.com') {
    const b = JSON.parse(String(o.body));
    if (/haiku/.test(b.model)) return resp({ content: [{ type: 'text', text: JSON.stringify(mundo.lectura) }], stop_reason: 'end_turn', usage: {} });
    revisarPedido(b); mundo.pedidosClaude.push(b); if (mundo.alPedir) { const f = mundo.alPedir; mundo.alPedir = null; await f(); }
    const r = mundo.claude(b); if (r?.status) return resp(r.j, r.status);
    const c = typeof r === 'string' ? [{ type: 'text', text: r }] : r.map((x: any, i: number) => ({ type: 'tool_use', id: 'tu_' + mundo.pedidosClaude.length + '_' + i, ...x }));
    return resp({ id: 'msg', role: 'assistant', content: c, stop_reason: typeof r === 'string' ? 'end_turn' : 'tool_use', usage: { input_tokens: 10, output_tokens: 5 } });
  }
  fallas.push('salida a internet no prevista: ' + u.hostname); throw new Error('sin internet en la prueba: ' + u.hostname);
}) as any;

// ─── Función ───
const env: Record<string, string> = { SUPABASE_URL: 'http://base.local', SUPABASE_SERVICE_ROLE_KEY: 'x', WHATSAPP_API_BASE: 'https://wa.local/v1', WHATSAPP_PHONE_NUMBER_ID: '111', WHATSAPP_TOKEN: 'x', ANTHROPIC_API_KEY: 'x', WEBHOOK_PATH_SECRET: 'ruta-secreta-de-mentira-para-pruebas' };
Deno.env.get = ((k: string) => env[k]) as any;
const fondo: Promise<unknown>[] = []; (globalThis as any).EdgeRuntime = { waitUntil: (p: Promise<unknown>) => { fondo.push(p.catch((e) => fallas.push('tarea: ' + e.message))); } };
let atender: (r: Request) => Promise<Response>; Deno.serve = ((a: any) => { atender = a; }) as any;
export const errores: string[] = []; for (const k of ['error', 'warn'] as const) console[k] = (...a: any[]) => { errores.push(a.map(String).join(' ')); };
const listo = async () => { while (fondo.length) await Promise.all(fondo.splice(0)); await real(5); if (fondo.length) await listo(); };
export async function cargar(carpeta: string, funcion = 'whatsapp-webhook/app.ts') { await import('file://' + carpeta + '/' + funcion); }
let nm = 0;
const aviso = async (campo: string, valor: any) => { const r = await atender(new Request('http://f/whatsapp-webhook/' + env.WEBHOOK_PATH_SECRET, { method: 'POST', body: JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '1', changes: [{ field: campo, value: { metadata: { phone_number_id: '111' }, ...valor } }] }] }) })); if (r.status !== 200) fallas.push('webhook ' + r.status); };
export async function escribe(tel: string, ...ms: (string | { foto: string })[]) { for (const m of ms) { const i = 'wamid.ent' + ++nm; await aviso('messages', { messages: [typeof m === 'string' ? { from: '598' + tel, id: i, type: 'text', text: { body: m } } : { from: '598' + tel, id: i, type: 'image', image: { id: 'm' + nm, caption: m.foto } }] }); } await listo(); }
export async function equipoEscribe(tel: string, texto: string) { await aviso('smb_message_echoes', { message_echoes: [{ to: '598' + tel, id: 'wamid.eco' + ++nm, type: 'text', text: { body: texto } }] }); await listo(); }
export async function repaso() { const r = await atender(new Request('http://f/x', { method: 'POST', headers: { 'x-mabel-repaso': 'r'.repeat(40) }, body: '{}' })); const j = await r.json(); await listo(); return j; }
export async function recordatorios() { const r = await atender(new Request('http://f/x', { method: 'POST', headers: { 'x-recordatorios-clave': 'r'.repeat(40) }, body: '{}' })); const j = await r.json(); await listo(); return j; }
