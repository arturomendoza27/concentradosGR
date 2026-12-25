# WhatsApp: Baileys y Meta Cloud API (TiendaControl / ConcentradosGR)

Módulo de envío por WhatsApp para la PWA con dos proveedores seleccionables:

1. **Baileys** (secciones 3 a 10): vinculación del WhatsApp del negocio como **dispositivo vinculado** por QR, cola offline, microservicio Node.js separado y todos los flujos existentes.
2. **Meta Cloud API oficial** (sección 11): conexión directa a la Graph API desde Next.js, credenciales cifradas, webhook, plantillas aprobadas y ventana de 24 h. Guía detallada: [`WHATSAPP-META.md`](WHATSAPP-META.md).

> La PWA de este repositorio conserva la marca **ConcentradosGR** de la entrega anterior. El módulo de WhatsApp es el que TiendaControl usa y no depende del nombre comercial.

> **Riesgo:** Baileys usa el protocolo no oficial de WhatsApp Web. Puede ser bloqueado o restringido por WhatsApp. Usa una cuenta dedicada al negocio, nunca la personal principal. La alternativa oficial es WhatsApp Business Cloud API, que tiene sus propias reglas, plantillas, costos y verificación.

## 1. Arquitectura

```mermaid
flowchart TB
    subgraph PWA["PWA Next.js (Vercel)"]
        UI["Configuración → WhatsApp<br/>selector Baileys / Meta"]
        BTN["SendWhatsAppButton<br/>route-info"]
        SVC["whatsappService<br/>cola IndexedDB + reintentos"]
        HOOK["useWhatsAppSession<br/>SSE + polling"]
        PROXY["/api/whatsapp/session/*<br/>proxy Baileys"]
        DISPATCH["/api/whatsapp/dispatch<br/>dispatcher server-side"]
        CONFIG["/api/whatsapp/config<br/>config / test / mode"]
        WEBHOOK["/api/whatsapp/webhook<br/>handshake + HMAC"]
        META["metaWhatsAppService<br/>Graph API"]
        TPL["/api/whatsapp/meta/templates"]
        OG["/api/whatsapp/image<br/>ejemplo next/og"]
    end

    subgraph Bridge["wa-bridge (Railway/Render/Fly/VPS)"]
        API["Fastify REST + SSE"]
        BAIL["Baileys v7<br/>makeWASocket"]
        AUTH["auth_info/ (volumen)"]
    end

    subgraph Supabase["Supabase"]
        AUTHDB["Auth + perfiles/roles"]
        CONTACTS["contacts"]
        LOGS["whatsapp_logs"]
        SESS["wa_sessions"]
        CFG["whatsapp_config"]
        TPLDB["whatsapp_templates"]
        INB["whatsapp_inbound_messages"]
    end

    WA["WhatsApp Web"]
    METAWA["WhatsApp Business (Meta)"]

    UI --> SVC
    UI --> HOOK
    UI --> CONFIG
    BTN --> DISPATCH
    HOOK --> PROXY
    SVC -->|"job"| DISPATCH
    DISPATCH -->|"modo baileys"| PROXY
    PROXY -->|"token + auth"| API
    DISPATCH -->|"modo meta"| META
    META --> METAWA
    METAWA -->|"eventos"| WEBHOOK
    WEBHOOK --> LOGS
    WEBHOOK --> INB
    WEBHOOK --> CONTACTS
    CONFIG --> CFG
    TPL --> TPLDB
    TPL --> META
    OG --> AUTHDB
    API --> BAIL --> WA
    BAIL <--> AUTH
    API -->|"service role (solo metadatos)"| SESS
    SVC -.->|"upsert best-effort"| CONTACTS
    SVC -.->|"upsert Baileys"| LOGS
    DISPATCH -->|"log oficial"| LOGS
    DISPATCH --> CFG
    PROXY --> AUTHDB
```

**Por qué el bridge va aparte:** Vercel no mantiene una sesión WebSocket persistente ni un proceso de larga vida; Baileys necesita ambos. El microservicio debe correr en un host con proceso persistente y un volumen para `auth_info/` (Railway, Render, Fly.io o VPS pequeño). Una sola réplica.

