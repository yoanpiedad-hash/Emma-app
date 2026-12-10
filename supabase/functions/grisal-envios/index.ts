// grisal-envios: cargador. Toda la lógica está en servidor.ts del repo (con envios.ts, grisal.ts y tools.ts de Mabel), fijada a un
// commit, igual que Mabel. Para cambiarla: editar, commitear y volver a publicar este archivo con el hash nuevo.
// Publicar con verify_jwt apagado (la función revisa ella misma la sesión de la app o la clave del Apps Script / pg_cron).
// Pines anteriores: (ninguno, primera versión) · 09/12 v1: b4a0fae · v2: b03fcca (plantillas de a una) · v3 (10/12): clave en Vault ('grisal_clave'). · v4 (10/12): + plantillas de liberación (7b8a7a4) · v5 (10/12): + emma_aviso_pedido y emma_aviso_sistema. Volver atrás: fijar en 7b8a7a4f833c4d32872af01f6586412bd3f83c4b (v4)
import 'https://raw.githubusercontent.com/yoanpiedad-hash/Emma-app/83ddf571cbe2950d2d3aa7da0438a21002ef1bc8/supabase/functions/grisal-envios/servidor.ts';
