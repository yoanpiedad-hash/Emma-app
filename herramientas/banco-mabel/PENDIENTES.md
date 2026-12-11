# Pendientes del banco de Mabel

## Tanda del 11/12 · texto de cadetería (va junto con "vincular"; plan → ok de Yoan → mabel-prueba → publicar sin vivo)
- Sacar en todos lados "puede ser ese día o el siguiente" (grisal.ts, app.ts `cadeteriaDicTexto`, tools.ts: cierre de `guardarEntrega` y "no me llegó"). La entrega es para el día de salida.
- Cierre: "Listo bella, ya lo tenemos anotado. Sale mañana [día dd/mm] y la cadetería entrega de 17 a 22 hs, sin horario puntual: fijate que haya alguien para recibir 🚚" (franja según la zona: céntrica 15 a 21).
- Decirlo una sola vez. Caso del 10/12: se lo dijo en el cierre y lo repitió cuando preguntó "para mañana". Si ya se lo dijo: "Sí bella, sale mañana 🫶".
- Revisar que la frase no quede en las plantillas (whatsapp-plantillas.ts, envíos no entregados) ni en los avisos a Grisal.

## Cola de tandas (orden de Yoan, 9/12, de a una). Cada una: plan y archivos primero → ok de Yoan → mabel-prueba (0990000xx, base real) → publicar sin vivo con pin anterior → la siguiente
(Los teléfonos de las clientas no van acá: el repo es público. Están en el chat con Yoan.)
1. Publicación v128 (Grisal Parte 1 + envíos no entregados apagados), esta noche 23:15.
2. Comprobantes (caso #15, ver abajo).
3. Agencia: departamento deducido + ¿cadete o agencia? + DAC a domicilio (Mabel, ficha y etiqueta). Juntas porque tocan guardar_entrega tipo agencia.
   Yoan pasó todo en el chat (no hacen falta los docs del Project). Diseño de la etiqueta: leerlo de despacho.js (etqAgenciaHTML).
   - DEPARTAMENTO: 8 casos del 7 al 9/12 (teléfonos en el chat; mirar mabel_registro de esos números): "AGENCIA DAC PORTONES AV ITALIA" (preguntó
     departamento y después "¿cadete o agencia?"), Piriápolis, Colón, Pan de Azúcar, Progreso, Parque del Plata, uno sin texto, "DAC Las Piedras".
     Bien: "Libertad San José". Localidad en la lista y única → sola. Duda chica → confirmar ("¿Las Piedras, Canelones?"). Abierto solo si no aparece.
   - DAC A DOMICILIO (caso #19, 9/12): pidió DAC a su casa en Colonia Nicolich y Mabel dijo, falso, "la cadetería a domicilio es solo en Montevideo".
     Regla: DAC llega a domicilio en todo el país. En Montevideo, domicilio = cadetería (si pide DAC a domicilio en Montevideo, ofrecer cadetería).
     Interior: DAC agencia o domicilio.
     · Mabel: sacar toda frase "la cadetería a domicilio es solo en Montevideo". guardar_entrega tipo agencia + modo 'agencia'|'domicilio'. Domicilio
       exige ciudad, departamento, dirección (calle y número, esquina o manzana y solar) y nombre de quien recibe; referencia opcional. Es domicilio si
       dice "a mi casa / domicilio / mi dirección" o da una dirección sin nombrar agencia. Dirección + solo "por DAC" → preguntar una vez "¿Te lo
       mandamos a tu casa o lo retirás en la agencia DAC?". Cierre: "Listo bella, queda por DAC a tu casa en <ciudad>, <depto>, a nombre de <nombre>.
       Cuando salga te mandamos la foto del comprobante de envío." "¿Cadete o agencia?" solo para Montevideo (con el ajuste de sucursales).
     · Ficha y pedido: agenciaModo junto a agencia, ciudad, depto, direccion, ref, nombreEnvio, ci. App: selector Agencia / A domicilio + campo
       Referencia. "Como la otra vez" respeta el modo.
     · Etiqueta (foto del caso real en el chat: hoy la dirección sale angosta, centrada, cortada con "…" a las 2 líneas):
       1) dirección y referencia a la izquierda, desde donde arranca el texto del pin hasta el borde derecho, todo el ancho; 2) dirección hasta 3
       líneas, referencia debajo más chica hasta 2; 3) letra que se ajusta al largo, "…" solo como último recurso; se puede achicar un poco el logo o
       los espacios, siempre 10×15; 4) caja de abajo "DAC · A DOMICILIO" o "DAC"; 5) domicilio sin dirección → "________" para completar a mano.
       Probar con "Los Aromos esq. Las Acacias y Los Ceibos, manzana 15 solar 3 (Ruta 101)", ref "Atrás de la escuela, a 2 cuadras de la plaza principal", en A4 y térmica 10×15, y con un nombre de 2 líneas.
   - PRUEBAS: DAC a mi casa en el interior (domicilio); solo "por DAC" + dirección del interior (pregunta casa o agencia); "DAC agencia de Sauce"
     (agencia); Montevideo "DAC a mi casa" (ofrece cadetería); agencia + calle y número de Montevideo (pregunta cadete o agencia); "DAC Portones Av
     Italia" (agencia sin preguntar); Piriápolis y Las Piedras (departamento solo).
   - Segunda mirada con Opus antes de publicar (toca la etiqueta).
4. Pedidos del vivo que no reconoce + varios números por clienta (casos #46, #28, #47 del 9/12):
   a. Pedido del vivo en curso o del último vivo con su teléfono, sin confirmar: cualquier mensaje de identificación ("soy X", "sí", "confirmo", una
      prenda, "te hablo por el pedido") → confirmar y "¡Gracias por confirmar tu pedido bella! 🫶". Un "sí"/"si"/"dale"/👍 después de la plantilla
      de confirmación es SIEMPRE confirmación. (Hoy contestó "Contame 🫶" sin confirmar.)
   b. Pedido que no aparece: a los 2 min sin aparecer, preguntar UNA vez "¿Cómo figurás en el vivo, bella? Pasame tu usuario de TikTok o el nombre
      que pusiste". Búsqueda flexible (parcial, sin tildes/mayúsculas, errores de tipeo: caso #47 "Natalia González" vs ficha "NATALIA GONALEZ SIL") y
      por prenda y precio del vivo. Más de una candidata → no adivinar: a Yanaina con las opciones.
   c. Retiro para mañana sin horario cargado ("mañana a la tarde paso" → contestó "para el jueves 10/12 escribinos un día antes", y mañana ERA el
      jueves): "Dale bella, mañana a la mañana te confirmamos el horario 🫶" + Derivados. "Escribinos un día antes" solo para 2 o más días adelante.
   d. Varios números por clienta (idea preventiva, sin caso concreto). En la app: al cargar a alguien con otro número u otro nombre no avisa que ya
      existía y queda ficha repetida. Para el plan: buscar en la base fichas que parezcan la misma persona (nombre igual o muy parecido con distinto
      teléfono, mismo usuario de TikTok en dos fichas) y mostrar ejemplos (sin datos en el repo). Con eso Yoan decide si el teléfono pasa a lista.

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
