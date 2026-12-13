-- ============================================================================
-- Saldo a favor unificado · PASO 1 (11/12/2026) · solo cosas nuevas
-- Deshacer: 20261211_saldo_a_favor_paso1_deshacer.sql
--
-- Qué hace (y qué NO):
-- 1. Tabla nueva saldo_movimientos: cada peso del saldo con su origen (entra) o su uso (sale).
-- 2. Funciones nuevas para calcular el saldo de una clienta desde sus movimientos
--    (las salidas gastan primero lo que vence antes) y para marcar lo vencido.
-- 3. Tarea diaria saldo-vencer a las 7:30 de Uruguay (10:30 UTC): solo agrega movimientos
--    "vencido" (cambios con más de 30 días). No manda mensajes ni alertas.
-- 4. Arranque: el saldo de hoy de cada ficha entra como "pagó de más" (no vence; si tenía
--    saldoVence, lo mantiene). Pedidos activos con saldoAplicado: par +X / −X.
--
-- NO toca tablas existentes: no hay triggers en clientas ni en ninguna tabla que usen la app
-- o Mabel, y no escribe la ficha. La app y Mabel publicadas siguen igual.
-- El paso 2 (con la app y Mabel nuevas) pone la ficha a leer de acá y la protege.
-- ============================================================================

create table if not exists public.saldo_movimientos (
  id          text primary key,
  clienta_id  text not null,
  fecha       timestamptz not null default now(),
  monto       integer not null,            -- + entra, − sale
  origen      text not null check (origen in (
                'adelanto','demas','cambio','envio','anterior','manual',      -- entradas
                'pedido','envio_cadete','devuelto','vencido','ajuste_baja')), -- salidas
  estado      text not null default 'vigente' check (estado in ('vigente','consulta','a_devolver','devuelto')),
  vence       date,                         -- cambios (30 días) o un saldo viejo que ya vencía
  ref         text,                         -- pedido, cambio, pago o comprobante
  por         text,
  datos       jsonb not null default '{}'::jsonb,
  borrado     boolean not null default false,
  actualizado timestamptz not null default now(),
  constraint saldo_signo_ok check ((origen in ('pedido','envio_cadete','devuelto','vencido','ajuste_baja')) = (monto <= 0))
);
create index if not exists saldo_mov_clienta on public.saldo_movimientos (clienta_id) where not borrado;
alter table public.saldo_movimientos enable row level security;
drop policy if exists saldo_mov_leer on public.saldo_movimientos;
drop policy if exists saldo_mov_alta on public.saldo_movimientos;
drop policy if exists saldo_mov_cambio on public.saldo_movimientos;
create policy saldo_mov_leer   on public.saldo_movimientos for select to authenticated using (privado.es_miembro());
create policy saldo_mov_alta   on public.saldo_movimientos for insert to authenticated with check (privado.es_miembro());
create policy saldo_mov_cambio on public.saldo_movimientos for update to authenticated using (privado.es_miembro()) with check (privado.es_miembro());
revoke all on public.saldo_movimientos from anon;
grant select, insert, update on public.saldo_movimientos to authenticated;
grant all on public.saldo_movimientos to service_role;

-- Quién y cuándo (en la tabla nueva): miembros.nombre o "Mabel / servidor"
create or replace function privado.saldo_por()
 returns trigger language plpgsql security definer set search_path to 'public','privado'
as $f$
begin
  new.actualizado := now();
  if coalesce(new.por, '') = '' then
    new.por := coalesce((select m.nombre from public.miembros m where m.user_id = auth.uid()),
                        case when coalesce(auth.role(), '') = 'service_role' then 'Mabel / servidor' else '' end);
  end if;
  return new;
end $f$;
drop trigger if exists saldo_mov_por on public.saldo_movimientos;
create trigger saldo_mov_por before insert or update on public.saldo_movimientos for each row execute function privado.saldo_por();

-- ---------- Saldo de una clienta desde sus movimientos (solo lee) ----------
create or replace function privado.saldo_calcular(cid text)
 returns jsonb language plpgsql stable set search_path to 'public'
as $f$
declare
  sal integer; e record; resto integer; det jsonb := '{}'::jsonb; total integer := 0;
  prox date := null; prox_monto integer := 0; a_dev integer; consulta integer;
