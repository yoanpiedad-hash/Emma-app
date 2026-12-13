-- ============================================================================
-- Deshacer el PASO 1 del saldo a favor (20261211_saldo_a_favor_paso1.sql)
-- El paso 1 no tocó ninguna tabla existente: deshacerlo no cambia fichas, pedidos ni pagos.
-- Ojo: borra el historial de movimientos de saldo. Si ya se publicó el paso 2, NO usar este
-- script (primero deshacer el paso 2).
-- ============================================================================

select cron.unschedule('saldo-vencer') where exists (select 1 from cron.job where jobname = 'saldo-vencer');

drop function if exists privado.saldo_vencer();
drop function if exists privado.saldo_calcular(text);
drop table if exists public.saldo_movimientos;          -- se lleva su trigger y sus políticas
drop function if exists privado.saldo_por();
