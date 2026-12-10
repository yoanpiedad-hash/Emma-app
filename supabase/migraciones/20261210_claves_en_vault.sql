-- 10/12/2026 · SEG-02 (paso 1): clave propia del repaso de Mabel, en Vault (cifrada), fuera del comando de pg_cron.
-- Aplicada en la base real con el ok de Yoan (emma-prueba está pausada). La clave se genera adentro de la base: no aparece acá ni en ningún lado.
-- 1. La clave del repaso (cabecera x-mabel-repaso). Antes era la misma clave de la ruta del webhook (WEBHOOK_PATH_SECRET).
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'repaso_clave', 'Clave del repaso de Mabel (cabecera x-mabel-repaso)')
 where not exists (select 1 from vault.secrets where name = 'repaso_clave');

-- 2. ¿La clave coincide? Responde solo sí/no: la clave nunca sale de Vault. Solo la usan las funciones (service_role).
create or replace function public.clave_ok(p_nombre text, p_clave text)
 returns boolean language sql stable security definer set search_path = ''
as $f$
  select coalesce(p_nombre in ('repaso_clave') and length(coalesce(p_clave, '')) >= 32
    and exists (select 1 from vault.decrypted_secrets s where s.name = p_nombre and s.decrypted_secret = p_clave), false);
$f$;
revoke all on function public.clave_ok(text, text) from public, anon, authenticated;
grant execute on function public.clave_ok(text, text) to service_role;

-- 3. mabel_ajustes: ya la frenaba RLS (sin políticas); además se quitan los permisos que sobraban (doble candado).
revoke all on public.mabel_ajustes from anon, authenticated;

-- 4. (paso 4, aplicado el 10/12 con Mabel v129 publicada) La tarea del repaso ya no lleva la clave de la ruta del webhook:
--    dirección sin la clave y cabecera leída de Vault. Volver atrás: publicar Mabel v128 y poner la clave vieja en la cabecera.
select cron.alter_job((select jobid from cron.job where jobname = 'mabel-repaso'), command := $c$select net.http_post(
  url := 'https://ssipaovluukkypsbzboe.supabase.co/functions/v1/whatsapp-webhook',
  headers := jsonb_build_object('Content-Type', 'application/json',
    'x-mabel-repaso', (select decrypted_secret from vault.decrypted_secrets where name = 'repaso_clave')),
  body := '{}'::jsonb,
  timeout_milliseconds := 120000)$c$);
