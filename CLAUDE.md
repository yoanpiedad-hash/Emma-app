# CLAUDE.md · Emma App

App de Emma Indumentaria (ropa femenina, Uruguay, vende por TikTok Live): **Emma Pedidos** (`index.html`), **Emma Gestión** (`gestion.html`) y **Mabel**, el agente de WhatsApp (`supabase/functions/whatsapp-webhook/`).

## Con quién trabajás
- Yoan maneja todo y **no es técnico**. Respuestas cortas, en español rioplatense, sin explicaciones técnicas: qué hiciste y qué tiene que hacer él. Términos en inglés, con su explicación en español entre paréntesis.
- El plan vigente está en el Project de claude.ai: `claude/auditoria/10-plan-ajustado.md` (orden de trabajo) y `claude/auditoria/09-plan.md` (detalle de cada hallazgo, con IDs como COD-10, REV-02). Pendientes del día: `claude/emma-pendientes-*.md`. **Una parte por vez.**
- Antes de borrar algo que no está en el plan, o de cualquier cambio que toque plata, preguntale a Yoan.

## Reglas que no se rompen
1. **El repo es público.** Nunca claves, cuentas bancarias, números de cuenta, datos de clientas ni contraseñas. Las claves viven en Supabase (secretos y tabla `mabel_ajustes`).
   - **Nunca copiar al repo datos reales de clientas** (nombres, teléfonos, direcciones, cédulas), tampoco en pruebas, pendientes, comentarios ni commits. En pruebas y pendientes, siempre datos inventados. Los casos reales se nombran por número de pedido y fecha.
2. **No tocar la base de producción** (Supabase `ssipaovluukkypsbzboe`) sin un ok explícito de Yoan para ese cambio: ni SQL, ni migraciones, ni publicar funciones. Primero se prueba en la **base de prueba** `emma-prueba` (`ctrjlovufdssqgolwnjc`, tiene datos reales: no compartir). Las migraciones quedan en `supabase/migraciones/`.
3. **No publicar con un vivo corriendo.** Los vivos duran 3-4 h y terminan cerca de las 22 (alguno a las 23). Si no sabés si hay vivo, preguntá antes de publicar.
4. Los scripts `herramientas/prueba-*.py` y `ensayo-completo.py` corren **contra la base real**: no correrlos sin ok de Yoan (y algunos quedaron desactualizados).

## Cómo se publica la app
La app es estática y la sirve **GitHub Pages desde `main`**: publicar = merge a `main` + push.
En cada publicación:
1. Cambiar el texto de `version.js` (`EMMA_VERSION`: fecha y qué cambió). Se ve en Config de Pedidos y Gestión.
2. Subir el número de `CACHE` en `sw.js` (`emma-app-vNN`). Si se agrega un archivo, sumarlo a `ARCHIVOS` en `sw.js` y a los `<script>` de la página.
3. Probar antes (ver "Cómo probar").
4. Volver atrás: `git revert` del commit, subir `CACHE` y push.

## Cómo está armado el código
- `index.html` y `gestion.html` se editan **directo** (los parches viejos `herramientas/agregar-*.py` ya no existen).
- Orden de carga en Pedidos: `vendor/supabase` → `version.js` → `negocio.js` → `impresora.js` → `nube.js` → script de `index.html` → `despacho.js` → `pagos.js` → `vendor/qrcode` → `escaner.js` → `etiquetas.js` → `live.js` → `promos.js` → `pedidos4.js` → `mabel.js` → `mabeltab.js` → `stock.js` → `ventas.js` → `cierre.js`. Gestión: `vendor/supabase` → `qrcode` → `version.js` → `negocio.js` → `impresora.js` → `promos.js` → `nube.js` → script de `gestion.html`.
- Los `.js` **extienden** lo anterior: `const _x = f; f = function () { _x(); … }` y `Object.assign(ACT, {…})`. Una función de `index.html` puede estar reemplazada por un archivo de más abajo (ej. `etqHTML` en `despacho.js`, `etqPedido` y `cambiarLive` en `live.js`, `bbScan` en `escaner.js`). Antes de arreglar algo, buscá la última definición.
- Botones: `data-act` → `ACT`, `data-chg` → `CHG`, `data-inp` → `INP`.
- Datos: todo vive en Supabase. `nube.js` carga las tablas al entrar, detecta qué filas cambiaron cuando la app llama a `put('emma_…')` y las sube; si no hay internet, encola. Una fila que falta en memoria se sube como `borrado: true`: **nunca reemplazar `DB.lives`, `DB.clientes`, etc. por una copia vieja** (por eso se sacaron "Recuperar", "Importar backup" y "Empezar de cero").
- localStorage solo guarda preferencias de cada equipo (pestaña activa, impresora `emma_impresora`, WhatsApp Web o app, conteo a medio hacer).
- Si la base rechaza una fila, `nube.js` la aparta (`NUBE.apartadas`, se ve "⚠️ N cambios sin guardar · tocá") y sigue con el resto (COD-03).

## Stock (Parte 3, migración `20261121_stock_en_la_base.sql`)
- **El número de stock lo maneja la base.** Cada fila de `movimientos` suma o resta en su fila de `stock` (trigger `aplicar_movimiento`). La app no puede escribir `datos.stock`: la base se queda con el suyo, y una fila nueva arranca en 0. Todo cambio de stock va con su movimiento (`mov()` en Gestión, `moverStock()` en Pedidos); nunca tocar `s.stock` a mano.
- Nunca menos de 0 (CHECK `stock_no_negativo`). Si se vende algo sin stock, la venta queda y la base agrega un movimiento `sin_stock` que la deja en 0.
- Restaurar una copia (clave de servicio o SQL Editor) carga los números tal cual: los triggers solo actúan con el rol `authenticated`.
- **Código de prenda:** 4 cifras, uno por talle (fila de stock), sube solo (0001, 0002…). El código de barras de la etiqueta es Code 128 con "P" adelante (`P0001`): así el escáner distingue prenda de pedido (5 cifras). Si dos equipos usan el mismo, la base le da el siguiente a la nueva y marca `codigoReasignado`. El número de modelo (`m.num`) sigue existiendo para buscar.
- Ajuste: cantidad real + motivo (`abrirAjuste`). Reinicio: 📋 Conteo físico en Stock (motivo `conteo`).
- **Importación pedida → Recibir:** cada línea puede llevar `precioVenta` (parte pública; el PDF del importador no lo muestra) y `mid` si es reposición; los colores arrancan con eso.
- **Costo de importación (30/11):** costo por unidad = precio real ÷ blue × dólar × (1 + % de gastos), con % = gasto de importación ÷ valor de todo lo pedido. Lo que no llegó NO se le carga a lo que sí (antes se repartía y los costos salían inflados). El costo no se guarda por fila: `mapaCostos()` lo calcula de las compras (sirve para lo cargado a mano en la base). Precio sugerido: costo ÷ 0,6 hacia arriba terminado en 90 (`precioSugerido`).
- **Recibir en tandas:** `mo.talles` = lo que ya llegó; `mo.tanda` = la tanda que se está cargando. Lo que entró al stock se cuenta de los movimientos `compra` con `ref` = id de la compra (`entradasCompra`); confirmar una tanda (`confirmarTanda`) entra la diferencia. "Recibida en parte" (`compraAbierta`): recibida desde el 30/11 (o con `abierta`/`tandas`), sin `cerrada`, con faltantes o cargado sin entrar. "No llega más" guarda `cerrada` = { fecha, faltantes }. Mientras está abierta, Ganancia del live avisa "Costos provisorios".
- **Etiquetas de una compra:** antes de confirmar se reserva el código (modelo inactivo `mo.res`, talles con stock 0, no se ven en Pedidos). Se marcan impresas (`mo.impreso`, y `mo.tImp` en la tanda) **recién cuando se responde "¿Salieron bien?"** (todas / algunas / nada). "Volver a pendiente" por artículo o compra.
- **Lives:** Pedidos pregunta antes de crear un segundo live el mismo día (live.js).
- **Ganancia real del live (1/12):** se calcula sobre lo VENDIDO (todo pedido que no esté liberado: pendiente, pagado, guardado, enviado): venta y costo de esas prendas, packaging = pedidos vendidos × $30, menos los gastos extra. Debajo, "Cobrado hasta ahora". En el balance mensual el packaging también va sobre los vendidos.
- **Variante** (`m.variante`, ej. NEGRO): texto corto en mayúsculas, opcional, en la ficha (Stock), Agregar artículo, Compra local, la línea de la importación pedida y cada color en Recibir. Cada modelo + variante tiene sus talles y códigos. La descripción de cada talle queda "Nombre · NEGRO T.40" (es lo que ve Pedidos). `buscarModelo(txt, variante)`: con nombre repetido elige esa variante; si la variante no existe, es un modelo nuevo.
- **Etiqueta de prenda:** nombre en mayúsculas arriba (más de 16 letras → 2 primeras palabras) y variante pegada al talle ("NEGRO 40"). Rollo: igual que antes con código de barras. **Hoja A4:** `etqPrendaA4HTML` + `imprimirHojaA4` (impresora.js): 4 × 9 = 36 por hoja, 50 × 30 mm, `@page{size:A4;margin:0}`, QR "P0001" de 19 mm (lee la cámara; el escáner lo toma igual que el código de barras).
- Una sola configuración de impresora por equipo: `impresora.js` (envíos térmica 10×15 o A4; rollo chico ancho × alto).

