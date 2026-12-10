-- PLA-10 (10/12): registro de quién marcó, cambió o anuló un pago, cuándo y el valor anterior.
-- SOLO AGREGA: una tabla nueva (pagos_registro), una función nueva y un trigger nuevo en pagos.
-- No cambia ni borra filas, columnas ni permisos que ya existen.
--
-- Cómo funciona: cada vez que una fila de `pagos` se crea, cambia de monto/cuenta/pedido/fecha/parcial
-- o se anula (borrado = true; la app ya anula así), la base anota una fila en pagos_registro.
-- Lo hace la base sola: vale igual para la app (cualquier pantalla) y para Mabel, sin tocar su código.
-- Quién: el usuario de la sesión (nombre de `miembros`) o "Mabel / servidor" si lo hizo una función.
-- Un re-guardado sin cambios (la app re-sube la misma fila) no anota nada.
-- Restaurar una copia desde el SQL Editor no anota nada (no hay sesión ni rol de servidor).
-- Nadie puede escribir ni borrar el registro desde la app: solo leerlo (miembros).

create table if not exists public.pagos_registro (
  id         bigint generated always as identity primary key,
  ts         timestamptz not null default now(),
  pago_id    text not null,
  pedido_id  text,
  accion     text not null check (accion in ('alta', 'cambio', 'anulado', 'restaurado')),
  antes      jsonb,
  despues    jsonb,
  por        uuid,
  por_nombre text,
  rol        text
);
create index if not exists pagos_registro_pedido on public.pagos_registro (pedido_id, ts);
create index if not exists pagos_registro_pago on public.pagos_registro (pago_id, ts);

alter table public.pagos_registro enable row level security;
revoke all on public.pagos_registro from anon, authenticated;
grant select on public.pagos_registro to authenticated;
create policy pagos_registro_leer on public.pagos_registro for select to authenticated using (privado.es_miembro());

create or replace function privado.registrar_pago() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r text := coalesce(auth.role(), '');
  a text;
  v_antes jsonb;
  v_desp jsonb;
  nom text;
begin
  if r not in ('authenticated', 'service_role') then return new; end if;
  v_desp := jsonb_build_object('monto', new.monto, 'cuenta', new.cuenta, 'pedido_id', new.pedido_id, 'fecha', new.fecha,
    'borrado', coalesce(new.borrado, false), 'parcial', coalesce((new.datos->>'parcial')::boolean, false), 'origen', new.datos->>'origen');
  if tg_op = 'INSERT' then
    a := case when coalesce(new.borrado, false) then 'anulado' else 'alta' end;
  else
    v_antes := jsonb_build_object('monto', old.monto, 'cuenta', old.cuenta, 'pedido_id', old.pedido_id, 'fecha', old.fecha,
      'borrado', coalesce(old.borrado, false), 'parcial', coalesce((old.datos->>'parcial')::boolean, false), 'origen', old.datos->>'origen');
    if not coalesce(old.borrado, false) and coalesce(new.borrado, false) then a := 'anulado';
    elsif coalesce(old.borrado, false) and not coalesce(new.borrado, false) then a := 'restaurado';
    elsif (v_antes - 'origen') is distinct from (v_desp - 'origen') then a := 'cambio';
    else return new;  -- re-guardado sin cambios
    end if;
  end if;
  if r = 'authenticated' then select nombre into nom from public.miembros where user_id = auth.uid(); else nom := 'Mabel / servidor'; end if;
  insert into public.pagos_registro (pago_id, pedido_id, accion, antes, despues, por, por_nombre, rol)
    values (new.id, new.pedido_id, a, v_antes, v_desp, auth.uid(), nom, r);
  return new;
end $$;
revoke all on function privado.registrar_pago() from public, anon, authenticated;

drop trigger if exists registrar_pagos on public.pagos;
create trigger registrar_pagos after insert or update on public.pagos
  for each row execute function privado.registrar_pago();
