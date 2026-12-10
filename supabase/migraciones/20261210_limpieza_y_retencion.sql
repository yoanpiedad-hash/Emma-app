-- 10/12/2026 · DAT-07 (parte 6): limpieza diaria. Aplicada en la base real con el ok de Yoan.
-- 1. Registro de corridas de pg_cron: se guardan 7 días (antes crecía sin tope: 51.000 filas, 24 MB).
select cron.unschedule('limpieza-cron-historial') where exists (select 1 from cron.job where jobname = 'limpieza-cron-historial');
select cron.schedule('limpieza-cron-historial', '45 7 * * *',
  $c$delete from cron.job_run_details where start_time < now() - interval '7 days'$c$);
-- 2. Mensajes de Mabel: se guardan 6 meses. Mabel, los recordatorios y el envío desde la app miran como mucho los últimos 10 días;
--    el chat de la pestaña Mabel deja de mostrar lo de más de 6 meses. Los comprobantes (fotos) no se borran.
select cron.unschedule('mabel-mensajes-retencion') where exists (select 1 from cron.job where jobname = 'mabel-mensajes-retencion');
select cron.schedule('mabel-mensajes-retencion', '50 7 * * *',
  $c$delete from public.mabel_mensajes where creado < now() - interval '6 months'$c$);