begin
  select coalesce(-sum(monto), 0) into sal from public.saldo_movimientos
   where clienta_id = cid and not borrado and monto < 0;
  for e in select origen, monto, vence from public.saldo_movimientos
            where clienta_id = cid and not borrado and monto > 0 and estado = 'vigente'
            order by vence nulls last, fecha, id loop
    resto := greatest(0, e.monto - sal);
    sal := greatest(0, sal - e.monto);
    if resto > 0 then
      total := total + resto;
      det := jsonb_set(det, array[e.origen], to_jsonb(coalesce((det->>e.origen)::int, 0) + resto));
      if e.vence is not null and (prox is null or e.vence < prox) then prox := e.vence; prox_monto := resto;
      elsif e.vence is not null and e.vence = prox then prox_monto := prox_monto + resto; end if;
    end if;
  end loop;
  select coalesce(sum(monto), 0) into a_dev    from public.saldo_movimientos where clienta_id = cid and not borrado and estado = 'a_devolver';
  select coalesce(sum(monto), 0) into consulta from public.saldo_movimientos where clienta_id = cid and not borrado and estado = 'consulta';
  return jsonb_build_object('total', total, 'porOrigen', det, 'proxVence', prox, 'proxVenceMonto', prox_monto,
                            'aDevolver', a_dev, 'enConsulta', consulta, 'sinCubrir', sal);   -- sinCubrir > 0: se usó más de lo que había
end $f$;
revoke all on function privado.saldo_calcular(text) from public;
grant execute on function privado.saldo_calcular(text) to authenticated, service_role;

-- ---------- Vencidos (solo agrega movimientos "vencido"; no avisa a nadie) ----------
create or replace function privado.saldo_vencer()
 returns integer language plpgsql security definer set search_path to 'public','privado'
as $f$
declare c record; sal integer; e record; resto integer; venc integer; n integer := 0;
        hoy date := (now() at time zone 'America/Montevideo')::date;
begin
  for c in select distinct clienta_id from public.saldo_movimientos
            where not borrado and monto > 0 and estado = 'vigente' and vence < hoy loop
    select coalesce(-sum(monto), 0) into sal from public.saldo_movimientos where clienta_id = c.clienta_id and not borrado and monto < 0;
    venc := 0;
    for e in select monto, vence from public.saldo_movimientos
              where clienta_id = c.clienta_id and not borrado and monto > 0 and estado = 'vigente'
              order by vence nulls last, fecha, id loop
      resto := greatest(0, e.monto - sal); sal := greatest(0, sal - e.monto);
      if e.vence is not null and e.vence < hoy then venc := venc + resto; end if;
    end loop;
    if venc > 0 then
      insert into public.saldo_movimientos (id, clienta_id, monto, origen, por)
      values ('sv-' || c.clienta_id || '-' || to_char(hoy, 'YYYYMMDD'), c.clienta_id, -venc, 'vencido', 'vencimiento automático')
      on conflict (id) do nothing;
      n := n + 1;
    end if;
  end loop;
  return n;
end $f$;
revoke all on function privado.saldo_vencer() from public;
grant execute on function privado.saldo_vencer() to service_role;

-- 7:30 de Uruguay = 10:30 UTC (lejos de los retiros de las 7:50 y de las copias)
select cron.schedule('saldo-vencer', '30 10 * * *', $c$ select privado.saldo_vencer(); $c$);

-- ---------- Arranque (ids fijos: si se repite, no duplica) ----------
insert into public.saldo_movimientos (id, clienta_id, monto, origen, ref, por, datos)
select 'sa-' || p.id, p.clienta_id, floor((p.datos->>'saldoAplicado')::numeric)::int, 'anterior', p.id, 'arranque 11/12',
       '{"nota":"ya aplicado en el pedido antes del registro"}'::jsonb
  from public.pedidos p
 where not p.borrado and p.estado in ('pendiente','listo','guardado') and coalesce((p.datos->>'saldoAplicado')::numeric, 0) >= 1
on conflict (id) do nothing;
insert into public.saldo_movimientos (id, clienta_id, monto, origen, ref, por)
select 'sp-' || p.id, p.clienta_id, -floor((p.datos->>'saldoAplicado')::numeric)::int, 'pedido', p.id, 'arranque 11/12'
  from public.pedidos p
 where not p.borrado and p.estado in ('pendiente','listo','guardado') and coalesce((p.datos->>'saldoAplicado')::numeric, 0) >= 1
on conflict (id) do nothing;
insert into public.saldo_movimientos (id, clienta_id, monto, origen, vence, por)
select 'si-' || c.id, c.id, floor((c.datos->>'saldoFavor')::numeric)::int, 'demas',
       case when c.datos->>'saldoVence' ~ '^\d{4}-\d{2}-\d{2}' then left(c.datos->>'saldoVence', 10)::date end, 'arranque 11/12'
  from public.clientas c
 where not c.borrado and coalesce((c.datos->>'saldoFavor')::numeric, 0) >= 1
on conflict (id) do nothing;
