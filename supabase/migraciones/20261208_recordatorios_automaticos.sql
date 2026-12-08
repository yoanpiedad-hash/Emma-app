-- ============================================================================
-- 08/12/2026 · Recordatorios R1/R2 que salen solos (Parte 1 del cierre del vivo)
-- La función whatsapp-recordatorios arma la lista y manda. Esto agrega:
--   1. candados: para que dos corridas (o el botón y el automático) no manden a la vez.
--   2. marcar_recordatorio(): marca recR1 / recR2 en los pedidos sin pisar el resto de los datos.
--   3. La clave interna que usa pg_cron para llamar a la función (se genera acá: NO está en el repo).
--   4. El trabajo de pg_cron cada 5 minutos.
-- Antes de aplicar: cargar en mabel_ajustes la fila RECORDATORIOS_URL con la dirección de la función
-- (https://<proyecto>.supabase.co/functions/v1/whatsapp-recordatorios). Sin esa fila, el cron no llama a nada.
-- Volver atrás: select cron.unschedule('recordatorios-auto');  (lo demás puede quedar, no hace nada solo)
-- ============================================================================

-- 1. Candados ----------------------------------------------------------------
create table if not exists public.candados (
  nombre text primary key,
  hasta timestamptz not null
);
alter table public.candados enable row level security;   -- sin políticas: solo la clave de servicio
revoke all on public.candados from anon, authenticated;

create or replace function public.tomar_candado(p_nombre text, p_segundos int default 300)
 returns boolean language plpgsql security definer set search_path to 'public'
as $f$
declare ok boolean;
begin
  insert into public.candados as c (nombre, hasta) values (p_nombre, now() + make_interval(secs => p_segundos))
  on conflict (nombre) do update set hasta = excluded.hasta where c.hasta < now()
  returning true into ok;
  return coalesce(ok, false);
end $f$;

create or replace function public.soltar_candado(p_nombre text)
 returns void language sql security definer set search_path to 'public'
as $f$ update public.candados set hasta = now() - interval '1 second' where nombre = p_nombre $f$;

revoke all on function public.tomar_candado(text, int) from public, anon, authenticated;
revoke all on function public.soltar_candado(text) from public, anon, authenticated;
grant execute on function public.tomar_candado(text, int) to service_role;
grant execute on function public.soltar_candado(text) to service_role;

-- 2. Marcar el recordatorio en los pedidos (solo esa clave de datos) ------------
create or replace function public.marcar_recordatorio(p_ids text[], p_campo text, p_valor jsonb)
 returns int language plpgsql security definer set search_path to 'public'
as $f$
declare n int;
begin
  if p_campo not in ('recR1', 'recR2') then raise exception 'campo no permitido: %', p_campo; end if;
  update public.pedidos set datos = jsonb_set(datos, array[p_campo], p_valor, true), actualizado = now()
   where id = any(p_ids) and not borrado;
  get diagnostics n = row_count;
  return n;
end $f$;
revoke all on function public.marcar_recordatorio(text[], text, jsonb) from public, anon, authenticated;
grant execute on function public.marcar_recordatorio(text[], text, jsonb) to service_role;

-- 3. Clave interna (aleatoria, generada en la base) -------------------------------
insert into public.mabel_ajustes (clave, valor)
values ('RECORDATORIOS_CLAVE', encode(extensions.gen_random_bytes(24), 'hex'))
on conflict (clave) do nothing;

-- 4. pg_cron cada 5 minutos -------------------------------------------------------
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule('recordatorios-auto') where exists (select 1 from cron.job where jobname = 'recordatorios-auto');
select cron.schedule('recordatorios-auto', '*/5 * * * *', $c$
  select net.http_post(
    url := (select valor from public.mabel_ajustes where clave = 'RECORDATORIOS_URL'),
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-recordatorios-clave', (select valor from public.mabel_ajustes where clave = 'RECORDATORIOS_CLAVE')),
    body := '{"accion":"auto"}'::jsonb,
    timeout_milliseconds := 120000)
  where exists (select 1 from public.mabel_ajustes where clave = 'RECORDATORIOS_URL' and coalesce(valor, '') <> '');
$c$);
