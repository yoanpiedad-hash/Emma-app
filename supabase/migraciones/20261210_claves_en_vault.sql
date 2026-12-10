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
