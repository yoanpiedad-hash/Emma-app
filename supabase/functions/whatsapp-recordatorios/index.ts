// whatsapp-recordatorios: cargador. Toda la lógica está en recordatorios.ts del repo (con tools.ts de Mabel y filtro.ts de whatsapp-enviar),
// fijada a un commit, igual que Mabel. Para cambiarla: editar recordatorios.ts, commitear y volver a publicar este archivo con el hash nuevo.
// Publicar con verify_jwt apagado (la función revisa ella misma la sesión de la app o la clave de pg_cron).
// Pines anteriores: v1 (08/12) 06b91b961e4f9d6da6624e21ef1391e69486593f
// v2 (10/12): clave de pg_cron en Vault ('recordatorios_clave'). Volver atrás: fijar en 06b91b961e4f9d6da6624e21ef1391e69486593f.
// v3 (10/12): con pago parcial, R1 y R2 dicen lo que falta y la foto del comprobante no los deja afuera. Volver atrás: fijar en 0df29dc9e7ccbc2cc7ac455a364bb8d9e1de3de8 (v2).
// v4 (10/12): los números del chat madre (config.equipoNumeros) no reciben R1/R2. Volver atrás: fijar en 470e07f61516cc3deeb763df1291fd67b6216da1 (v3).
// v5 (10/12): modo limpieza (solo vivos desde el 10/12). Volver atrás: fijar en b3834ef59a2e1d073918e20a9604ca658b87fcaa (v4).
// v6 (10/12): modo limpieza con el vivo del 09/12 + R1 automático no sale desde las 21:00. Volver atrás: fijar en 0fd7ff163d119bb3082d41cfa4be54126333c503 (v5).
import 'https://raw.githubusercontent.com/yoanpiedad-hash/Emma-app/c2795a5817a4134756bd30f559fd4f7c5f7ae923/supabase/functions/whatsapp-recordatorios/recordatorios.ts';