## Catálogo web (Paso 3, migración `20261124_catalogo_publico.sql`)
- `catalogo/index.html` (página para clientas). Lee **solo** `catalogo_publico()` (rol anon): modelos con `web.pub`, código, fotos, precio y stock; más `vivo`, `linkVivo` y `whatsapp`. Nada más es legible sin sesión.
- Nombre y precio: los de `m.web` (Gestión → 📷 Fotos) o, vacíos, los del modelo. Fotos: rutas del bucket `prendas`.
- **Código del modelo** = el que se ve en Stock (`numTxt` de Gestión): el número si tiene (`142`), si no el primer alias (`RP39`). Solo letras y números. Es el MISMO en el catálogo, en el mensaje y en Mabel.
- **Formato del mensaje (catálogo → Mabel `crear_pedido_web`, igual en los dos lados):**
  ```
  Hola Emma! Quiero pedir:
  • RP39 Remera promo · talle Único · $390
  • 142 Vestido lino · talle M · $1.290
  Total: $1.680
  ```
  Una línea por prenda (repetida si son 2 iguales): `• <código tal cual> <nombre> · talle <T | Único> · $<precio>`. Sin "E" adelante.
  Mabel busca el modelo por ese código: solo cifras → `num` del modelo; con letras → alias (sin distinguir mayúsculas). Nunca se toma como código de prenda de 4 cifras.
- Pausa: durante un vivo (live de hoy, o de ayer antes de las 6, que no sea tipo `ventas`: la misma regla que Mabel) muestra "Estamos en vivo" con `config.linkVivo`.
- WhatsApp: `config.negocio.whatsapp` → `config.negocio.tel` → `NEGOCIO_DEF.tel`. Se editan en ⚙️ Config de Pedidos (también `linkVivo`).
- Pedidos web: Mabel los crea en el registro "Ventas · mes" (live con `tipo: 'ventas'`, id `lventas-AAAA-MM`), cada uno con `p.web.pagarHasta`. `ventas.js` (Pedidos, al final) lo reconoce; "Para liberar" (`mabel.js`) usa `p.web.pagarHasta` mientras el pedido está pendiente.

## Recordatorios R1/R2 automáticos (08/12, migración `20261208_recordatorios_automaticos.sql`)
- La lista de a quién le llega la arma **una sola función**: `colaRecordatorio()` en `supabase/functions/whatsapp-recordatorios/recordatorios.ts`. La usan la vista previa del botón (`accion: 'cola'`), el envío del botón (`accion: 'enviar'`) y el automático (pg_cron cada 5 min, cabecera `x-recordatorios-clave` = Vault `recordatorios_clave`, URL en `mabel_ajustes.RECORDATORIOS_URL`).
- Reciben: sin pago, aunque la tenga Yanaina, y los que pagan al retirar. No: pagados, guardados sin pagar con plazo vigente, plazo libre (`p.plazoLibre` o clienta `plazoLibre`), equipo, comprobante sin marcar / derivado de pago (`filtro.ts`), los que ya tienen `recR1`/`recR2`, sin teléfono. Un mensaje por teléfono.
- Horarios en `config.recordatorios` (Mabel → Ajustes). Sin la clave o con `activo: false`: solo el cartel. El R2 nunca sale desde las 16:00. Tope 100 por corrida (frena y avisa en rojo). Candado `tomar_candado('recordatorios')` para el botón y el automático.
- Marca en el pedido: `recR1 = { ts, auto, por }` (la pone el servidor con `marcar_recordatorio`; las marcas viejas son texto). Registro en `config.recordatoriosLog` (cartel "enviado automáticamente"). Si un teléfono falla en el automático no se reintenta solo.
- `whatsapp-recordatorios` se publica como Mabel: `index.ts` importa `recordatorios.ts` fijado a un commit (verify_jwt apagado). Base de prueba: `mabel_ajustes.RECORDATORIOS_SIMULAR = 1` marca sin mandar por WhatsApp.
- `whatsapp-enviar` ya no lo usa la app para los recordatorios (sigue para totales, confirmación y chat). `filtro.ts` ya no saca a las que tiene Yanaina.

## Cierre del vivo (08/12, `cierre.js`)
- Subpestaña "🔍 Cierre" de Despacho; reemplaza a "Para liberar" (`liberarHTML` de mabel.js ya no se muestra). Cartel arriba desde las 16:00 del día del R2 (`cierreLive()`: el último live con la fecha de pago vencida).
- Lista (`cierreCat`): sin pagar vencidos (incluye guardados sin pagar vencidos y web vencidos), con pago sin salida (pendiente con pago o listo) de vivos vencidos, y "paga al retirar" vencidos. Nunca: plazo libre, guardados pagos, cambios.
- Estado por pedido, para dos celulares a la vez: `p.cierreEsc = {id, ts, por}` (escaneado) y `p.cierreRes = {id, accion, ts, por}` (destino). `id` = id del live que se cierra. En ese live: `l.cierre = {abierto, cerrado, resumen}`.
- Plazo libre: `p.plazoLibre = true` y `guardadoSinPagar = {…, hasta: '2099-12-31', libre: true}`. Los recordatorios no le llegan (whatsapp-recordatorios).
- El buscador y la 📷 de Despacho, con la subpestaña Cierre abierta, escanean para el cierre (`abrirPorCodigo` envuelto).

