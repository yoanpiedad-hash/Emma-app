-- ============================================================================
-- 09/12/2026 · Envíos de cadetería no entregados (correo diario de GrisalExpress)
-- La función grisal-envios lee el correo (lo manda el Apps Script del Gmail de Emma), guarda un caso por paquete y
-- avisa a la clienta, a Grisal y a Yoan (whatsapp-webhook/envios.ts). Esto agrega:
--   1. envios_casos: un caso por paquete (solo la clave de servicio; la app lo ve por la función).
--   2. envios_correos: cada correo recibido (para no procesarlo dos veces y poder revisarlo).
--   3. La clave interna que usan el Apps Script y pg_cron (se genera acá: NO está en el repo).
--   4. pg_cron cada 5 minutos (mensajes de las 8:00, recordatorio de las 10:30, alertas de las 11:30).
-- Antes de aplicar: cargar en mabel_ajustes la fila GRISAL_ENVIOS_URL con la dirección de la función
-- (https://<proyecto>.supabase.co/functions/v1/grisal-envios). Sin esa fila, el cron no llama a nada.
-- Usa tomar_candado/soltar_candado de 20261208_recordatorios_automaticos.sql.
-- Volver atrás: select cron.unschedule('grisal-envios-tic');  (las tablas pueden quedar, no hacen nada solas)
-- ============================================================================

-- 1. Casos --------------------------------------------------------------------
create table if not exists public.envios_casos (
  id text primary key,
  datos jsonb not null default '{}'::jsonb,
  borrado boolean not null default false,
  creado timestamptz not null default now(),
  actualizado timestamptz not null default now()
);
create index if not exists envios_casos_tel on public.envios_casos ((datos->>'telKey'));
create index if not exists envios_casos_abierto on public.envios_casos ((datos->>'abierto'));
alter table public.envios_casos enable row level security;   -- sin políticas: solo la clave de servicio
revoke all on public.envios_casos from anon, authenticated;

-- 2. Correos recibidos ------------------------------------------------------------
create table if not exists public.envios_correos (
  id text primary key,                 -- id del mensaje de Gmail
  recibido timestamptz not null default now(),
  asunto text,
  de text,
  fecha_correo date,                   -- la fecha del título ("…entregados hoy, DD/MM/AAAA")
  html text,
  activo boolean not null default false,   -- el sistema estaba prendido cuando llegó (el primero activo es el "arranque")
  resultado jsonb,
  creado timestamptz not null default now()
);
alter table public.envios_correos enable row level security;
revoke all on public.envios_correos from anon, authenticated;

-- 3. Clave interna (aleatoria, generada en la base) -------------------------------
insert into public.mabel_ajustes (clave, valor)
values ('GRISAL_CORREO_CLAVE', encode(extensions.gen_random_bytes(24), 'hex'))
on conflict (clave) do nothing;

-- 4. pg_cron cada 5 minutos -------------------------------------------------------
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule('grisal-envios-tic') where exists (select 1 from cron.job where jobname = 'grisal-envios-tic');
select cron.schedule('grisal-envios-tic', '*/5 * * * *', $c$
  select net.http_post(
    url := (select valor from public.mabel_ajustes where clave = 'GRISAL_ENVIOS_URL'),
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-grisal-clave', (select valor from public.mabel_ajustes where clave = 'GRISAL_CORREO_CLAVE')),
    body := '{"accion":"tic"}'::jsonb,
    timeout_milliseconds := 120000)
  where exists (select 1 from public.mabel_ajustes where clave = 'GRISAL_ENVIOS_URL' and coalesce(valor, '') <> '');
$c$);
