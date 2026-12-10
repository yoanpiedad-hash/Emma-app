// whatsapp-recordatorios: cargador. Toda la lógica está en recordatorios.ts del repo (con tools.ts de Mabel y filtro.ts de whatsapp-enviar),
// fijada a un commit, igual que Mabel. Para cambiarla: editar recordatorios.ts, commitear y volver a publicar este archivo con el hash nuevo.
// Publicar con verify_jwt apagado (la función revisa ella misma la sesión de la app o la clave de pg_cron).
// Pines anteriores: v1 (08/12) 06b91b961e4f9d6da6624e21ef1391e69486593f
// v2 (10/12): clave de pg_cron en Vault ('recordatorios_clave'). Volver atrás: fijar en 06b91b961e4f9d6da6624e21ef1391e69486593f.
import 'https://raw.githubusercontent.com/yoanpiedad-hash/Emma-app/0df29dc9e7ccbc2cc7ac455a364bb8d9e1de3de8/supabase/functions/whatsapp-recordatorios/recordatorios.ts';