## Errores de la API de Claude y espera técnica (08/12, `caida.ts`)
- `claude()` (app.ts) reintenta 2 veces (2 s y 6 s) solo los errores pasajeros (529, 429, 5xx, red). Crédito, clave y pedidos mal armados no se reintentan.
- Un error de la API **no deriva**: la conversación pasa a `estado: 'espera_tecnica'` con `revisarDesde`, y a la clienta se le dice una sola vez "Bella, ya te respondo en un ratito 🫶" (`esperaAvisada`). Lo que escribe no se filtra. Si ya la tenía Yanaina por un pase vigente, no se toca. Un "pedido mal armado" (invalid_request que no es de crédito) sigue derivando como antes.
- El repaso (`repasarEsperaTecnica`) la retoma: dentro de las 24 h contesta con el estado actual del pedido (y "Perdón la demora bella" si pasaron más de 2 h); fuera de las 24 h hace en silencio lo que se pueda y deja un pendiente con el texto sugerido para mandar desde el celular. Con la caída declarada prueba con una sola por corrida.
- Un repaso que falla ya no se graba como hecho: `repasoNota` + `repasoErrores`, y lo toma el próximo repaso.
- `config.mabelApi` (la escribe la función): caída, tipo, contador, `enEspera`, `avisoCanal`, `volvio`. La app muestra el cartel rojo en Mabel → Ajustes y en los avisos (`apiCaidaHTML`, mabel.js). Caída = primer error de crédito/clave o 3 seguidos.
- Aviso a Yoan (`mabel_ajustes.AVISO_TEL`): plantilla `emma_aviso_mabel` (2 variables: qué pasa, conversaciones en espera); sin plantilla aprobada, texto común si Yoan escribió en las últimas 24 h; si no, solo el cartel. Máximo 1 por hora (candado `aviso-mabel`) y otro cuando vuelve. Un solo derivado general (`telKey: 'mabel-sistema'`) que se cierra solo al volver.
- La plantilla se crea/consulta con la función `mabel-plantilla` (`{"accion":"crear"|"editar"|"estado"}`, cabecera `x-recordatorios-clave` = Vault `recordatorios_clave`; se publica entera, no es un cargador).
- Prueba: `MABEL_SIMULAR_ERROR` (secreto o `mabel_ajustes`) o el campo `simular` del modo prueba = `credito` | `sobrecarga` (falla el primer intento) | `caida`; solo números 099000xxx, que usan `config.mabelApiPrueba` y no avisan. `ver_api: true` devuelve ese estado y la conversación.
- Barrido único (08/12): `x-mabel-repaso` (Vault `repaso_clave`) con `{"barrido":"correr","cerrar":[…],"retomar":[…]}`.