**Por qué hay un proxy en Next.js:** el token del bridge es un secreto de servidor y no puede llegar al navegador. La PWA llama a su propio `/api/whatsapp/*`; ese proxy verifica la sesión de Supabase, aplica roles y recién entonces inyecta `WA_BRIDGE_TOKEN` para llamar al bridge. También funciona como punto de salida HTTPS y de streaming SSE.

## 2. Archivos de la entrega

| Capa | Archivos |
| --- | --- |
| Bridge | [`wa-bridge/src/index.ts`](../wa-bridge/src/index.ts), [`baileys.ts`](../wa-bridge/src/baileys.ts), [`routes/session.ts`](../wa-bridge/src/routes/session.ts), [`routes/messages.ts`](../wa-bridge/src/routes/messages.ts), [`Dockerfile`](../wa-bridge/Dockerfile), [`docker-compose.yml`](../wa-bridge/docker-compose.yml), [`README.md`](../wa-bridge/README.md) |
| Proxy / seguridad | [`route.ts`](<../src/app/api/whatsapp/[...path]/route.ts>), [`server-auth.ts`](../src/lib/whatsapp/server-auth.ts) |
| PWA | [`whatsappService.ts`](../src/lib/whatsapp/whatsappService.ts), [`use-whatsapp-session.ts`](../src/lib/whatsapp/use-whatsapp-session.ts), [`api.ts`](../src/lib/whatsapp/api.ts), [`phone.ts`](../src/lib/whatsapp/phone.ts), [`types.ts`](../src/lib/whatsapp/types.ts), [`labels.ts`](../src/lib/whatsapp/labels.ts) |
| Componentes | [`whatsapp-link-modal.tsx`](../src/components/whatsapp/whatsapp-link-modal.tsx), [`send-whatsapp-button.tsx`](../src/components/whatsapp/send-whatsapp-button.tsx), [`whatsapp-queue-runner.tsx`](../src/components/whatsapp/whatsapp-queue-runner.tsx) |
| Página | [`configuracion/whatsapp/page.tsx`](<../src/app/(app)/configuracion/whatsapp/page.tsx>) |
| Imágenes | [`render.ts`](../src/lib/print/render.ts) (Canvas, flujos reales), [`og-preview.tsx`](../src/lib/whatsapp/og-preview.tsx) y [`api/whatsapp/image/route.ts`](../src/app/api/whatsapp/image/route.ts) (ejemplo next/og) |
| Datos Baileys | [`0002_whatsapp.sql`](../supabase/migrations/0002_whatsapp.sql) |
| Meta oficial | [`0003_whatsapp_meta.sql`](../supabase/migrations/0003_whatsapp_meta.sql), [`metaWhatsAppService.ts`](../src/lib/whatsapp/metaWhatsAppService.ts), [`whatsappDispatcher.ts`](../src/lib/whatsapp/whatsappDispatcher.ts), [`meta-settings-panel.tsx`](../src/components/whatsapp/meta-settings-panel.tsx), [`meta-template-manager.tsx`](../src/components/whatsapp/meta-template-manager.tsx), [`WHATSAPP-META.md`](WHATSAPP-META.md) |
| Integraciones | Ticket en [`ticket-modal.tsx`](../src/components/pos/ticket-modal.tsx), pedido en [`order-image-modal.tsx`](../src/components/purchases/order-image-modal.tsx), CMR en [`pedidos/[id]/page.tsx`](<../src/app/(app)/pedidos/[id]/page.tsx>), recordatorios en [`reportes/page.tsx`](<../src/app/(app)/reportes/page.tsx>) |

## 3. Vinculación por QR

```mermaid
sequenceDiagram
    actor D as Dueño
    participant PWA
    participant Proxy as Next proxy
    participant B as wa-bridge
    participant WA as WhatsApp

    D->>PWA: Vincular dispositivo
    PWA->>Proxy: GET /api/whatsapp/session/qr
    Proxy->>B: GET /session/qr + token
    B->>WA: makeWASocket + connect
    WA-->>B: connection.update.qr
    B-->>Proxy: {status:"waiting_qr", qr}
    Proxy-->>PWA: QR (SSE/polling)
    PWA->>PWA: Render con qrcode
    D->>WA: Escanea Dispositivos vinculados
    WA-->>B: connection.update restartRequired / open
    B-->>Proxy: SSE update connected + phoneNumber
    Proxy-->>PWA: "Conectado como +57..."
    Note over B: creds.update -> useMultiFileAuthState(auth_info)
```

