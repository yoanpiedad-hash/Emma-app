-- 10/12/2026 · SEG-06 (parte 3): exportar_respaldo compara contra la HUELLA (sha256) de la clave, no contra la clave en texto común.
-- Aplicada en la base real con el ok de Yoan. Incluye el arreglo del 24/11 (sin clave cargada = siempre rechaza).
-- El Apps Script de la copia a Drive no cambia: manda la misma clave.
-- 1. La huella de la clave actual (se calcula adentro de la base; la clave no aparece acá).
insert into privado.secretos (nombre, valor)
select 'drive_sha256', encode(extensions.digest(valor, 'sha256'), 'hex') from privado.secretos where nombre = 'drive' and length(valor) >= 24
on conflict (nombre) do update set valor = excluded.valor;

-- 2. exportar_respaldo: rechaza si no hay huella, si la clave es corta o si no coincide.
create or replace function public.exportar_respaldo(clave text)
 returns jsonb language plpgsql security definer set search_path to 'public', 'privado'
as $function$
declare d jsonb; h text;
begin
  select valor into h from privado.secretos where nombre = 'drive_sha256';
  if h is null or length(h) <> 64 or clave is null or length(clave) < 24
     or encode(extensions.digest(clave, 'sha256'), 'hex') is distinct from h then
    raise exception 'clave incorrecta';
  end if;
  select datos into d from privado.respaldos order by fecha desc limit 1;
  if d is null or (d->>'fecha')::timestamptz < now() - interval '20 hours' then d := privado.armar_respaldo(); end if;
  return d;
end $function$;

-- 3. Permisos que sobraban: armar y tomar el respaldo solo los usan pg_cron y exportar_respaldo (dueño postgres).
revoke all on function privado.armar_respaldo() from public, anon, authenticated;
revoke all on function privado.tomar_respaldo() from public, anon, authenticated;

-- 4. Probado (clave buena trae la copia; otra clave o vacía: 'clave incorrecta'): se borra la clave en texto común.
delete from privado.secretos where nombre = 'drive';
