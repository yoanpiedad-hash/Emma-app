/**
 * Apps Script del Gmail de Emma: pasa el correo diario de GrisalExpress ("Resumen de envíos que no fueron entregados hoy")
 * a la función grisal-envios de Supabase. (09/12/2026)
 *
 * Cómo se instala (una sola vez, en la cuenta de Gmail de Emma):
 *  1. script.google.com → Nuevo proyecto → pegar este archivo entero.
 *  2. Configuración del proyecto (⚙️) → Propiedades del script → agregar:
 *       GRISAL_URL    = https://<proyecto>.supabase.co/functions/v1/grisal-envios
 *       GRISAL_CLAVE  = el valor de la clave 'grisal_clave' (Vault de Supabase; antes mabel_ajustes.GRISAL_CORREO_CLAVE; no se pega en ningún otro lado)
 *       GRISAL_DE     = el remitente exacto de los correos de Grisal (ej. avisos@grisal…). Mirarlo en un correo de Grisal.
 *  3. Elegir la función "instalar" y tocar ▶ Ejecutar (pide permisos de Gmail: aceptar). Queda corriendo cada 10 minutos.
 *  4. Para probar sin esperar: ejecutar "revisar".
 * Lo procesado queda con la etiqueta emma/procesado (si la función contesta bien). Si falla, se reintenta en 10 minutos.
 */
const ETIQUETA = 'emma/procesado';

function instalar() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'revisar').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('revisar').timeBased().everyMinutes(10).create();
  GmailApp.getUserLabelByName(ETIQUETA) || GmailApp.createLabel(ETIQUETA);
  revisar();
}

function revisar() {
  const P = PropertiesService.getScriptProperties();
  const url = P.getProperty('GRISAL_URL'), clave = P.getProperty('GRISAL_CLAVE'), de = P.getProperty('GRISAL_DE');
  if (!url || !clave) throw new Error('Faltan GRISAL_URL o GRISAL_CLAVE en las propiedades del script');
  const etq = GmailApp.getUserLabelByName(ETIQUETA) || GmailApp.createLabel(ETIQUETA);
  const q = (de ? 'from:' + de + ' ' : '') + '"no fueron entregados" -label:' + ETIQUETA.replace('/', '-') + ' newer_than:7d';
  const hilos = GmailApp.search(q, 0, 20);
  hilos.forEach(h => {
    let todoOk = true;
    h.getMessages().forEach(m => {
      if (!/no fueron entregados/i.test(m.getSubject() + ' ' + m.getPlainBody().slice(0, 500))) return;
      const r = UrlFetchApp.fetch(url, {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        headers: { 'x-grisal-clave': clave },
        payload: JSON.stringify({ accion: 'correo', id: m.getId(), asunto: m.getSubject(), de: m.getFrom(), recibido: m.getDate().toISOString(), html: m.getBody() })
      });
      let ok = false; try { ok = r.getResponseCode() === 200 && JSON.parse(r.getContentText()).ok === true; } catch (e) { ok = false; }
      if (!ok) { todoOk = false; console.warn('grisal-envios: ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 300)); }
    });
    if (todoOk) h.addLabel(etq);
  });
}