1. El admin abre **Configuración → WhatsApp → Vincular dispositivo**.
2. La PWA pide `/session/qr`; el bridge crea un socket Baileys y espera el QR.
3. El QR se publica por SSE y también por polling cada 2,5 s mientras el modal está abierto. El string se dibuja con `qrcode`.
4. Al escanear, WhatsApp cierra con `restartRequired` y Baileys reconecta. El bridge abre la sesión y obtiene número y pushName.
5. `session-meta.json` y la tabla `wa_sessions` guardan número, nombre y fecha de vinculación.
6. El QR rota automáticamente (~20 s) porque Baileys emite uno nuevo. El modal no se recarga.
7. Al cerrar el modal, `/session/pairing/stop` cancela la rotación si aún no hay sesión. Sin ese cierre, el bridge la detiene tras `WA_PAIRING_IDLE_MS` (5 min por defecto).
8. Cerrar sesión (`/session/logout`) limpia `auth_info/`, desvincula el dispositivo y el modal pide un QR nuevo.

La sesión persiste en el volumen. Si el bridge reinicia y `auth_info/` tiene credenciales registradas, reconecta sin QR. Si WhatsApp envía `loggedOut` (p. ej., se quitó el dispositivo desde el teléfono), el bridge limpia las credenciales y pide volver a vincular.

## 4. Envío y cola offline

```mermaid
stateDiagram-v2
    [*] --> queued: usuario encola (texto/imagen/documento)
    queued --> sending: drain con WhatsApp conectado
    sending --> sent: bridge devuelve messageId
    sending --> queued: red/429/no conectado/sesión temporal
    queued --> failed: 4xx no recuperable o 5 intentos
    failed --> queued: Reintentar manual
    sent --> [*]
```

- La cola vive en IndexedDB (`whatsappQueue`), separada del outbox de negocio. Guardar el job y su log es una transacción Dexie.
- **El mensaje se encola antes de intentar enviarlo**; si no hay red, WhatsApp no vinculado o el bridge no está disponible, queda en `queued` con `nextAttemptAt`.
- Un runner global (`WhatsAppQueueRunner`) drena cada 30 s, al recuperar conexión y al montar la app. También se drena al encolar.
- Imágenes y PDFs se convierten a base64 **antes** de encolar. La cola offline limita el medio a 2,5 MB para respetar el límite de funciones de Vercel; el bridge admite hasta 8 MB.
- Cada job se reintenta con backoff (30 s, 1 min, 2 min, 4 min, 8 min + jitter) hasta 5 intentos. Errores de red/servidor cuentan; “no conectado” (409), rate limit (429), auth (401/403) y bridge caído (503) se reprograman sin consumir intentos para no perder mensajes por una configuración temporal.
- El id del job se envía como `messageId` a Baileys. Esto permite que un reintento después de una respuesta perdida conserve el id del mensaje y reduce el riesgo de duplicados.
- Un job atascado en `sending` durante más de 2 minutos se recobra como `queued` al iniciar un drain.
- La cola se procesa mientras la PWA está abierta y en línea. No se implementó Background Sync del service worker ni push; si el usuario cierra la pestaña, se envía cuando vuelva a abrir la app.

### Registro y estados

- Log local `whatsappLogs`: `queued → sent → delivered | failed`. Se actualiza con cada intento.
- `refreshWhatsAppDeliveryStatuses()` consulta `GET /messages/status/:messageId` y pasa los estados `delivered/read/played` a `delivered`; el feed de estados del bridge es en memoria y se pierde al reiniciar.
- Se hace un upsert best-effort a `public.whatsapp_logs` con la sesión de Supabase; si falla la red, el log local permanece y se reintenta en la siguiente actualización. El historial local está siempre disponible.
- La PWA muestra la cola, los fallidos con **Reintentar**, el historial y el estado de entrega en `/configuracion/whatsapp`.

