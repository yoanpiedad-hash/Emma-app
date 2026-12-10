// Plantillas de WhatsApp de los envíos no entregados (09/12/2026). El texto tiene que ser IGUAL al que se manda a aprobar a Meta
// (categoría: utilidad, idioma: español "es"). Acá se usa para guardar en el historial lo que salió, y como texto libre cuando la
// clienta escribió en las últimas 24 h (ahí no hace falta plantilla).
// Reglas de Meta: una variable no puede tener saltos de línea ni ir vacía. Por eso:
//   · "sin razón" es otra plantilla (no se puede mandar el paréntesis vacío);
//   · en el aviso a Grisal el número de orden va dentro de la variable del teléfono ("099 123 456 – orden AB12CD34").
export type Plantilla = { nombre: string; n: number; texto: (v: string[]) => string };

export const PLANTILLAS_ENVIOS: Record<string, Plantilla> = {
  // {{1}} nombre · {{2}} día y fecha ("jueves 10/12") · {{3}} franja ("15 a 21 hs")
  envio_reprogramado: { nombre: 'envio_reprogramado', n: 3, texto: (v) => `Hola ${v[0]}! Te escribo de Emma 💕 La cadetería nos informó que tu entrega quedó reprogramada para el ${v[1]}, de ${v[2]}. Cualquier duda o si necesitás cambiar algo, escribinos por acá 🫶` },
  // {{1}} nombre · {{2}} "hoy" o "ayer" · {{3}} razón · {{4}} "hoy jueves 10/12" o "el jueves 10/12" · {{5}} dirección · {{6}} franja
  envio_no_entregado: { nombre: 'envio_no_entregado', n: 6, texto: (v) => `Hola ${v[0]}! Te escribo de Emma 💕 La cadetería nos avisó que ${v[1]} no pudo entregarte el paquete (${v[2]}). ¿Te lo llevan ${v[3]} a ${v[4]}, de ${v[5]}? Si preferís otro día u otra dirección, decime. No tiene costo extra 😊` },
  // Igual, sin la razón: {{1}} nombre · {{2}} hoy/ayer · {{3}} día · {{4}} dirección · {{5}} franja
  envio_no_entregado_sin_razon: { nombre: 'envio_no_entregado_sin_razon', n: 5, texto: (v) => `Hola ${v[0]}! Te escribo de Emma 💕 La cadetería nos avisó que ${v[1]} no pudo entregarte el paquete. ¿Te lo llevan ${v[2]} a ${v[3]}, de ${v[4]}? Si preferís otro día u otra dirección, decime. No tiene costo extra 😊` },
  // Recordatorio de las 10:30 si no contestó: {{1}} nombre · {{2}} "hoy jueves 10/12"
  envio_recordatorio: { nombre: 'envio_recordatorio', n: 2, texto: (v) => `Hola ${v[0]}! Te escribo de nuevo de Emma por tu paquete 😊 ¿Te lo llevan ${v[1]}? Contestame por acá así le aviso a la cadetería 🫶` },
  // Aviso a GrisalExpress: {{1}} nombre · {{2}} teléfono (con " – orden N" si se sabe) · {{3}} novedad
  emma_aviso_grisal: { nombre: 'emma_aviso_grisal', n: 3, texto: (v) => `Hola, les escribe Emma Indumentaria. Envío de ${v[0]}, tel ${v[1]}: ${v[2]}. Gracias!` },
  // Aviso al equipo (número de Yoan) cuando no hay ventana de 24 h: {{1}} el aviso
  emma_aviso_equipo: { nombre: 'emma_aviso_equipo', n: 1, texto: (v) => `Aviso de Emma Indumentaria para el equipo: ${v[0]}. Los detalles están en la pestaña Mabel de la app.` },
  // 10/12 (v137): aviso de servicio sobre un pedido concreto (Meta pasó emma_aviso_equipo a marketing). {{1}} número(s) de pedido ("51" o "51, #44") · {{2}} clienta · {{3}} el pendiente
  emma_aviso_pedido: { nombre: 'emma_aviso_pedido', n: 3, texto: (v) => `Aviso de pedidos Emma: el pedido #${v[0]} de ${v[1]} tiene un pendiente: ${v[2]}. Revisalo en la app.` },
  // 10/12 (v137): aviso de Mabel caída (reemplaza a emma_aviso_mabel, que Meta pasó a marketing). {{1}} qué pasa · {{2}} conversaciones en espera
  emma_aviso_sistema: { nombre: 'emma_aviso_sistema', n: 2, texto: (v) => `Aviso del sistema de pedidos Emma: ${v[0]}. Conversaciones esperando respuesta: ${v[1]}. Revisalo en la app, en Mabel > Ajustes.` },
  // 10/12 (v135) Liberaciones: {{1}} "el pedido #27" o "los pedidos #27 y #28". Las manda el repaso cuando el equipo libera un pedido sin pagar.
  emma_liberado_1: { nombre: 'emma_liberado_1', n: 1, texto: (v) => `Hola, te escribimos de Emma Indumentaria. Te liberamos ${v[0]} porque venció el plazo de pago. Te contamos, con cariño: cada prenda que se aparta en el vivo es una venta que otra clienta no pudo hacer, y para nosotras es trabajo. Para la próxima, te pedimos que pidas solo lo que vas a poder abonar 🙏` },
  emma_liberado_2: { nombre: 'emma_liberado_2', n: 1, texto: (v) => `Hola, te escribimos de Emma Indumentaria. Te liberamos ${v[0]}. Como no es la primera vez, a partir de ahora, para apartarte prendas en el vivo vamos a necesitar que las abones en el momento.` },
  emma_liberado_sin_respuesta: { nombre: 'emma_liberado_sin_respuesta', n: 1, texto: (v) => `Hola, te escribimos de Emma Indumentaria. Te liberamos ${v[0]} porque no recibimos respuesta ni pago. A partir de ahora, para apartarte prendas en el vivo vamos a necesitar que las abones en el momento.` },
};
/** Variable apta para Meta: sin saltos de línea, sin tabulaciones ni 4 espacios seguidos, y no vacía. */
export const varOk = (s: unknown) => String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
