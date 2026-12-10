// grisal-envios: cargador. Toda la lógica está en servidor.ts del repo (con envios.ts, grisal.ts y tools.ts de Mabel), fijada a un
// commit, igual que Mabel. Para cambiarla: editar, commitear y volver a publicar este archivo con el hash nuevo.
// Publicar con verify_jwt apagado (la función revisa ella misma la sesión de la app o la clave del Apps Script / pg_cron).
// Pines anteriores: (ninguno, primera versión) · 09/12 v1: b4a0fae · v2: b03fcca (plantillas de a una) · v3 (10/12): clave en Vault ('grisal_clave'). · v4 (10/12): + plantillas de liberación. Volver atrás: fijar en d3b4b4c6714f58c91ab61d6be9abb26fc58a850d (v3)
import 'https://raw.githubusercontent.com/yoanpiedad-hash/Emma-app/7b8a7a4f833c4d32872af01f6586412bd3f83c4b/supabase/functions/grisal-envios/servidor.ts';
