// grisal-envios: cargador. Toda la lógica está en servidor.ts del repo (con envios.ts, grisal.ts y tools.ts de Mabel), fijada a un
// commit, igual que Mabel. Para cambiarla: editar, commitear y volver a publicar este archivo con el hash nuevo.
// Publicar con verify_jwt apagado (la función revisa ella misma la sesión de la app o la clave del Apps Script / pg_cron).
// Pines anteriores: (ninguno, primera versión) · 09/12 v1: b4a0fae · v2: b03fcca (plantillas de a una) · v3 (10/12): clave en Vault ('grisal_clave'). Volver atrás: fijar en b03fcca73d2cd70540b758533512a56e3d782f9f
import 'https://raw.githubusercontent.com/yoanpiedad-hash/Emma-app/d3b4b4c6714f58c91ab61d6be9abb26fc58a850d/supabase/functions/grisal-envios/servidor.ts';
