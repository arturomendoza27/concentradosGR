# WhatsApp Business Cloud API oficial de Meta (TiendaControl / ConcentradosGR)

Esta guía explica el segundo proveedor de WhatsApp de la PWA. Baileys (QR) sigue disponible y no se reemplaza: el dueño elige un solo proveedor activo en **Configuración → WhatsApp**.

> **Estado:** integración implementada y cubierta con pruebas unitarias/mocks. No se ejecutó contra una WABA real en este entorno: faltan credenciales de Meta, un número registrado y un webhook público de staging. Sigue la sección [Verificación en staging](#verificacion-en-staging) antes de activarla en producción.

## 1. Qué añade

- Proveedor `META_CLOUD` seleccionable desde la UI; el valor activo vive en `whatsapp_config.mode` (`baileys` o `meta`).
- Dispatcher server-side (`whatsappDispatcher.ts`) que, en cada intento de la cola, decide Baileys o Meta según el modo guardado.
- Configuración cifrada en Supabase: `access_token`, `app_secret` y `verify_token` nunca se devuelven al navegador.
- Llamadas a la Graph API desde Route Handlers de Next.js; `wa-bridge` no participa en el modo Meta.
- Webhook en `/api/whatsapp/webhook` con handshake `GET`, firma HMAC `X-Hub-Signature-256` en `POST`, estados de entrega y mensajes entrantes.
- Plantillas: sincronización, creación, asociación por caso de uso y edición/reenvío de plantillas rechazadas.
- Ventana de atención de 24 h: texto/imagen/PDF libre dentro de la ventana; plantilla aprobada fuera de ella.
- Logs con proveedor, `message_id` de Meta, plantilla y `delivery_status`; auditoría de configuración, cambios de modo y envíos.
- Contador mensual de envíos exitosos por tipo en el dashboard (registro local del dispositivo).
- El botón de envío consulta `/api/whatsapp/route-info` y muestra el proveedor activo, si usará texto libre o plantilla, si el envío está bloqueado y una nota de costo.

## 2. Arquitectura

```mermaid
flowchart LR
    subgraph Device["Dispositivo"]
        PWA["PWA: cola IndexedDB"]
        UI["Configuración → WhatsApp<br/>selector de proveedor"]
        BTN["SendWhatsAppButton<br/>route-info"]
    end

    subgraph Vercel["Next.js / Vercel"]
        DISPATCH["/api/whatsapp/dispatch<br/>whatsappDispatcher"]
        CONFIG["/api/whatsapp/config<br/>config/test/mode"]
        METAAPI["metaWhatsAppService<br/>Graph API"]
        TEMPLATES["/api/whatsapp/meta/templates"]
        HOOK["/api/whatsapp/webhook<br/>GET handshake + POST HMAC"]
        LOGS["/api/whatsapp/logs/.../status"]
    end

    subgraph Supabase["Supabase"]
        CFG[("whatsapp_config<br/>secretos cifrados")]
        TPL[("whatsapp_templates")]
        LOGSDB[("whatsapp_logs")]
        INB[("whatsapp_inbound_messages")]
        CONTACTS[("contacts.last_inbound_at")]
    end

    subgraph Baileys["wa-bridge (solo modo baileys)"]
        BRIDGE["Fastify + Baileys"]
        SESSION["auth_info persistente"]
    end

    GRAPH["Meta Graph API"]
    WA["WhatsApp Business"]

    UI --> CONFIG
    BTN --> DISPATCH
    PWA -->|"job"| DISPATCH
    DISPATCH -->|"modo baileys"| BRIDGE
    BRIDGE <--> SESSION
    BRIDGE --> WA
    DISPATCH -->|"modo meta"| METAAPI
    METAAPI --> GRAPH
    GRAPH --> WA
    WA -->|"webhook messages"| HOOK
    HOOK --> LOGSDB
    HOOK --> INB
    HOOK --> CONTACTS
    DISPATCH -->|"log oficial"| LOGSDB
    CONFIG --> CFG
    CONFIG --> GRAPH
    TEMPLATES --> TPL
    TEMPLATES --> GRAPH
    UI --> TEMPLATES
    PWA -->|"consulta estado"| LOGS
    LOGS --> LOGSDB
```

`wa-bridge` se conserva para Baileys. El modo Meta solo necesita Vercel + Supabase + la Graph API.

## 3. Archivos principales

| Capa | Archivos |
| --- | --- |
| SQL | [`0003_whatsapp_meta.sql`](../supabase/migrations/0003_whatsapp_meta.sql) |
| Configuración y secretos | [`config.ts`](../src/lib/whatsapp/meta/config.ts), [`crypto.ts`](../src/lib/whatsapp/meta/crypto.ts), [`server.ts`](../src/lib/whatsapp/meta/server.ts) |
| Graph API | [`metaWhatsAppService.ts`](../src/lib/whatsapp/metaWhatsAppService.ts) |
| Dispatcher | [`whatsappDispatcher.ts`](../src/lib/whatsapp/whatsappDispatcher.ts) |
| Webhook | [`webhook/route.ts`](../src/app/api/whatsapp/webhook/route.ts), [`webhook.ts`](../src/lib/whatsapp/meta/webhook.ts), [`signature.ts`](../src/lib/whatsapp/meta/signature.ts) |
| Plantillas | [`templates.ts`](../src/lib/whatsapp/meta/templates.ts) y rutas `/api/whatsapp/meta/templates` |
| Cola cliente | [`whatsappService.ts`](../src/lib/whatsapp/whatsappService.ts), [`types.ts`](../src/lib/whatsapp/types.ts), [`db.ts`](../src/lib/db/db.ts) |
| UI | [`configuracion/whatsapp/page.tsx`](<../src/app/(app)/configuracion/whatsapp/page.tsx>), [`meta-settings-panel.tsx`](../src/components/whatsapp/meta-settings-panel.tsx), [`meta-template-manager.tsx`](../src/components/whatsapp/meta-template-manager.tsx) |
| Botón | [`send-whatsapp-button.tsx`](../src/components/whatsapp/send-whatsapp-button.tsx) |
| Dashboard | [`whatsapp-usage-card.tsx`](../src/components/whatsapp/whatsapp-usage-card.tsx) |
| Pruebas | [`metaWhatsAppService.test.ts`](../src/lib/whatsapp/metaWhatsAppService.test.ts), [`crypto.test.ts`](../src/lib/whatsapp/meta/crypto.test.ts), [`signature.test.ts`](../src/lib/whatsapp/meta/signature.test.ts), [`templates.test.ts`](../src/lib/whatsapp/meta/templates.test.ts) |

## 4. Requisitos de Meta

1. Una app en [Meta for Developers](https://developers.facebook.com/) con el producto **WhatsApp**.
2. Una **WhatsApp Business Account (WABA)** y un número de teléfono dedicado. Para producción puede ser necesario completar la verificación del negocio y la del número.
3. Un **System User** con permisos de WhatsApp Business (`whatsapp_business_messaging` y `whatsapp_business_management`) y un token de larga duración.
4. El **App Secret** de la app, para verificar `X-Hub-Signature-256`.
5. Un **verify token** de al menos 32 caracteres, generado desde la UI o con un gestor de secretos.
6. Plantillas aprobadas para los mensajes proactivos: ticket de venta, pedido a proveedor, CMR/recepción y recordatorio de pago.
7. Un endpoint HTTPS público: `https://<tu-dominio>/api/whatsapp/webhook`.

No confundas el número de prueba de Meta con un número de producción: los números de prueba solo pueden escribir a destinatarios autorizados en la app y las plantillas también deben aprobarse.

## 5. Variables de entorno

En Vercel/entorno del servidor:

| Variable | Requerida | Uso |
| --- | --- | --- |
| `NEXT_PUBLIC_META_WHATSAPP_ENABLED` | Sí | Debe ser `true` y recompilar para habilitar el proveedor y su UI |
| `SUPABASE_SERVICE_ROLE_KEY` | Sí | Acceso server-side a `whatsapp_config`, plantillas, logs e inbound. Nunca con prefijo `NEXT_PUBLIC_` |
| `ENCRYPTION_KEY` | Sí | AES-256-GCM de los secretos. 32 bytes en base64 o 64 caracteres hex. Genera con `openssl rand -base64 32` |
| `META_GRAPH_VERSION` | No | Versión de Graph API; por defecto `v27.0` |
| `META_GRAPH_BASE_URL` | No | Solo pruebas/mocks; por defecto `https://graph.facebook.com` |
| `NEXT_PUBLIC_APP_URL` | Recomendada | Se usa para mostrar/construir la URL del webhook |
| `NEXT_PUBLIC_WHATSAPP_ENABLED` | Para Baileys | Mantiene habilitado el proveedor por QR; no es necesaria para Meta |

`.env.example` deja las dos banderas en `false` por seguridad. Activa solo la que vayas a usar y recompila.

Al implementar se verificó que la versión estable más reciente de Graph API era **v27.0**; el valor se puede cambiar sin tocar código en `META_GRAPH_VERSION`. Revisa el [changelog de Graph API](https://developers.facebook.com/docs/graph-api/changelog) antes de actualizar.

`ENCRYPTION_KEY` no se puede cambiar sin volver a guardar los secretos: si se pierde o rota, el servidor no podrá descifrar los tokens anteriores. Los administradores tendrán que reingresar `access_token`, `app_secret` y `verify_token`.

## 6. Configuración paso a paso

### 6.1 Supabase

Aplica las migraciones en orden:

```sql
-- 0001_init.sql
-- 0002_whatsapp.sql
-- 0003_whatsapp_meta.sql
```

La migración 0003 crea:

- `whatsapp_config`, con una única fila `id = 'default'`, `mode`, campos públicos de Meta y secretos cifrados.
- `whatsapp_templates`, con el estado de aprobación, los componentes y el caso de uso local.
- `whatsapp_inbound_messages`, para los mensajes entrantes y la ventana de 24 h.
- `contacts.last_inbound_at` y columnas de proveedor/entrega en `whatsapp_logs`.

`whatsapp_config` no tiene políticas de lectura para el navegador: la API autenticada usa service_role y solo devuelve campos públicos. `whatsapp_templates` permite lectura a personal autenticado; la escritura se hace por el servidor.

### 6.2 Meta for Developers

1. Crea la app y agrega el producto WhatsApp.
2. Crea o vincula la WABA y registra el número de negocio.
3. Crea un System User, asígnalo a la app/WABA y concede los permisos de mensajería y administración. Genera un token de larga duración.
4. Copia `phone_number_id` (ID del número) y `waba_id` (ID de la WABA). Ambos son numéricos y públicos.
5. Copia el App Secret y crea un verify token de 32+ caracteres.
6. Configura el webhook en el panel de Meta:
   - Callback URL: `https://<tu-dominio>/api/whatsapp/webhook`.
   - Verify token: el mismo que guardarás en la app.
   - Suscribe el campo `messages`.
7. Crea y envía a aprobación las plantillas. La sección [Plantillas sugeridas](#8-plantillas-sugeridas) tiene el contenido que la app espera.

### 6.3 Next.js / Vercel

1. Configura las variables de la tabla anterior.
2. Aplica 0003 y vuelve a desplegar la PWA.
3. Entra como **ADMIN** a **Configuración → WhatsApp**.
4. Abre la pestaña **Conexión oficial Meta (Cloud API)**.
5. Completa `phone_number_id`, `waba_id`, teléfono empresarial, `access_token`, `app_secret` y `verify_token`.
   - El botón **Generar** produce un verify token aleatorio.
   - Los secretos no se muestran después de guardar. Para cambiar uno hay que reescribirlo; los campos públicos sí se recuperan.
   - **Guardar y probar** valida el token contra `GET /{phone_number_id}` antes de guardar.
6. Pulsa **Probar conexión guardada** cuando quieras verificar que el token sigue válido.
7. Revisa la URL del webhook, cópiala y verifica que en Meta esté suscrito a `messages`.
8. Sincroniza o crea las plantillas y espera el estado `APPROVED`.
9. Activa **Meta** en el selector de proveedor. El servidor registra el cambio en `audit_logs`.

El token debe ser de un System User, no un token temporal de depuración. Si Meta responde código `190` o HTTP 401, la configuración se marca con el último error y la UI pide corregirla.

## 7. Flujo de envío

1. La PWA consulta `/api/whatsapp/route-info` al abrir el botón de envío: devuelve proveedor activo, ventana de 24 h, plantilla y costo.
2. El job se guarda en IndexedDB con su caso de uso y parámetros de plantilla.
3. El drain envía el job a `/api/whatsapp/dispatch`. Ese endpoint no confía en el navegador: vuelve a consultar `whatsapp_config.mode`.
4. Si el modo es `baileys`, llama al bridge con el token server-side.
5. Si el modo es `meta`, el dispatcher:
   - revisa la ventana usando `contacts.last_inbound_at` y el último mensaje entrante;
   - dentro de la ventana, envía texto/imagen/PDF libre;
   - fuera de la ventana, busca una plantilla `APPROVED` para el caso de uso;
   - si no existe, falla con `META_TEMPLATE_REQUIRED` y no envía;
   - para imagen/PDF sube el archivo a `/{phone_number_id}/media` y envía por `media_id` (no requiere URL pública);
   - si es plantilla con cabecera IMAGE/DOCUMENT, adjunta el `media_id` en la cabecera y los parámetros de cuerpo;
   - guarda el `wamid` en `whatsapp_logs`.
6. El webhook actualiza los estados `sent`, `delivered`, `read` y `failed`. La PWA consulta el log del servidor para reflejar el estado.
7. Los logs de Meta son administrados por el servidor. La copia local se actualiza, pero el navegador no vuelve a escribir la fila remota para no pisar `delivered`/`read`.

Cambiar el modo afecta a los envíos siguientes y a los jobs que sigan en cola. No se borra la sesión de Baileys ni la configuración de Meta.

### 7.1 Ventana de 24 h y casos de uso

| Caso de uso (`purpose`) | Envío típico | Fuera de la ventana |
| --- | --- | --- |
| `ticket_venta` | Imagen del ticket | Plantilla con cabecera IMAGE |
| `pedido_proveedor` | Imagen tipo factura | Plantilla con cabecera IMAGE |
| `cmr_recepcion` | Texto/resumen de recepción | Plantilla de texto sin cabecera |
| `recordatorio_pago` | Texto | Plantilla de texto sin cabecera |
| `otro` | Texto libre o plantilla creada manualmente | Requiere una plantilla asociada |

La app asigna el propósito en los botones de ticket, pedido, CMR y recordatorios. No lo deduce solo del tipo de entidad, porque una venta puede ser un ticket o un recordatorio.

## 8. Plantillas sugeridas

Los nombres y variables están alineados con los parámetros que envían los botones. Puedes ajustar el texto, pero conserva la estructura.

| Nombre | Categoría | Cabecera | Cuerpo sugerido | Variables que envía la app |
| --- | --- | --- | --- | --- |
| `ticket_venta` | `UTILITY` | `IMAGE` | Hola {{1}}, te compartimos tu compra {{2}} por {{3}}. ¡Gracias por preferirnos! | 1: cliente, 2: número de venta, 3: total |
| `pedido_proveedor` | `UTILITY` | `IMAGE` | Hola {{1}}, adjuntamos el pedido {{2}} por {{3}}. Por favor confirma la recepción. Gracias. | 1: proveedor, 2: número de pedido, 3: total |
| `cmr_recepcion` | `UTILITY` | Sin cabecera | Hola {{1}}, confirmamos la recepción {{2}} de la factura {{3}} por {{4}}. Gracias. | 1: proveedor, 2: recepción, 3: factura, 4: total |
| `recordatorio_pago` | `UTILITY` | Sin cabecera | Hola {{1}}, te recordamos el saldo pendiente del documento {{2}} por {{3}}. Gracias. | 1: nombre, 2: documento, 3: saldo |

Notas:

- La app elige la plantilla `APPROVED` más recientemente actualizada para el caso de uso. Asocia solo una plantilla por caso; las demás déjalas sin asociar.
- Ticket y pedido deben tener cabecera `IMAGE`. La app sube la imagen generada en el dispositivo y la coloca como cabecera.
- CMR y recordatorio deben ser de texto sin cabecera. Si usas una plantilla con cabecera IMAGE para un mensaje de texto, el dispatcher la rechaza para no perder contenido.
- Se admite cabecera `TEXT` estática; esta versión no rellena variables en la cabecera de texto.
- Los botones se pueden crear con el JSON de componentes; la app no rellena variables dinámicas de botones.
- Una plantilla rechazada muestra el motivo en la UI y permite editarla y reenviarla. Meta la vuelve a evaluar y el estado pasa a `PENDING`.

### Crear una plantilla desde la UI

1. **Configuración → WhatsApp → Conexión oficial Meta → Plantillas → Nueva**.
2. Elige el caso de uso: la UI rellena una sugerencia editable.
3. Revisa/ajusta cuerpo, variables, cabecera y pie.
4. Pulsa **Solicitar aprobación**. La app crea la plantilla en Meta y la guarda localmente.
5. Usa **Sincronizar** para refrescar `PENDING`, `APPROVED`, `REJECTED`, etc.
6. Si está rechazada, pulsa **Editar y reenviar**, corrige los componentes y guarda.

## 9. Seguridad

- Los tres secretos de Meta se cifran con AES-256-GCM y una IV aleatoria; la clave vive en `ENCRYPTION_KEY`.
- El navegador nunca recibe `access_token`, `app_secret`, `verify_token` ni sus valores cifrados. `GET /api/whatsapp/config` devuelve booleanos (`hasAccessToken`, etc.).
- El webhook valida `X-Hub-Signature-256` con HMAC SHA256 sobre el cuerpo crudo. Una firma inválida devuelve 401; la cabecera `hub.verify_token` se compara en tiempo constante.
- Solo un usuario autenticado con rol `ADMIN` puede leer/guardar configuración, cambiar el modo, gestionar plantillas y testear la conexión. El personal puede enviar.
- El cambio de modo y la configuración se auditan en `audit_logs`. Los envíos generan eventos `WHATSAPP_MESSAGE_SENT` / `WHATSAPP_MESSAGE_FAILED`.
- El webhook usa service_role; no hay sesión de usuario. La seguridad se basa en firma + token de verificación. No requiere CORS.
- El rate limit del webhook es en memoria (600 solicitudes/min por instancia de Vercel). En tráfico alto, reemplázalo por un almacén distribuido.
- No se registran tokens ni firmas en los logs. Un webhook con firma inválida registra un aviso `[whatsapp-webhook] invalid signature` en los logs del servidor.

## 10. Costos y límites de Meta

- Meta cobra por conversación o mensaje entregado; el importe depende de la categoría (Utility, Marketing, Authentication) y del país. Consulta las tarifas vigentes en Meta.
- Los mensajes de servicio dentro de la ventana de 24 h no necesitan plantilla; aun así, revisa la política de precios vigente.
- Los mensajes proactivos requieren plantillas aprobadas. La aprobación puede tardar y puede ser rechazada.
- La verificación del negocio puede ser necesaria para límites, plantillas y calidad del número.
- Esta app no factura ni calcula el importe final; guarda el `message_id` de Meta para trazabilidad y muestra conteos locales por categoría/mes en el dashboard. El `SendWhatsAppButton` muestra la categoría y una nota de costo, no un importe.
- El contador del dashboard se calcula con los logs locales de este dispositivo; no suma envíos de otros dispositivos.

## 11. Probar y cambiar de proveedor

1. En **Configuración → WhatsApp**, abre la pestaña Meta y guarda/testea las credenciales.
2. La pantalla muestra **Proveedor activo** y una franja para activar el modo. Al pulsar aparece la confirmación.
3. La activación se guarda en `whatsapp_config.mode` y se audita.
4. Los jobs en cola se enrutan al proveedor activo en su siguiente intento. No se eliminan al cambiar.
5. Puedes volver a Baileys en cualquier momento; su sesión y configuración se conservan.

Si estás en Meta y un envío falla por token o configuración, la cola lo reintenta; no se envía silenciosamente por Baileys. Corrige la configuración o cambia de modo explícitamente.

## 12. Solución de problemas

| Síntoma | Causa probable | Acción |
| --- | --- | --- |
| “Falta `SUPABASE_SERVICE_ROLE_KEY`” | No está en Vercel/entorno | Agrega la service role como variable server-only y redespliega |
| “Falta `ENCRYPTION_KEY`” | No está o no tiene 32 bytes | Genera `openssl rand -base64 32` y guarda la variable; no la expongas |
| “Meta rechazó el access_token o el phone_number_id” | Token temporal/incorrecto, permisos o phone id erróneo | Revisa System User, permisos y `phone_number_id`; genera un token nuevo |
| Token expiró (código 190/HTTP 401) | Token revocado o vencido | Regenera el token, vuelve a guardar; el último error se muestra en la UI |
| No hay plantilla aprobada | No se creó, sigue `PENDING` o fue rechazada | Sincroniza, revisa el estado y edita/reenvía si está rechazada |
| “La plantilla no tiene cabecera IMAGE” para ticket/pedido | Plantilla creada sin cabecera correcta | Crea/edita la plantilla con cabecera IMAGE y asóciala al caso |
| Webhook 401 | App Secret incorrecto o cuerpo/firma manipulados | Verifica `app_secret`, vuelve a guardar y revisa el cuerpo crudo |
| Webhook 403 en handshake | Verify token distinto al de Meta | Iguala el token en Meta y en la app; guarda y vuelve a verificar |
| No llegan estados de entrega | Webhook no suscrito a `messages` o URL incorrecta | Revisa Callback URL y suscripción en Meta; consulta logs de Vercel |
| El mensaje entra en cola pero falla | Fuera de ventana sin plantilla aprobada, token inválido, número no autorizado | Revisa el error del job, la plantilla y la configuración; reintenta |
| El contador del dashboard no coincide con Meta | El contador es local y solo de este dispositivo | Contrasta con el panel de Meta; no es facturación |
| La plantilla se queda en `PENDING` | Meta aún la evalúa | Sincroniza más tarde; no crees duplicados |
| Varios dispositivos usan proveedores distintos | Un dispositivo no refrescó la configuración | Pulsa **Actualizar**; la cola del servidor usa el modo guardado, no la caché visual |

<a id="verificacion-en-staging"></a>

## 13. Verificación en staging

Antes de producción:

1. Aplica `0003_whatsapp_meta.sql` en un proyecto Supabase de staging.
2. Configura Vercel/staging con `NEXT_PUBLIC_META_WHATSAPP_ENABLED=true`, service role, `ENCRYPTION_KEY` y una URL pública accesible (`NEXT_PUBLIC_APP_URL`).
3. Crea la app/WABA/número de prueba en Meta.
4. Configura un System User con permisos y un token de larga duración.
5. En **Configuración → WhatsApp**, guarda las credenciales y pulsa probar. Confirma que el teléfono y nombre verificados aparecen.
6. Copia la URL del webhook, configúrala en Meta, verifica el handshake y suscribe `messages`.
7. Crea las cuatro plantillas, espera la aprobación y asígnalas a sus casos.
8. Activa Meta.
9. Envía un ticket a un destinatario autorizado de prueba:
   - verifica que la cola se vacía;
   - verifica que `whatsapp_logs` tiene `provider=meta`, `meta_message_id`, plantilla y estado;
   - verifica que el webhook actualiza `sent`/`delivered`/`read`;
   - responde desde el número del destinatario y comprueba que `whatsapp_inbound_messages` y `contacts.last_inbound_at` se actualizan;
   - dentro de la ventana de 24 h, verifica el envío libre; fuera de ella, verifica que se usa la plantilla;
   - sin plantilla aprobada y fuera de ventana, verifica que el botón bloquea y el servidor devuelve `META_TEMPLATE_REQUIRED`.
10. Repite con un pedido (imagen), CMR (texto) y recordatorio. Prueba un error de token revocado y confirma que la UI muestra el error.
11. Revisa `audit_logs` para el cambio de modo y los envíos. Revisa los logs de Vercel para errores de webhook.

En este workspace no se ejecutaron los pasos con Meta real. Las pruebas automáticas (39/39 PWA) mockean Graph API, cifran/descifran secretos, validan HMAC, mapean plantillas y verifican el plan de cabeceras/variables del dispatcher; el bridge conserva sus 8/8 pruebas. El typecheck y el build de Next.js sí se ejecutaron.

### Límites conocidos

- No hay bandeja de conversaciones ni respuestas automatizadas; solo se almacenan entrantes y la ventana de 24 h.
- No se implementa facturación ni conciliación de costos de Meta.
- No se soportan variables dinámicas en cabeceras de texto ni en botones; las plantillas de ticket/pedido usan cabecera de imagen y las de CMR/recordatorio son texto.
- La idempotencia de envíos Meta es limitada: Meta no ofrece una clave de idempotencia de cliente. Si la red falla después de que Meta aceptó un mensaje y antes de recibir el `wamid`, el reintento podría duplicarlo. El dispatcher guarda el `wamid` cuando lo recibe.
- El webhook procesa de forma síncrona (las operaciones son ligeras). Para volúmenes altos, considera una cola o `after()` con almacenamiento durable.
- El rate limit en memoria no coordina instancias serverless.
- La sesión de Baileys y su bridge siguen sujetos a los riesgos de una integración no oficial.