## 5. Contactos y opt-in

- `public.contacts` y la tabla local `contacts`: `phone_e164`, `name`, `type` (`customer`/`supplier`), `whatsapp_opt_in`, timestamps.
- El id del contacto es determinista (`contact_<tipo>_<dígitos>`), lo que hace seguros los upserts desde varios dispositivos.
- Todo número pasa por `normalizePhoneE164()`. Se acepta formato local (hasta 10 dígitos) y se completa con `NEXT_PUBLIC_DEFAULT_COUNTRY_CODE` (por defecto 57); también `+...` y `00...`.
- Para **clientes**, el botón de envío exige el checkbox de autorización antes de encolar. Si el contacto local ya había dado opt-in, se marca automáticamente. Para **proveedores registrados** no se exige el mismo checkbox.
- La verificación de opt-in ocurre en `whatsappService` antes de crear el job. El bridge no consulta `contacts` (no conoce la sesión del usuario); si se va a exponer el proxy a integraciones de terceros o auditorías, conviene añadir una comprobación server-side en el proxy o en un RPC. El espejo a `contacts` se hace al encolar y se reintenta en cada envío.
- El opt-in se puede revocar localmente no enviando más y editando el contacto/registro; falta una pantalla dedicada de edición de contactos en esta entrega.

## 6. Generación de imágenes

- **Flujos reales:** `renderTicketImage()` y `renderOrderImage()` usan Canvas 2D en el dispositivo. La imagen ya está generada antes de encolar, por lo que una venta puede enviarse después sin red. Incluyen logo, negocio, ítems, totales, QR y sello visual.
- **Ejemplo servidor:** `src/lib/whatsapp/og-preview.tsx` usa `ImageResponse` de **`next/og`** (Satori + resvg) y `src/app/api/whatsapp/image/route.ts` expone `POST /api/whatsapp/image` con autenticación. Recibe JSON validado y devuelve un PNG 900×1200. Sirve como base para un envío por URL en línea; el PWA no lo necesita para operar offline.
- **Decisión:** Canvas es la fuente principal porque la aplicación es offline-first; `next/og` es el ejemplo server-side solicitado y una alternativa si en el futuro se prefiere generar la imagen en Vercel cuando hay conexión.

Ver muestra [30-og-ticket.png](../verification/30-og-ticket.png).

## 7. Seguridad

1. **Token del bridge:** `WA_BRIDGE_TOKEN` es obligatorio (mín. 16 caracteres; recomienda 32+ bytes aleatorios). El bridge compara en tiempo constante y no arranca sin él.
2. **Autenticación de usuario:** el proxy de Next.js verifica el access token de Supabase y consulta `profiles.role`; el bridge no se expone directamente al navegador. Si `WA_DEV_ALLOW_UNAUTHENTICATED=true`, se omite Supabase solo para desarrollo local; nunca lo actives en producción.
3. **Roles:** `GET /session/status` y los envíos aceptan personal; `GET /session/qr`, `GET /session/events`, `POST /session/logout` y `POST /session/pairing/stop` son solo `ADMIN`. El bridge recibe `x-wa-actor-id` para rate limiting.
4. **Origin:** el proxy valida `Origin` contra el host/URL pública. El bridge también revisa `Origin` si está presente y aplica CORS solo a orígenes listados. El tráfico servidor-a-servidor no lleva `Origin`.
5. **Credenciales:** `auth_info/` nunca sale del volumen del bridge. No se guarda en Supabase ni en el cliente. El bridge usa la service-role solo para espejar `wa_sessions`.
6. **RLS:** `contacts` y `whatsapp_logs` para el personal; `whatsapp_logs` prohíbe insertar a nombre de otro usuario y solo el dueño lee todo; `wa_sessions` solo la lee el dueño.
7. **Rate limit:** 20 mensajes/min por actor por defecto. Excederlo devuelve `429` con `Retry-After`. La PWA no hace ráfagas: drena secuencialmente.
8. **Medios remotos:** `imageUrl`/`pdfUrl` solo HTTPS, bloqueo de IPs privadas/documentación/reservadas, redirecciones verificadas, allowlist opcional y límite de bytes. La cola de la PWA usa base64.
9. **Idempotencia:** `messageId` por job hacia Baileys; upsert a `whatsapp_logs` por id.
10. **Logs:** Pino en el bridge, redacción de `authorization`; el contenido de mensajes no se registra.

