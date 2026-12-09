# Pendientes del banco de Mabel

## Cola de tandas (orden de Yoan, 9/12). Cada una: plan y archivos primero → ok de Yoan → mabel-prueba (0990000xx) → publicar sin vivo con pin anterior
(Los teléfonos de las clientas no van acá: el repo es público. Están en el chat con Yoan.)
1. Publicación v128 (esta noche).
2. Comprobantes (caso #15, ver abajo).
3. Departamento. Casos que ya pasó Yoan (FALTAN en este chat: pedírselos) + "DAC Las Piedras" (7/12) y "Libertad San José" (bien).
   Localidad en la lista y única → se completa sola. Duda chica → confirmar ("¿Las Piedras, Canelones?"), no preguntar abierto. Abierto solo si no aparece.
4. Pedidos del vivo que no reconoce (casos #46, #28, #47 del 9/12):
   a. Pedido del vivo en curso o del último vivo con su teléfono, sin confirmar: cualquier mensaje de identificación ("soy X", "sí", "confirmo", una
      prenda, "te hablo por el pedido") → confirmar y "¡Gracias por confirmar tu pedido bella! 🫶". Un "sí"/"si"/"dale"/👍 después de la plantilla
      de confirmación es SIEMPRE confirmación. (Hoy contestó "Contame 🫶" sin confirmar.)
   b. Pedido que no aparece: a los 2 min sin aparecer, preguntar UNA vez "¿Cómo figurás en el vivo, bella? Pasame tu usuario de TikTok o el nombre
      que pusiste". Búsqueda flexible (parcial, sin tildes/mayúsculas, errores de tipeo: "Natalia González" vs "NATALIA GONALEZ SIL") y por prenda y
      precio del vivo. Más de una candidata → no adivinar: a Yanaina con las opciones.
   c. Retiro para mañana sin horario cargado ("mañana a la tarde paso" → contestó "para el jueves 10/12 escribinos un día antes", y mañana ERA el
      jueves): "Dale bella, mañana a la mañana te confirmamos el horario 🫶" + Derivados. "Escribinos un día antes" solo para 2 o más días adelante.
   d. Una clienta, varios números (punto 5 de esta tanda; FALTA el detalle del caso: pedírselo a Yoan). Puede cambiar el teléfono de la ficha de un
      campo a una lista: plantearlo en el plan ANTES de tocar la base.

## Tanda "comprobantes" (caso #15, 9/12) · ESPERA: arrancar recién después de publicar v128 y ver que Mabel contesta bien
(El teléfono de la clienta no va acá: el repo es público. Está en el chat con Yoan.)
- Qué pasó: 13:58, durante el vivo, mandó el comprobante del vestido ($1.190) y los datos de DAC Toledo; Mabel dijo "quedó por acá" sin leer la
  imagen ni guardar nada (el pedido se creó a las 16:55). 17:02 le pidió el comprobante de nuevo. 17:07 mandó dos seguidos ("eso la blusa" $690 /
  "eso el vestido"): marcar_pagado leyó solo el de $690, dijo "faltan $1.190" y derivó; el segundo quedó filtrado sin leer.
- Arreglos:
  1. Toda imagen o PDF que sea comprobante se lee apenas llega (también en el vivo) y la lectura queda como texto en mabel_mensajes
     ("[comprobante: $1.190, Mi Dinero, 09/12 13:57, op. X]") para que Mabel la vea en los mensajes siguientes.
  2. Comprobante sin pedido: pago en espera en la ficha de la clienta. Al crearse el pedido (totales del vivo) se aplica solo y se le avisa con el
     saldo. Los datos de envío (agencia, ciudad, nombre, CI) se guardan en la ficha en el momento.
  3. Pagos parciales: registrar como parcial y sumar los siguientes. "Recibido $X, faltan $Y" y esperar. Derivar solo si pasan 2 h sin completar
     o si dice que pagó todo y la suma no da.
  4. Varias imágenes seguidas: esperar unos segundos y procesarlas todas juntas antes de responder o derivar.
- Forma: primero el plan y los archivos a Yoan (sin tocar código), probar con mabel-prueba (0990000xx) repitiendo el caso, NO publicar sin su ok,
  publicar sin vivo y con el pin anterior anotado.

## R05 · pendiente abierto sin motivo claro (26/11, a investigar, no frena publicaciones)
- Banco completo, vuelta 1 de 3 (Mabel v119, commit ef3db4b): R05 dio "dejó pendiente para Yanaina y no tenía".
- Mabel contestó bien ("La cadetería a domicilio en Montevideo sale $250") y el registro del turno dice herramientas = [] (no llamó pasar_a_yanaina).
- El pendiente abierto tenía `ultimo` = 03:19:00Z, un segundo antes de que se guardara el turno: alguien lo escribió durante el repaso, no fue el modelo.
- Vueltas 2 y 3 y tres corridas sueltas de R01-R05: todo bien. No se pudo reproducir.
- Sospechas a mirar: registrarDerivado reabriendo la fila "equipo respondió" (cambia `ultimo` y borra `resuelto`) desde algún camino del repaso
  (sinResp con pendiente abierto, "Escribió después del pase"); o una carrera con el arreglo del banco (upsert del derivado de prueba).
- Para la próxima: que el banco guarde `motivos` del pendiente (no solo `ultimo`) para ver qué texto lo reabrió.