## Envío pagado aparte, "lo transfiero" y barrio (09/12, Parte B, `tools.ts`)
- **Envío aparte** (`marcar_pagado` → `registrarEnvioAparte`): pedido ya pago + comprobante de la tarifa ($250, o $375 con cambio, o lo que falte si `cobroEnvio: 'monto'`; por Mercado Pago también con recargo) a una cuenta de Emma → otro pago del pedido (`soloEnvio: true`, `envio`) y `cobroEnvio: 'pago'` en todos los pedidos que salen juntos, más `p.pagoEnvio = {id, cuenta, fecha, monto, envio}`. Retiro o sin entrega → pasa a cadetería y Mabel pide dirección y barrio. Agencia, monto que no da o cuenta ajena → Yanaina. Si ya salió (enviado en los últimos 3 días) → registra y deja un pendiente en silencio "avisarle al cadete que no cobre".
- `guardar_entrega` cuenta `p.pagoEnvio.envio` como transferido (no lo vuelve a 'cobrar').
- **"Lo transfiero"** sin comprobante: el pedido sigue con 'cobrar' y queda el aviso de Despacho "Dijo que transfiere el envío (falta el comprobante)"; Mabel dice "Dale bella, cuando transfieras los $250 mandame el comprobante". El aviso se borra al registrar el envío o si elige pagarle al cadete.
- **Barrio una sola vez** (caso #40): el pedido guarda `barrioPreguntado` (y `barrioOpciones` si se le ofrecieron opciones después de contestar). Ya preguntado o `barrio_desconocido` (dijo que no lo sabe → `barrioDesconocido`) → `falta_barrio` con `barrio_ya_preguntado` y el cierre sin la pregunta. El aviso de Despacho queda igual.
- **Cambio de tipo de entrega:** `limpiarEntregaAnterior` borra las notas y avisos que dejó Mabel para la entrega anterior (`p.notasMabel`, `p.avisosMabel`; antes de la marca: líneas 📦, 🕒 "(le dijo a Mabel)" y 🔄 con cambio, y avisos que nombran esa entrega), más retiro/horario. Lo escrito a mano no se toca.
- **Comprobante del envío repetido:** si ya hay un `pagoEnvio` por ese monto, o un pago con mismo monto, fecha, hora y cuenta, contesta `ya_registrado` (no registra ni deriva).
- **Barrio:** `barrioCanon` acepta el nombre completo de la lista ("Zona / Barrio") o una sola parte si es de un único barrio (sin mayúsculas, tildes, `/` o `-`), y guarda el nombre completo. Si la parte es de varios, `opciones` trae los nombres completos.

## Datos del negocio (COD-10)
- `negocio.js` tiene todo lo que cambia de una tienda a otra: nombre, nombre en etiquetas, teléfono, RUT, ciudad, tarifa, recargo de Mercado Pago, extra del cadete, cuentas de cobro, horarios de corte y barrios de la cadetería. Se usan con `negocio('tel')`, `NEGOCIO_DEF.x`, `CORTES.x`, `BARRIOS_GRISAL`.
- Lo que se guarda en ⚙️ Config gana: `config.negocio` = { nombre, marca, tel, rut, ciudad }, `config.tarifaEnvio`, `config.mpRecargo`, `config.cuentasPago`, `config.extraCobroCadete`. Config solo escribe lo que cambió.
- **Mabel tiene sus propias copias** y no lee `negocio.js`: cuentas por defecto y horarios en `tools.ts`, barrios en `barrios.ts`, nombre y montos en `prompt.ts`. Lee de `config` solo `tarifaEnvio`, `mpRecargo` y `cuentasPago`. Si cambiás un horario o un barrio, cambialo en los dos lados.

## Mabel (agente de WhatsApp)
- La función publicada `whatsapp-webhook` es solo un `index.ts` de pocas líneas que importa `app.ts` de este repo **fijado a un commit** (raw.githubusercontent). Cambiar el repo no cambia a Mabel hasta que se publica un `index.ts` con el hash nuevo.
- Flujo: editar `app.ts` / `tools.ts` / `prompt.ts` → commit → push → probar en `mabel-prueba` (números 0990000xx) → con ok de Yoan, publicar `index.ts` con el hash nuevo (verify_jwt apagado) → mirar que siga contestando y que el repaso dé 200.
- Los pines para volver atrás están en el comentario de `index.ts`.
- El texto de Mabel (`prompt.ts`) se toca en una sola pasada por tanda (cada cambio rehace la caché y cuesta).

## Cómo probar sin tocar la base
Servir la carpeta con un servidor local y, con Playwright, reemplazar `vendor/supabase-2.45.4.js` por un Supabase falso que devuelva datos de ejemplo y anote los `upsert` (lo que "se subiría"). Así se prueba que abren todas las pestañas sin errores y qué escribiría cada botón. Además: `node --check` de cada `.js` y del script de cada `.html`.

## Copia para otra tienda (marca de hombre)
Se arma en sus propias cuentas (otro GitHub, otro Supabase), con base vacía. Cambiar:
- `negocio.js` (todo).
- `nube.js`: `NUBE_URL` y `NUBE_KEY` del Supabase nuevo.
- Títulos "Emma Pedidos" / "Emma Gestión", `manifest.json`, `iconos/`, y los logos embebidos en `despacho.js` (`ETQ_IMG`, `GRISAL_LOGO`).
- Nombres de plantillas de WhatsApp (`emma_confirmacion`, `emma_total_2`, `emma_recordatorio_1/2` en `live.js`), solo para la etapa B.
- Ningún dato de clientas, cuentas ni claves de Emma pasa a la copia. El agente lleva sus propias instrucciones (no se copia `prompt.ts`).

## GrisalExpress diciembre y envíos no entregados (09/12, migración `20261209_envios_no_entregados.sql`)
- **Reglas de diciembre** (9/12 al 6/1, `GRISAL_DIC` en `whatsapp-webhook/grisal.ts`): van en la parte dinámica del texto de Mabel (`cadeteriaDicTexto` en `app.ts`), así vencen solas el 7/1 y vuelve la regla vieja ("Grisal avisa cerca de las 17"). Franjas: céntrica (Ciudad Vieja, Centro, Barrio Sur, Palermo, Cordón) 15 a 21; resto 17 a 22 (ese día o el siguiente). 24 y 31/12: hasta las 18; 25/12 y 1/1 sin cadetería (`SIN_CADETERIA`). Sin Canelones. `guardarEntrega` (tools.ts) en el período no carga cadetería sin número de puerta (salvo `sin_numero_de_puerta` + nota de cómo llegar) ni en Canelones.
- **Horario fuera de la franja** (caso #40): `horarioEnFranja` (grisal.ts) lee el horario que pide ("antes de las 14", "a la mañana", "no hay nadie de 17 a 20"…). Si no le queda al menos 1 h dentro de la franja de su zona, `guardar_entrega` NO carga la cadetería y devuelve `horario_fuera_de_franja`: Mabel ofrece otra dirección, retiro coordinado o agencia. Si insiste (`confirma_fuera_de_franja`), se guarda con el aviso de Despacho "Pidió horario fuera de la franja: …". Si no se entiende el horario, se guarda como antes.
- Despacho (`despacho.js`, `inicioHTML`): el 24 y el 31/12 cartel "Cadetería: entregar a Grisal antes de las 11".
- **Correo de no entregados:** Apps Script `herramientas/grisal-correo.gs` en el Gmail de Emma (cada 10 min, etiqueta `emma/procesado`; propiedades `GRISAL_URL`, `GRISAL_CLAVE` = Vault `grisal_clave` (la misma que tenía `mabel_ajustes.GRISAL_CORREO_CLAVE`), `GRISAL_DE` = remitente) → función `grisal-envios` (`servidor.ts`, se publica fijada a un commit como Mabel, verify_jwt apagado) → `procesarCorreo` en `whatsapp-webhook/envios.ts`.
- El correo es una lista de casos abiertos: se actúa solo si el caso es nuevo o cambia (estado o día). Casos en `envios_casos` (solo servicio; la app los lee con `accion: 'lista'`), correos en `envios_correos`. El primer correo con el sistema activo marca todo como ya visto (`arranque`) salvo lo del día.
- Busca el paquete por `grisal_orden` o por teléfono entre los de cadetería enviados a Grisal en 10 días. Escribe a la clienta antes de las 22:30 o a las 8:00; 10:30 recordatorio; 11:30 alerta. pg_cron `grisal-envios-tic` cada 5 min (`mabel_ajustes.GRISAL_ENVIOS_URL`).
- Respuesta de la clienta: herramienta `novedad_envio` (valida fecha, Canelones, número de puerta) → aviso a Grisal por WhatsApp (plantilla `emma_aviso_grisal`). Si no sale, queda en Mabel → Derivados ("Avisar a Grisal a mano", botón Copiar) y alerta al número de avisos.
- Plantillas (a aprobar en Meta): `whatsapp-plantillas.ts`. Meta no acepta variables vacías: por eso hay `envio_no_entregado_sin_razon` y la orden va dentro de la variable del teléfono.
- Ajustes (Mabel → Ajustes): `config.grisalEnvios = { activo, whatsapp (Grisal), avisosTel (Yoan) }`. Lo que escribe el número de Grisal no lo contesta Mabel: va a Derivados ("Grisal respondió: …"). Base de prueba: `mabel_ajustes.GRISAL_SIMULAR = 1` registra sin mandar.

## Seguridad (10/12, migraciones `20261210_*.sql`)
- **Usuario de prueba borrado** (Auth y `miembros`). Los scripts `herramientas/prueba-*.py` leen `EMMA_EMAIL` / `EMMA_PASS` del entorno: nunca una contraseña en el repo.
- **Claves en Vault** (cifradas; nadie las ve en texto): `repaso_clave`, `recordatorios_clave`, `grisal_clave`, `plantillas_clave` (y `mabel_test_clave`, pendiente). Las funciones preguntan `clave_ok(nombre, clave)` (solo `service_role`, responde sí/no). pg_cron las lee de `vault.decrypted_secrets`: ningún comando tiene una clave escrita.
  - Para probar una función desde el SQL Editor sin ver la clave: `net.http_post(..., headers := jsonb_build_object('x-…', (select decrypted_secret from vault.decrypted_secrets where name = '…')))` y leer `net._http_response`.
  - `WEBHOOK_PATH_SECRET` queda solo para la ruta del webhook de WhatsApp. El repaso acepta también la vieja hasta el **paso 6** (sacarla y publicar Mabel, junto con 7d: `MABEL_TEST_KEY` al Vault).
  - `whatsapp-plantillas` (clave `plantillas_clave`) tiene las cuentas bancarias: su código **no va al repo**; copias en el Drive de Yoan (`whatsapp-plantillas-respaldo (antes/después, 10-12).ts`).
  - `media-revision` quedó apagada (devuelve 401); copia en el Drive (`media-revision-respaldo.ts`). Yoan la borra desde el panel.
- `mabel_ajustes` sin permisos para anon/authenticated (además de RLS sin políticas).
- **`exportar_respaldo`** compara la huella sha256 (`privado.secretos.drive_sha256`); la clave en texto común se borró. El Apps Script de la copia a Drive no cambió.
- **Copias** (`armar_respaldo`, `hacer_copia`, `respaldo_completo`): `config.grisalClave` (y cualquier `…Clave/Token/Secret/ApiKey`) sale `<REDACTADO>` (`privado.config_sin_claves`). Si se restaura una copia, volver a cargarla en Config. Las copias viejas con la clave (base y Drive) se borran cuando la nueva lleve 2 semanas (≈ 24/12).
- **Limpieza diaria** (pg_cron): `limpieza-cron-historial` (07:45 UTC, `cron.job_run_details` > 7 días) y `mabel-mensajes-retencion` (07:50 UTC, `mabel_mensajes` > 6 meses; el chat de la pestaña Mabel no muestra lo más viejo; los comprobantes no se borran).
- Registro de usuarios de Supabase: estaba abierto; lo cierra Yoan desde el panel (Authentication → Sign In / Providers).
- Pines para volver atrás: Mabel v128 `b4a0fae964be6d4c50dff6e8941c11c9910b2866` · recordatorios v1 `06b91b961e4f9d6da6624e21ef1391e69486593f` · grisal-envios v2 `b03fcca73d2cd70540b758533512a56e3d782f9f` · mabel-plantilla y whatsapp-plantillas: versión anterior en este repo / en el Drive.

## Comprobantes, pagos en partes y pago en espera (10/12, caso #15)
- **Publicado 10/12 01:30:** Mabel v130 y whatsapp-recordatorios v3 fijados a `470e07f61516cc3deeb763df1291fd67b6216da1`, app v82. Volver atrás: Mabel v129 `39c36a8ec1efbe9745b65ae662cfc310206fbf87` · recordatorios v2 `0df29dc9e7ccbc2cc7ac455a364bb8d9e1de3de8`. Comprobado: Mabel contesta, repaso 200, cola de recordatorios igual que con v2.
- **Lectura al llegar** (`leerComprobante`, app.ts): cada foto o PDF se lee con un modelo chico (`MABEL_MODELO_LECTURA`, por defecto Haiku) apenas entra al turno, también durante el vivo. Si es comprobante, el texto del mensaje queda con "[comprobante: $1.190, BROU, 09/12 13:57, op. 1234]" y `media.lectura` (lo ve Mabel en el historial). Con varios comprobantes en un turno, `marcar_pagado` se llama una vez por cada uno y `elegirComprobante` toma el de ese monto.
- **Varias fotos seguidas:** con un archivo pendiente se espera 10 s sin mensajes nuevos (hasta 45 s) antes de contestar.
- **Pago en partes** (`registrarParcial`, tools.ts): si no llega al total, fila de `pagos` con `parcial: true` y `p.pagosParciales` [{id, monto, cuenta, fecha}]. El pedido sigue sin pagar. El pago que completa resta lo ya pagado (`g.parciales`). Mabel: "Recibido $X ✅ Te faltan $Y". A Yanaina solo si pasan 2 h desde el total (`revisarParciales`, en el repaso; marca `p.parcialDerivado`) o si dice que pagó todo y no da.
- **Pago en espera:** comprobante sin ficha o sin pedido durante el vivo (o con un vivo de hoy sin total): `conversaciones.datos.pagoEspera`; datos de entrega: `entregaEspera`. El repaso (`aplicarEspera`) los aplica cuando ya tiene pedido y total, y le escribe "Ya tenemos tu pago de $X ✅ …". Más de 24 h sin pedido → Yanaina. `conservarEspera` evita que el pase o el eco del equipo los borren.
- **Pago de más** (no el envío justo): queda como `saldoFavor` de la clienta + pendiente en silencio "quedó como saldo a favor. Revisar".
- **Recordatorios:** con pago parcial, R1 dice "por $1.190 (lo que falta; ya recibimos $690)" y R2 "#15 (te faltan $1.190)"; la foto del comprobante no los deja afuera (`excluidos(..., conParcial)`).
- **App:** `parcialP` / `baseCobro` (despacho.js): Despacho muestra "Pagó en partes" y cobra solo lo que falta; anular un pago parcial lo saca de `p.pagosParciales`; Cierre y Pagos lo muestran; en Gestión un pago parcial no cuenta como cobrado.

## Chat madre v1 (10/12, `whatsapp-webhook/equipo.ts`)
- **Publicado 10/12 ~05:10:** Mabel v131 y whatsapp-recordatorios v4 fijados a `b3834ef59a2e1d073918e20a9604ca658b87fcaa`, app v83. Volver atrás: Mabel v130 y recordatorios v3 `470e07f61516cc3deeb763df1291fd67b6216da1`. Comprobado: Mabel contesta, repaso 200, cola de recordatorios igual que con v3.
- `config.equipoNumeros = [{ nombre, tel: '598…', prefijo? }]` (Mabel → 🧠 Chat madre): esos números le dan órdenes a Mabel por WhatsApp. Se compara el número **completo** (`miembroEquipo`), antes de `mabelSolo` y de `MABEL_EQUIPO`. Nunca se los trata como clientas; el repaso, "sin respuesta" y los recordatorios los saltean (`telKeysEquipo`). `prefijo: true` = solo lo que empieza con "Mabel" (para un número que también charla en lo personal con este WhatsApp).
- Motor `ordenEquipo` (no depende de WhatsApp: lo va a usar también la cajita de Derivados). El modelo solo busca, consulta y **propone** (`proponer` arma la pregunta "¿…? sí/no" con texto fijo); con "sí" se ejecuta código fijo (`ejecutarOrden`), tomando el turno de la clienta (`mabel_tomar_turno`). La orden sin confirmar vence a los 30 min; cualquier otro mensaje la descarta.
- Órdenes: plazo (como "Más plazo": guardado sin pagar con `hasta`, `porEquipo`; cierra pendientes de plazo), retiro (no si el envío está pago), mensaje, guardar para el próximo vivo (solo pagos), resolver derivado (`resueltoPor = "orden de X: …"`), novedad (`config.novedadesHoy`, suma o reemplaza). Consultas sin confirmar: deuda de una clienta, deudoras de un vivo, retiros, derivados, cobrado hoy. Pagos, precios, prendas, borrar, masivos, cuentas y ajustes: "Eso hacelo desde la app" + nota en el pedido.
- Mensaje a la clienta: solo dentro de las 24 h; si no, carga el cambio y le pasa el texto a quien dio la orden. Estado de la charla en `conversaciones` id `eq<telKey>` (en prueba `eqp<telKey>`) (el eco de Yanaina no lo pisa). Registro: `config.equipoOrdenes` (últimas 150; en prueba `equipoOrdenesPrueba`).
- Con Mabel pausada (`mabelActiva: false`) el chat madre sigue andando: la pausa es solo para las clientas.
- Pendiente v2: el registro `equipoOrdenes` se reescribe entero (dos órdenes en el mismo segundo pueden perder una línea); alguien del equipo que también es clienta no puede dar órdenes sobre su propia ficha (su turno está tomado).
- Resguardos (segunda mirada): si después de la pregunta hubo un mensaje del equipo desde el celular de Emma a ese número (eco no automático), el "sí" no ejecuta y se descarta. Con `prefijo` también el sí/no va con "Mabel". La confirmación siempre muestra el texto que se le va a mandar. Si falla el envío, avisa y pasa el texto; el derivado queda abierto. Si falla un pedido de varios, dice cuáles cambió. Retiro solo sobre pendiente/listo. Un emoji solo no confirma ni descarta. Al soltar el turno, si la clienta escribió mientras tanto, se la atiende (`retomarClienta`). La app no muestra las filas `eq…` en Conversaciones.
- Prueba: modo prueba con `cfg.equipoNumeros` = un 099000xxx (`59899000xxx`). En prueba solo actúa sobre clientas 099000xxx y la novedad no se graba. Para probar sin ver la clave: `net.http_post` a mabel-prueba con la cabecera `x-mabel-test` tomada en el mismo SQL de `mabel_ajustes` y leer `net._http_response`.

## Registro de pagos, pago a cuenta, enviados sin cobrar y pedidos borrados (10/12, PLA-10 · MAI-05 · PLA-04 · DAT-02)
- **Publicado 10/12 ~02:50:** migración `20261210_registro_de_pagos.sql` (copia de respaldo antes), app v84 y Mabel v132 fijada a `05e658d0c9bf143c4a0a6a366b175f582f9f8b99`. Volver atrás: Mabel v131 `b3834ef59a2e1d073918e20a9604ca658b87fcaa`. Comprobado: Mabel contesta, repaso 200, el registro anota un pago de Mabel, chat madre contesta en mabel-prueba.
- **PLA-10:** tabla `pagos_registro` (solo agrega) + trigger `registrar_pagos` (`privado.registrar_pago`): cada alta, cambio (monto, cuenta, pedido, fecha, parcial) o anulación (`borrado: true`) de una fila de `pagos` anota quién (`miembros.nombre`, o "Mabel / servidor" con `service_role`), cuándo, antes y después. Re-guardar sin cambios no anota; sin sesión (SQL Editor, restaurar) no anota. La app solo lee (miembros): botón 🧾 en Pagos (`pagHist`). Mabel no necesitó cambios para esto.
- **MAI-05:** pago antes del total = pago **a cuenta** (`parcial: true, aCuenta: true` + `p.pagosParciales`), el pedido sigue pendiente.
  - App (`antesDelTotal`, despacho.js): pendiente de un vivo de hoy/ayer (no ventas, no web) sin `p.totalAPI`, con el vivo en curso o sin `fechaPago`. Despacho → Pago avisa y registra con `registrarACuenta` (una sola cuenta, sin envío). Al mandar los totales (`enviarTotalesAPI`), `completarACuenta` deja pago lo que ya cubre el total; el total y `mensajePedido` dicen "Ya pagaste $X · te falta $Y".
  - Mabel (`antesDelTotal`, tools.ts): todos los pedidos del comprobante antes del total (sin `totalAPI` ni mensaje del total desde el día del vivo) → `registrarParcial(..., aCuenta)` y "Recibido $X ✅ Cuando termine el vivo te pasamos el total con esto ya descontado". El repaso (`revisarParciales` → `completarParciales`) deja pago el pedido apenas sale el total si lo pagado lo cubre; si no, a las 2 h a Yanaina como antes.
- **PLA-04:** anular el pago de un enviado (Pagos `pagAnular` o "Deshacer pago" de Despacho; tomar `pedidosDePagos` antes de anular → `trasAnular`) pregunta si se cobró de otra forma (elige cuenta → nuevo pago) o si quedó debiendo → `p.salioSinCobrar = {ts, por, monto}` y lista "📦 Salió sin cobrar" arriba en Pagos ("✓ Se cobró" / "✖"). Los enviados ya no reciben recordatorios ni entran al Cierre. `marcarPago` borra la marca.
- **DAT-02:** "Eliminar pedido" con pagos se frena ("anulalo primero"); sin pagos, `sacarDePaquete` lo saca de sus paquetes y borra el paquete que queda vacío. Sueltos viejos en la base (10/12, sin tocar): 4 pagos de pedidos borrados ($4.130, 31/10 a 14/11) y 4 paquetes con un pedido borrado (3 vacíos).
- Banco: `casos-comprobantes.json` C06 · C06b · C06c; el fixture del modo prueba crea las filas de `pagos` de `pagosParciales`.

## Agencia: departamento automático y DAC a domicilio (10/12, tanda 3)
- **Publicado 10/12 ~11:20:** app v85 y Mabel v133 fijada a `0bd69af6158f93ec06053398e811383819d8d81d`. Comprobado: Mabel contesta, repaso 200, chat madre contesta. Volver atrás: Mabel v132 `05e658d0c9bf143c4a0a6a366b175f582f9f8b99`.
- **Departamento** (`whatsapp-webhook/localidades.ts`): lista de localidades → departamento. Única → se completa sola; parecida (error de tipeo) → confirma "¿Las Piedras, Canelones?"; en varios departamentos → "¿X, de A o de B?" sin adivinar; no está → pregunta. Los barrios de Grisal cuentan como Montevideo (o Canelones si son de esa zona); un barrio de Montevideo que también es pueblo del interior (Ituzaingó) se confirma. "Ciudad, Departamento" pegados se separan. Si se agrega una localidad, va en `L` de ese archivo.
- **`resolverAgencia`** (tools.ts, la usan `guardarEntrega` y `guardarEntregaEspera`): sucursal nombrada ("DAC Portones Av Italia", "DAC de Sauce") = agencia sin preguntar (`sucursalDe` + `localidadDeSucursal`). Montevideo: "a domicilio" → ofrece cadetería; dirección de casa sin sucursal → "¿cadete o agencia?". Interior: `modo: 'domicilio'` (solo DAC, exige dirección) o agencia; dirección + solo "DAC" → pregunta una vez casa o agencia. Al volver a llamar sin `modo` (por el nombre) sigue a domicilio con la dirección y la referencia de la ficha.
- **Ficha:** `agenciaModo` ('' | 'domicilio') y `refEnvio` (referencia para llegar; `ref` es otra cosa: apellido/emoji). Pasar a cadetería los borra (quedan en `agenciaAnterior`). "Como la otra vez" lleva `modo`.
- **App:** Despacho → Agencia tiene "Agencia / A domicilio (DAC)" y Referencia (domicilio exige DAC, dirección y departamento); el paquete guarda `envio.agenciaModo/refEnvio`. La ficha del pedido tiene el selector (`campoModoAg`).
- **Etiqueta** (`etqAgenciaHTML` + `etqWrap`, despacho.js): dirección hasta 3 renglones y referencia hasta 2 (solo en domicilio), a la izquierda y a todo el ancho, con la letra más grande que entre ("…" solo como último recurso). Si no entra, se achica primero el nombre, después el encabezado (80 %), después dirección y referencia. Caja "DAC · A DOMICILIO" o el nombre de la agencia; domicilio sin dirección → línea para completar.
- Banco: `herramientas/banco-mabel/casos-agencia.json` (AG01–AG18, datos inventados).

## Consultas de stock (10/12, `respuestaStockTexto` en vivo.ts)
- **Publicado 10/12 ~11:40:** Mabel v134 fijada a `093e45720812618a8275a5f4a1c2263cb854bd3a`. Volver atrás: v133 `0bd69af6158f93ec06053398e811383819d8d81d`. Comprobado: Mabel contesta, repaso 200, chat madre contesta.
- Sin vivo en curso, a toda consulta de stock o disponibilidad (también respuesta a un estado o con pedido abierto) Mabel manda el texto fijo: vendemos solo por TikTok o en la tienda (Cabarí 4153 bis) con cita previa + "Nuestro próximo vivo es [hoy] <día> <d/m> a las <h> hs" (el primero de `config.proximosVivos` que no terminó; sin ninguno, esa frase no va). Ya presentada ese día, arranca "Bella, por el momento…". Nunca horarios del local ni "venir a comprar directo".
- Con un vivo en curso la manda al vivo, como antes. Si propone día y hora para la tienda: "se lo paso a Yanaina para confirmarte la cita" + derivado "Quiere venir a la tienda: …".
- Banco: `casos-stock.json` (S01–S06). Ojo: `correr.py` pone `proximosVivos: None` en cada caso; para ver lo que diría con los vivos reales hay que llamar sin `cfg.proximosVivos`.

## Liberaciones (10/12, v135, `whatsapp-webhook/liberar.ts`)
- **Publicado 10/12 ~12:35:** Mabel v135 y grisal-envios v4 fijados a `7b8a7a4f833c4d32872af01f6586412bd3f83c4b`, app v86. Volver atrás: Mabel v134 `093e45720812618a8275a5f4a1c2263cb854bd3a` · grisal-envios v3 `d3b4b4c6714f58c91ab61d6be9abb26fc58a850d`. Comprobado: Mabel contesta, repaso 200, chat madre contesta, cola de recordatorios 200 (whatsapp-recordatorios no se tocó). Envíos no entregados siguen apagados (`config.grisalEnvios.activo = false`).
- **Pago pendiente primero:** pedido sin pagar con plazo hoy o vencido (no guardado, no plazo libre, no del vivo en curso, no antes del total) → Mabel arranca con "Antes que nada: tenés pendiente el pedido #27 por $1.180. Lo podés abonar hasta hoy a las 16:00; después se libera." (una vez por día), también antes de la respuesta de stock.
- **Tono serio:** pedido liberado por no pagar en los últimos 30 días (no `pidio`, no `libError`, sin pago, sin pedido nuevo después) → sin "bella" ni emojis; una vez "Tu pedido #N se liberó porque no recibimos el pago en el plazo…" + próximo vivo. No promete que la ropa vuelve.
- **Liberar a pedido de la clienta** (herramienta `liberar_pedido`): solo pendiente, sin pagos (ni parcial ni fila en `pagos`), sin saldo aplicado, no guardado/plazo libre y con el total ya mandado; si no, a Yanaina. Primero pregunta "¿Confirmás que lo liberamos? Las prendas vuelven a la venta." (`conversaciones.datos.liberarPend`, 30 min) y libera solo con un sí claro (`RE_SI`, acepta tilde). Devuelve la ropa al stock con movimiento `liberado` (`moverUno`), `p.libInfo`.
- **Avisos al liberar el equipo** (`revisarLiberados`, en el repaso): 10 min después de verlo liberado (por si se deshace), nunca entre las 23 y las 8 (sale a las 8). Un aviso por clienta por día. Motivo: escribió algo desde el total → `vencio_pago`; nada → `vencio_sin_respuesta`. Texto = plantilla (`emma_liberado_1` / `_2` / `_sin_respuesta`, utilidad): dentro de 24 h va como texto, fuera con plantilla; si no sale (plantilla sin aprobar) → Derivados "❌ Liberado …: Mandale a mano: …". Registro en `config.liberacionesAvisos` (prueba: `liberacionesAvisosPrueba`).
- Las 5 liberaciones del Cierre de la madrugada del 10/12 (antes de v135) se cargaron en el registro como `via: 'no (liberado antes de v135)'`: no se avisan ni cuentan.
- **Ficha:** `datos.liberaciones` [{pid, num, fecha, ts, motivo, detalle, por}], motivos `pidio` (Pidió liberar + lo que dijo) · `vencio_pago` (Venció sin pagar) · `vencio_sin_respuesta` (Venció sin responder) · `error` (Error del equipo, no cuenta; botón "Fue error del equipo" → `p.libError`). Cuentan desde el 10/12.
- **Marca 💳 Pago en el momento** (`marcaPago`, igual en liberar.ts e index.html): 2 puntos; cada día con liberaciones suma 1, sin responder suma 2. Se va sola 3 meses después de la última; "Sacar marca" → `pagoMomentoQuitado`. App: chip en ficha y tarjeta, aviso al cargar en el vivo ("💳 Pago en el momento: liberó 2 veces / liberó sin responder. Apartar solo con el pago hecho."), no bloquea. Mabel se lo recuerda si quiere comprar.
- Plantillas: `emma_liberado_1` y `_2` en revisión (UTILITY) desde el 10/12; `emma_liberado_sin_respuesta` se reintenta (Meta frenó por límite).
- Banco: `casos-liberar.json` (L01–L09; paso `liberados: {ahora}` corre el aviso sin esperar; `ficha` / `ficha_no` miran la ficha).

## Alertas del chat madre (10/12, v136, `whatsapp-webhook/alertas.ts`)
- **Publicado 10/12 ~14:20:** Mabel v136 fijada a `9a2979b2ffb55fe64593e6b3a9ffeb47f684a7a5`, app v87. Volver atrás: Mabel v135 `7b8a7a4f833c4d32872af01f6586412bd3f83c4b`. Comprobado: Mabel contesta, repaso 200, chat madre contesta, cola de recordatorios 200 (whatsapp-recordatorios no se tocó).
- Van a los números de `config.equipoNumeros`. Charla abierta (escribió en las últimas 24 h) → texto común; si no → plantilla `emma_aviso_equipo` (si no está aprobada, no sale y queda anotada en el registro). Nunca entre las 23 y las 8: queda en cola y sale a las 8 (la hora del re-aviso cuenta desde ahí).
- **📦 Entrega para mañana:** hook de `registrarDerivado` (tools.ts → `alertaDerivado`) en todo derivado de categoría entrega: "📦 Entrega para mañana: Nombre #51 (pago). <motivo>. Falta cargar." Los de pago quedan anotados solo para el re-aviso.
- **🚚 Para salir mañana:** el repaso (`tareasAlertas`) a las 08:00 y 19:00 (`HORAS_RESUMEN`, una hora antes del corte de las 20; dentro de los 50 min siguientes, una vez por día): pedidos pagos (pendiente/listo, no cambio) con entrega sin definir, agencia sin agencia, o con un derivado de entrega abierto.
- **⏰ Re-aviso:** derivado de entrega o pago todavía abierto 1 h después → "Sigue sin respuesta (más de 1 h): …", una sola vez.
- **💸 Pago sin aplicar:** `marcar_pagado` cuando el comprobante no coincide con lo que debe (o no debe nada) → `guardarSinAplicar`: `clientas.datos.pagosSinAplicar` [{id 'sa…', ts, fecha, cuenta, monto, lectura, motivo, media}] (últimas 30, sin repetidos por foto o monto+fecha+hora/op.) + alerta. Sigue el pase a Yanaina ("quedó a cuenta en su ficha"). A la clienta no se le dice que quedó saldado.
  - App (pagos.js, `sinAplicarHTML`): "💸 Pagos sin aplicar" arriba en Pagos → Repartir (sugiere del pedido más viejo; filas de `pagos` parciales `origen: 'sinaplicar'` + `p.pagosParciales`, `completarACuenta` deja pago lo cubierto; lo que sobra → `saldoFavor`). Marca `aplicado = {ts, por, reparto, saldo}` o `descartado` (✖).
- **Mabel:** "¿me lo mandás mañana? te pago el envío a vos" con pedido pago = cadetería con `envio_transferido: 0`; con dirección guardada la confirma antes. `salidaPrevista` sin entrega definida devuelve `sin_entrega` (antes `confirmar_yanaina` → derivaba).
- Registro: `config.alertasEquipo` (prueba: `alertasEquipoPrueba`, 7 días). Banco: `casos-alertas.json` (AL01–AL07; paso `alertas: {ahora}` corre las tareas; chequeos `alertas` / `alertas_no`).
- **Plantillas de servicio (10/12):** Meta pasó `emma_aviso_equipo` y `emma_aviso_mabel` a marketing. Nuevas (utilidad, en revisión): `emma_aviso_pedido` ("Aviso de pedidos Emma: el pedido #{{1}} de {{2}} tiene un pendiente: {{3}}. Revisalo en la app.") y `emma_aviso_sistema` (Mabel caída: qué pasa + conversaciones en espera). Se crearon con grisal-envios v5 (pin `83ddf57`; v4 `7b8a7a4`). En el código (commit `83ddf57`, va con Mabel v137): las alertas usan primero `emma_aviso_pedido` (el resumen, una por clienta, hasta 6) y si no sale la vieja; `avisarYoan` (caida.ts) usa primero `emma_aviso_sistema` y después `emma_aviso_mabel`. Mientras no estén aprobadas, Yoan y Yanaina le escriben a Mabel cada noche para que el resumen de las 8 salga como texto.
- Pendiente v2: el registro `alertasEquipo` se reescribe entero (dos alertas en el mismo segundo pueden pisarse; en el banco, correr los casos de a uno).
- **Publicado 10/12 ~14:45: Mabel v137** fijada a `746c572b0bf711cd00aca7e5b357e2912e58bf80` (plantillas de servicio). Resumen con la charla cerrada: hasta 3 clientas, una `emma_aviso_pedido` por clienta; más de 3, un solo aviso `emma_aviso_sistema` ("hay N pendientes de entrega y pago para hoy"). Con la charla abierta, un solo mensaje común con la lista. Volver atrás: v136 `9a2979b2ffb55fe64593e6b3a9ffeb47f684a7a5`.

## Retiros que no vinieron (10/12, `whatsapp-webhook/retiros.ts`)
- **Publicado 10/12 ~16:00:** Mabel v138 fijada a `8ed0d32f6524187a90a2b6d37ad917c9ecff3a04`, app v88. Volver atrás: Mabel v137 `746c572b0bf711cd00aca7e5b357e2912e58bf80`, app v87 (`git revert` + CACHE). Comprobado: Mabel contesta, repaso 200, chat madre contesta. Primera corrida hecha el 10/12 ~16:00: 18 pedidos pagos a Guardado (15 clientas), lista de 15 sin pagar (13 clientas) al chat madre; a Yanaina no le llegó (charla cerrada y plantilla sin aprobar).
- **Despacho** muestra solo los retiros de hoy (día = `retiroCuando.fecha`, si no la fecha de pago del vivo: `retiroDiaDe`); los de otros días van en «Otros días (N)». Un guardado sin pagar con `retiroCuando.fecha` = hoy (orden "dale hasta") también aparece ese día.
- **Tarea de las 07:50** (`tareasRetiros`, la corre `tareasAlertas` en el repaso, una vez por día; registro `config.retirosNoVino` / `retirosNoVinoPrueba`): retiro con el día pasado →
  - pago (con `p.pago`): pasa a Guardado con `p.noVino = {dia, ts, estadoAntes, avisado | sinVentana}` y nota "🏪 No vino a retirar el DD/MM". Charla abierta: Mabel le escribe "Te esperábamos ayer 🫶 … ¿Qué día te queda bien pasar?". Si contesta con un día, `guardar_entrega` (retiro con `retiro_fecha`, o cadetería/agencia) lo saca de Guardado al estado de antes (`noVinoAntes`). Charla cerrada: sin mensaje, va al resumen de las 8.
  - sin pagar con el plazo vencido (`plazoVencido`: igual que el Cierre, día siguiente a la fecha de pago 16:00; guardado sin pagar: su `hasta`): no se toca; alerta "🏪 No vino ni pagó: …" al chat madre (una sola lista con los nuevos de la corrida). Los que siguen igual van al resumen de las 8 de los días siguientes (`resumenRetiros`).
  - sin pagar con plazo vigente, o con el día de retiro hoy o más adelante: nada.
- **Chat madre:** `liberar` ("liberalo": con sí, prendas al stock, `libInfo.motivo = 'equipo'`; el aviso a la clienta y el motivo vencio_pago / vencio_sin_respuesta los pone `revisarLiberados` a los 10 min) y `dale_hasta` (guardado sin pagar con `hasta` + retiro ese día + `pagaAlRetirar`, con mensaje a la clienta).
- **Primera corrida** a mano: POST al webhook con `x-mabel-repaso` (Vault `repaso_clave`) y `{"retiros":"primera"}` (pagos a Guardado sin mensaje; los sin pagar vencidos en una sola lista).
- Banco: `casos-retiros.json` (RT01–RT07; paso `retiros: {primera?, ahora?}` corre la tarea sin mandar nada; chequeos `hechos` / `hechos_no`).

## Pedidos viejos sin marcar (10/12, v139, `liberar.ts` + `retiros.ts`)
- **Publicado 10/12 ~16:25:** Mabel v139 fijada a `fa9e1af2bffc10a77e4106dcc4f407a159bbf2bf`. Volver atrás: v138 `8ed0d32f6524187a90a2b6d37ad917c9ecff3a04`. Comprobado: Mabel contesta, repaso 200, chat madre contesta.
- Caso #21/#33 (10/12): hay pedidos viejos que salieron sin marcarse, así que Mabel no puede reclamarlos.
- Mabel solo le recuerda a la clienta pedidos del **último vivo en que compró** (`ultimoVivoDe` / `esViejo`, retiros.ts; vivos que no son `ventas`). Si ya dice que viene, retira o paga (`RE_VIENE`), no le recuerda nada: le confirma.
- Texto: "Te recuerdo que tu pedido #21 de $1.580 lo podés abonar hasta hoy a las 16 🫶"; vencido: "Te recuerdo que el plazo de tu pedido #21 de $1.580 venció hoy a las 16. Si lo querés, abonalo cuanto antes así no se libera 🫶". Sin "Antes que nada".
- Pedidos de vivos anteriores sin pagar: no se le dicen; alerta al chat madre "📋 … Tiene además el #33 (vivo del 03/12) sin pagar: ¿es real o salió sin marcar?" (una por clienta y día, clave `viejos|telKey|fecha`).
- "No vino ni pagó" y la confirmación de "liberalo" marcan esos pedidos "⚠️ revisar: ¿salió sin marcar?" (`MARCA_VIEJO`).
- Banco: `casos-retiros.json` RT08–RT10.

## Modo limpieza (10/12, v140, `liberar.ts` + `recordatorios.ts`)
- **Publicado 10/12 17:46:** Mabel v140 y whatsapp-recordatorios v5 fijados a `0fd7ff163d119bb3082d41cfa4be54126333c503`, app v89. Volver atrás: Mabel v139 `fa9e1af2bffc10a77e4106dcc4f407a159bbf2bf` · recordatorios v4 `b3834ef59a2e1d073918e20a9604ca658b87fcaa`. Comprobado: Mabel contesta, repaso 200, chat madre contesta, cola de recordatorios 200.
- Interruptor en Mabel → Ajustes (`config.modoLimpieza`; **prendido salvo que valga `false`**, también si no existe la fila; `modoLimpieza()` en liberar.ts, `ACT.mbLimpieza` en mabeltab.js). Para cuando el equipo limpia a mano los pedidos viejos que salieron sin marcarse.
- Prendido: Mabel no recuerda ningún pago (línea "MODO LIMPIEZA" en el contexto; si pregunta la deuda, solo lo del último vivo y a Yanaina; si ya vino o lo retiró, no menciona el pago). Sin alerta 📋 de viejos. Sin TONO SERIO por liberados de vivos anteriores al 10/12.
- R1/R2 (`colaRecordatorio`): solo lives con fecha ≥ `2026-12-09` (recordatorios v6; las liberaciones sin aviso siguen con `LIMPIEZA_CORTE` = 10/12).
- `revisarLiberados`: lo liberado de vivos anteriores al 10/12 se anota `via: 'no (modo limpieza: vivo anterior al 10/12)'`: sin mensaje y sin entrar en `datos.liberaciones` (no cuenta para 💳).
- Banco: `casos-limpieza.json` (LM01–LM05). `correr.py` manda `modoLimpieza: False` por defecto para que los casos viejos sigan probando el comportamiento normal.
- **Publicado 10/12 22:33:** whatsapp-recordatorios v6 (vivo del 09/12 incluido; el R1 automático no sale desde las 21:00, solo el automático) fijado a `c2795a5817a4134756bd30f559fd4f7c5f7ae923`, app v90. Volver atrás: v5 `0fd7ff163d119bb3082d41cfa4be54126333c503`. Comprobado: cola R1 200 con el live del 09/12 y nadie pendiente de R1; ~20 clientas del 09/12 para el R2 del 11/12.

## Alertas en un solo resumen (11/12, v141, `alertas.ts`)
- **Publicado 10/12 22:33:** Mabel v141 fijada a `c2795a5817a4134756bd30f559fd4f7c5f7ae923`. Volver atrás: v140 `0fd7ff163d119bb3082d41cfa4be54126333c503`. Comprobado: Mabel contesta, chat madre contesta, repaso 200.
- En el momento solo: 📦 entrega para mañana de un pedido **pago** (`alertarEquipo(..., {inmediata: true})`) y ⚠️ Mabel caída (caida.ts, sin cambios). De noche (23 a 8) o con vivo en curso, la 📦 queda en cola.
- Todo lo demás (💸 sin aplicar, 🏪 no vino ni pagó, ⏰ sin respuesta hace más de 1 h, 📋 viejos, 💳, 🚚 para salir) queda `estado: 'resumen'` y va en un solo mensaje "🗒️ Resumen de las HH:MM" a las 08:00, 13:00 y 19:00 (`HORAS_RESUMEN`, ventana de 50 min, una vez por día cada una; `armarResumen`). Sin nada, no se manda.
- Vivo en curso (`vivoEnCurso`): no sale nada (salvo Mabel caída); se marca `vivo|<tk>` y al apagarse el botón sale un resumen "(terminó el vivo)".
- Misma clienta y mismo tema: una vez por día (`repetida`). Modo limpieza: sin alertas de pagos de pedidos de vivos anteriores al 09/12 (`LIMPIEZA_ALERTAS`, `soloViejos`; retiros.ts saca esos sin pagar de "No vino ni pagó").
- Banco: `casos-alertas.json` AL06–AL09.