## 8. Despliegue paso a paso

### 8.1 Supabase

1. Aplica la migración:
   ```sql
   -- o desde Supabase CLI
   supabase db push
   ```
   o ejecuta [`0002_whatsapp.sql`](../supabase/migrations/0002_whatsapp.sql) en SQL Editor.
2. Verifica que existen `contacts`, `whatsapp_logs`, `wa_sessions` y sus políticas RLS.
3. Crea los usuarios de Supabase y asigna roles (recordatorio de 0001):
   ```sql
   update public.profiles set role = 'ADMIN' where id = '<uuid-del-dueño>';
   ```

### 8.2 wa-bridge

1. Elige Railway, Render, Fly.io o VPS. Debe ser un proceso persistente con **1 réplica**.
2. Aplica la guía de [wa-bridge/README.md](../wa-bridge/README.md#despliegue). En resumen:
   - Root/context: `wa-bridge/`.
   - Comando de arranque: `node dist/index.js` (la imagen Docker lo hace).
   - Volumen: `/app/auth_info` → `WA_AUTH_DIR=/app/auth_info`.
   - Variables: `WA_BRIDGE_TOKEN`, `PORT`, `WA_LOG_LEVEL`, límites y opcionalmente Supabase service role.
   - Healthcheck: `/health`.
3. Expón el bridge con HTTPS. No hace falta abrirlo a navegadores porque la PWA lo llama a través del proxy.
4. Comprueba:
   ```bash
   curl https://tu-bridge/health
   curl -H "Authorization: Bearer $TOKEN" https://tu-bridge/session/status
   ```

### 8.3 Vercel / PWA

```env
NEXT_PUBLIC_APP_URL=https://tu-dominio
NEXT_PUBLIC_WHATSAPP_ENABLED=true
NEXT_PUBLIC_DEFAULT_COUNTRY_CODE=57
WA_BRIDGE_URL=https://tu-bridge
WA_BRIDGE_TOKEN=<el mismo token>
# WA_DEV_ALLOW_UNAUTHENTICATED no debe estar en producción
```

- `NEXT_PUBLIC_WHATSAPP_ENABLED` se inyecta en build: después de cambiarla, vuelve a desplegar.
- Sin `WA_BRIDGE_URL`/`WA_BRIDGE_TOKEN` la PWA muestra “no configurado”; no bloquea el POS ni los enlaces manuales `wa.me`.
- `WA_BRIDGE_TOKEN` no debe estar en variables `NEXT_PUBLIC_*`.
- Prueba de punta a punta:
  1. Entra como dueño a Configuración → WhatsApp.
  2. Pulsa **Vincular dispositivo** y escanea el QR.
  3. Verifica “Conectado como +57…” y el indicador “Tiempo real activo”.
  4. Envía un ticket/recordatorio de prueba y observa el estado en la cola.

### 8.4 SSE y Vercel

El bridge emite SSE en `/session/events`; la PWA lo consume a través del proxy de Next.js. Las funciones de Vercel tienen duración máxima, por lo que el hook:

- reconecta el SSE con backoff si se corta;
- hace polling de `/session/status` cada 15 s;
- mientras está vinculando, consulta `/session/qr` cada 2,5 s.

Así el QR y el estado siguen funcionando aunque el hosting corte el stream. Para volúmenes altos o multiusuario, la evolución natural es que la PWA consuma SSE directo del bridge con un **token de streaming de corta vida** emitido por el proxy, en vez de mantener el stream a través de Vercel.

### 8.5 Pruebas locales sin Supabase

```env
# .env.local de la PWA (solo local)
NEXT_PUBLIC_WHATSAPP_ENABLED=true
WA_BRIDGE_URL=http://127.0.0.1:8787
WA_BRIDGE_TOKEN=<token-de-prueba>
WA_DEV_ALLOW_UNAUTHENTICATED=true
```

```bash
cd wa-bridge
cp .env.example .env
npm install
npm run dev
# en otra terminal, en la raíz
pnpm build && pnpm start
```

Con esa bandera el proxy omite Supabase y usa un actor de desarrollo con rol `ADMIN`. **Nunca** la uses en producción.

## 9. Guía de uso (dueño)

### Vincular

1. En el teléfono del negocio abre WhatsApp, entra a **Ajustes → Dispositivos vinculados → Vincular un dispositivo**.
2. En la PWA entra a **Configuración → WhatsApp → Vincular dispositivo**.
3. Apunta la cámara al QR. El código se renueva solo; no cierres la ventana hasta ver “Conectado como +57…”.
4. La sesión queda guardada. Si el bridge reinicia, reconecta sin escanear.
5. Si la cuenta es la principal, considera moverla a una cuenta dedicada. Puedes revocar el dispositivo desde el teléfono en cualquier momento.

### Enviar un ticket

1. Cobra una venta en el POS.
2. En el ticket pulsa **Enviar ticket por WhatsApp**.
3. Confirma el número, marca el opt-in del cliente si corresponde y pulsa **Encolar envío**.
4. Si hay conexión y el WhatsApp está vinculado, sale en segundos. Si no, queda en la cola y se reintenta. El botón **Compartir manual** sigue disponible como respaldo.
5. El cliente debe haber autorizado recibir mensajes por WhatsApp (opt-in). Se guarda en el contacto local y se espeja a Supabase.

### Enviar un pedido

1. Abre el pedido, pulsa **Compartir pedido** y luego **Enviar pedido por WhatsApp**.
2. La imagen tipo factura se genera en el dispositivo con logo, ítems, totales y QR.
3. El número y nombre se precargan del proveedor. No se exige opt-in para proveedores registrados.

### Notificar una recepción CMR

1. Registra la recepción.
2. En la tarjeta de la recepción pulsa **Enviar resumen por WhatsApp**.
3. Se encola un resumen con número, factura y valor al proveedor.

### Recordatorios de pago

- **Cuentas por pagar (admin):** botón **Recordar** junto al pago; envía el saldo de la factura al proveedor.
- **Cuentas por cobrar:** botón **Recordar**; el cliente debe tener opt-in para encolar el recordatorio.

### Ver la cola, reintentar o quitar

En **Configuración → WhatsApp**:

- **Procesar cola:** fuerza un intento con todos los jobs pendientes (incluidos los que están en backoff).
- **Reintentar:** en un job en cola o fallido, lo reprograma de inmediato.
- **Quitar:** elimina el job local; el historial de envío permanece.
- **Consultar entregas:** actualiza `sent → delivered` con el estado que reporta Baileys.
- **Cerrar sesión y desvincular:** limpia las credenciales del bridge y solicita un QR nuevo.

### Revocar desde el teléfono

WhatsApp → Ajustes → Dispositivos vinculados → selecciona el dispositivo → **Cerrar sesión**. En la PWA aparecerá “Sesión cerrada”; vuelve a vincular si lo necesitas. El bridge limpia las credenciales locales al detectar `loggedOut`.

## 10. Advertencias legales y de riesgo

- Integración **no oficial** con WhatsApp Web; no está respaldada por WhatsApp/Meta.
- Las automatizaciones no autorizadas pueden causar restricciones temporales o bloqueo permanente.
- Usa una cuenta **dedicada al negocio**, con teléfono accesible para confirmaciones/revinculación.
- Solo envía a personas que hayan dado **opt-in** o proveedores con relación existente. Prohibido el envío masivo o spam.
- El límite operativo del bridge es de **20 mensajes por minuto por actor**; aun así, WhatsApp puede limitar cuentas nuevas o con comportamiento sospechoso. Añade pausas humanas y evita campañas.
- No compartas el token ni el volumen `auth_info/`. Si expones el bridge directamente, protege el token y configura CORS/orígenes; lo ideal es mantenerlo detrás del proxy.
- El bridge no almacena la cola de la PWA. Si el proceso se reinicia, la vinculación sigue (volumen), pero los jobs pendientes viven en IndexedDB del dispositivo y se envían cuando la PWA se abre.
- La verificación de opt-in de clientes es una regla de negocio de la PWA; si se conectan otros clientes/API a estos endpoints, hay que replicar la validación server-side.
- En Baileys no se implementó recepción de mensajes. En Meta, el webhook guarda los entrantes y actualiza la ventana de 24 h, pero no existe una bandeja de conversaciones.

## 11. Proveedor oficial Meta Cloud API (implementado)

La PWA ya incluye el proveedor oficial como modo alternativo. No se eliminó Baileys: el dueño elige uno de los dos en **Configuración → WhatsApp** y la cola sigue siendo la misma.

Implementado en esta entrega:

- `whatsapp_config.mode` con `baileys`/`meta` y selector en la UI.
- Configuración cifrada de `access_token`, `app_secret` y `verify_token`; `GET /api/whatsapp/config` no devuelve secretos.
- Envío directo a Graph API (texto, imagen y PDF; medios por `media_id`, sin URLs públicas).
- Webhook `/api/whatsapp/webhook` con handshake, firma HMAC, estados y mensajes entrantes para la ventana de 24 h.
- Dispatcher server-side que decide proveedor según el modo y no hace fallback silencioso.
- Plantillas: sincronización, creación, asociación por caso de uso y edición/reenvío de rechazadas.
- Logs con `provider`, `meta_message_id`, plantilla y `delivery_status`; auditoría de configuración/modos/envíos.
- Contador mensual de envíos en el dashboard (local del dispositivo).
- Guía detallada, pasos de Meta, variables, plantillas sugeridas, costos y staging: [`WHATSAPP-META.md`](WHATSAPP-META.md).

Pendiente para producción (no es código faltante, es puesta en marcha):

- Crear app/WABA/número y verificación de negocio en Meta.
- Configurar webhook público de staging y aprobar las cuatro plantillas.
- Probar con Meta real: token, entrega/lectura, ventana 24 h, plantilla, inbound y errores.
- Opcional: bandeja de conversaciones y respuestas; facturación/conciliación de costos; almacén distribuido para rate limit; idempotencia de envíos si el volumen lo exige.

La API oficial no usa QR, no depende del bridge y cobra según categoría/país. Los mensajes proactivos fuera de la ventana requieren plantilla aprobada. La guía de Meta incluye el [diagrama de ambos modos](WHATSAPP-META.md#2-arquitectura), la [tabla de plantillas](WHATSAPP-META.md#8-plantillas-sugeridas) y la [verificación en staging](WHATSAPP-META.md#verificacion-en-staging).

## 12. Verificación realizada

- `wa-bridge`: 8/8 tests (phone, rate-limit, media), typecheck y build.
- Arranque real del bridge: `/health`, `/session/status` con token, rechazo sin token, generación real de QR de Baileys (payload de 277 caracteres), endpoint de cancelación de vinculación, `logout` con QR activo (estado `disconnected`), rate limit 20→429 y validación de envío.
- PWA: 39/39 tests (E.164, cifrado AES-256-GCM, firma HMAC, Graph API mockeada, mapeo de plantillas y plan de cabeceras/variables del dispatcher), typecheck y build de producción (incluye `/api/whatsapp/[...path]`, `/api/whatsapp/image`, configuración/plantillas/webhook/dispatch de Meta y `/configuracion/whatsapp`).
- Chrome real con bridge local y `WA_DEV_ALLOW_UNAUTHENTICATED`:
  - página de configuración con estado “No vinculado” y “Tiempo real activo”;
  - modal de vinculación con QR 280×280;
  - ruta `next/og` devolviendo un PNG de 64.610 bytes;
  - botón reutilizable desde Cuentas por cobrar (recordatorio a cliente) con opt-in, cola local y pantalla de cola;
  - cero errores de página.
- No se escaneó un QR con una cuenta real ni se envió un mensaje real a un tercero. Por eso no se verificó en vivo la entrega, el estado `delivered` desde Baileys ni la desvinculación desde el teléfono. Eso requiere una cuenta de prueba y un staging.
- El proveedor Meta se verificó con pruebas unitarias/mocks (Graph API, cifrado, HMAC, plantillas), no contra una WABA real. No se creó app/número, no se registró webhook en Meta, no se aprobaron plantillas ni se envió un mensaje real. Ese es el [checklist de staging](WHATSAPP-META.md#verificacion-en-staging).
- La imagen Docker no se construyó en este entorno (Docker no disponible). El `npm run build` del bridge, el Dockerfile y el compose se revisaron; construye la imagen en el host de destino antes de desplegar.
- Las migraciones `0002_whatsapp.sql` y `0003_whatsapp_meta.sql`, el proxy con Supabase real y las políticas RLS de las tablas nuevas no se ejecutaron en este entorno.

Capturas: [26-whatsapp-qr.png](../verification/26-whatsapp-qr.png), [28-whatsapp-send-modal.png](../verification/28-whatsapp-send-modal.png), [29-whatsapp-queue.png](../verification/29-whatsapp-queue.png), [30-og-ticket.png](../verification/30-og-ticket.png). Para Meta se validó la UI en Chrome con la API de configuración/plantillas simulada (modo Meta activo, credenciales de ejemplo y plantillas aprobada/rechazada): [32-whatsapp-meta.png](../verification/32-whatsapp-meta.png), [33-whatsapp-meta-templates.png](../verification/33-whatsapp-meta-templates.png) y el contador del dashboard en [34-whatsapp-usage.png](../verification/34-whatsapp-usage.png). Esa prueba valida render/interacción, no la conexión real con Meta.

## 13. Solución de problemas

| Síntoma | Causa probable | Acción |
| --- | --- | --- |
| “El puente de WhatsApp no está configurado” | Falta `WA_BRIDGE_URL`/`WA_BRIDGE_TOKEN` en Vercel o en `.env.local`, o no se re-desplegó | Configura las server env y vuelve a desplegar |
| “Supabase Auth no está configurado” | Modo demo sin Supabase y sin `WA_DEV_ALLOW_UNAUTHENTICATED` | Usa Supabase en staging; la bandera es solo local |
| QR no aparece | Bridge caído, red bloqueada, `loginFailure`, QR expirado | Revisa logs del bridge, `/health` y el estado. Aumenta `WA_LOG_LEVEL` solo en diagnóstico |
| Sesión se cae a cada rato | Volumen no persistente, bridge replicado, otra instancia usando el mismo `auth_info` | Usa un único volumen y una réplica; no compartas `auth_info/` |
| “Sesión cerrada” | `loggedOut` (expulsado desde el teléfono o bloqueo) | Vuelve a vincular con QR; revisa la cuenta en WhatsApp |
| Cola no se envía | PWA cerrada, sin red, WhatsApp no conectado o bridge caído | Abre la PWA con red; pulsa **Procesar cola**; revisa la sesión |
| 429 / mensajes lentos | Rate limit local/WhatsApp | Espera; el backoff reprograma. No aumentes el límite sin analizar el riesgo de bloqueo |
| `WA_BRIDGE_TOKEN` inválido | Token distinto entre Vercel y el bridge | Iguala ambos valores y reinicia el bridge |
| Medios fallan | > 2,5 MB en la cola de la PWA / > 8 MB en el bridge / URL no HTTPS o privada | Reduce el archivo o usa una URL pública HTTPS |
| Meta: falta service role o encryption key | Variables de servidor ausentes | Configura `SUPABASE_SERVICE_ROLE_KEY` y `ENCRYPTION_KEY`; nunca con prefijo `NEXT_PUBLIC_` |
| Meta: token rechazado (190/401) | Token revocado, temporal o sin permisos | Genera un token de System User con permisos de WhatsApp y vuelve a guardar/probar |
| Meta: “No hay plantilla aprobada” | Plantilla no creada, pendiente o rechazada; ventana de 24 h cerrada | Sincroniza, espera aprobación o edita/reenvía; solo entonces se desbloquea el envío proactivo |
| Meta: webhook 401/403 | App Secret o verify token no coinciden | Iguala los valores, guarda y vuelve a verificar el webhook en Meta |
| Meta: no llegan estados | Webhook no suscrito a `messages` o URL incorrecta | Revisa Callback URL, verify token y suscripción en Meta; mira logs de Vercel |
| `next/og` falla | Fuente/entorno no disponible | El flujo real no depende de la ruta OG; revisa logs de Vercel |
