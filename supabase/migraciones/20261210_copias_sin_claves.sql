-- 10/12/2026 · Parte 4 (seguridad): las copias no llevan claves.
-- Revisado: ninguna copia llevaba mabel_ajustes (la externa ya las tapaba). La única clave que viajaba era config.grisalClave
-- (planilla de Grisal, la usa Despacho). Ahora sale como '<REDACTADO>' en las tres copias. Si se restaura una copia, volver a cargarla en Config.
-- Aplicada en la base real con el ok de Yoan. Las copias viejas (en la base y en Drive) se borran cuando la nueva lleve 2 semanas andando.

-- Config para las copias, con las claves tapadas. p_sin_autor: saca 'actualizado_por' (como hacía armar_respaldo).
create or replace function privado.config_sin_claves(p_sin_autor boolean default false)
 returns jsonb language sql stable security definer set search_path = ''
as $f$
  select coalesce(jsonb_agg(
           case when t.clave in ('grisalClave') or t.clave ~ '(Clave|Token|Secret|ApiKey)$'
                then jsonb_set(case when p_sin_autor then to_jsonb(t) - 'actualizado_por' else to_jsonb(t) end, '{valor}', '"<REDACTADO>"')
                else case when p_sin_autor then to_jsonb(t) - 'actualizado_por' else to_jsonb(t) end end), '[]'::jsonb)
  from public.config t;
$f$;
revoke all on function privado.config_sin_claves(boolean) from public, anon, authenticated;

-- 1. Respaldo de la nube (lo que baja exportar_respaldo a Drive y guarda tomar_respaldo)
create or replace function privado.armar_respaldo()
 returns jsonb language sql stable security definer set search_path to 'public', 'privado'
as $function$
  select jsonb_build_object(
    'app', 'emma', 'tipo', 'respaldo-nube', 'fecha', now(),
    'clientas',    coalesce((select jsonb_agg(to_jsonb(t) - 'actualizado_por') from clientas t), '[]'),
    'lives',       coalesce((select jsonb_agg(to_jsonb(t) - 'actualizado_por') from lives t), '[]'),
    'pedidos',     coalesce((select jsonb_agg(to_jsonb(t) - 'actualizado_por') from pedidos t), '[]'),
    'modelos',     coalesce((select jsonb_agg(to_jsonb(t) - 'actualizado_por') from modelos t), '[]'),
    'stock',       coalesce((select jsonb_agg(to_jsonb(t) - 'actualizado_por') from stock t), '[]'),
    'movimientos', coalesce((select jsonb_agg(to_jsonb(t) - 'actualizado_por') from movimientos t), '[]'),
    'mostrador',   coalesce((select jsonb_agg(to_jsonb(t) - 'actualizado_por') from mostrador t), '[]'),
    'compras',     coalesce((select jsonb_agg(to_jsonb(t) - 'actualizado_por') from compras t), '[]'),
    'promos',      coalesce((select jsonb_agg(to_jsonb(t) - 'actualizado_por') from promos t), '[]'),
    'pagos',       coalesce((select jsonb_agg(to_jsonb(t) - 'actualizado_por') from pagos t), '[]'),
    'paquetes',    coalesce((select jsonb_agg(to_jsonb(t) - 'actualizado_por') from paquetes t), '[]'),
    'config',      privado.config_sin_claves(true)
  );
$function$;
revoke all on function privado.armar_respaldo() from public, anon, authenticated;

-- 2. Copia diaria en la base (ranuras d01..d31 y m01..m12)
create or replace function privado.hacer_copia()
 returns jsonb language plpgsql security definer set search_path to 'public', 'privado'
as $function$
declare d jsonb; r jsonb; ahora timestamptz := now(); loc timestamp := now() at time zone 'America/Montevideo';
begin
  d := jsonb_build_object(
    'clientas',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.clientas t),
    'lives',       (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.lives t),
    'pedidos',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.pedidos t),
    'stock',       (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.stock t),
    'movimientos', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.movimientos t),
    'mostrador',   (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.mostrador t),
    'compras',     (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.compras t),
    'pagos',       (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.pagos t),
    'paquetes',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.paquetes t),
    'config',      privado.config_sin_claves(false),
    'miembros',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.miembros t)
  );
  r := jsonb_build_object(
    'clientas',    (select count(*) from public.clientas where not borrado),
    'lives',       (select count(*) from public.lives where not borrado),
    'pedidos',     (select count(*) from public.pedidos where not borrado),
    'stock',       (select count(*) from public.stock where not borrado),
    'compras',     (select count(*) from public.compras where not borrado),
    'pagos',       (select count(*) from public.pagos where not borrado),
    'paquetes',    (select count(*) from public.paquetes where not borrado),
    'movimientos', (select count(*) from public.movimientos),
    'bytes',       octet_length(d::text)
  );
  insert into privado.copias (ranura, fecha, resumen, datos) values ('d' || to_char(loc, 'DD'), ahora, r, d)
    on conflict (ranura) do update set fecha = excluded.fecha, resumen = excluded.resumen, datos = excluded.datos;
  if extract(day from loc) = 1 then
    insert into privado.copias (ranura, fecha, resumen, datos) values ('m' || to_char(loc, 'MM'), ahora, r, d)
      on conflict (ranura) do update set fecha = excluded.fecha, resumen = excluded.resumen, datos = excluded.datos;
  end if;
  return r;
end $function$;
revoke all on function privado.hacer_copia() from public, anon, authenticated;

-- 3. Respaldo externo completo (función respaldo-completo): config también con las claves tapadas
create or replace function public.respaldo_completo(clave text)
 returns jsonb language plpgsql stable security definer set search_path to 'public', 'privado', 'extensions' set statement_timeout to '120s'
as $function$
declare d jsonb := '{}'::jsonb; t record; filas jsonb; cuenta jsonb := '{}'::jsonb;
begin
  if not public.respaldo_clave_ok(clave) then raise exception 'clave incorrecta'; end if;
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'r' order by c.relname loop
    if t.relname = 'mabel_ajustes' then
      select coalesce(jsonb_agg(jsonb_build_object('clave', a.clave, 'actualizado', a.actualizado,
               'valor', case when a.clave ~* '(secret|token|key|clave)' then '<REDACTADO>' else a.valor end)), '[]')
        into filas from public.mabel_ajustes a;
    elsif t.relname = 'config' then
      filas := privado.config_sin_claves(false);
    else
      execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.%I x', t.relname) into filas;
    end if;
    d := d || jsonb_build_object(t.relname, filas);
    cuenta := cuenta || jsonb_build_object(t.relname, jsonb_array_length(filas));
  end loop;
  d := d || jsonb_build_object(
    '_usuarios', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'email', u.email, 'creado', u.created_at)), '[]') from auth.users u),
    '_comprobantes', (select coalesce(jsonb_agg(jsonb_build_object('path', o.name, 'tam', (o.metadata->>'size')::bigint,
                        'tipo', o.metadata->>'mimetype', 'creado', o.created_at) order by o.name), '[]')
                      from storage.objects o where o.bucket_id = 'comprobantes'));
  cuenta := cuenta || jsonb_build_object('_comprobantes', jsonb_array_length(d->'_comprobantes'));
  return jsonb_build_object('app', 'emma', 'tipo', 'respaldo-completo', 'version', 1, 'fecha', now(),
                            'cuenta', cuenta, 'tablas', d);
end $function$;
revoke all on function public.respaldo_completo(text) from public, anon, authenticated;
grant execute on function public.respaldo_completo(text) to service_role;
