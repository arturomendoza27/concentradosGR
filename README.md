# ConcentradosGR

**PWA offline-first para tiendas agropecuarias que venden por bulto y a granel.** POS, inventario dual con kardex, pedidos a proveedores con imagen para WhatsApp, recepción CMR con pesos reales, OCR de facturas con revisión humana, caja, cartera, reportes y **WhatsApp con dos proveedores**: dispositivo vinculado por QR (Baileys) o la **WhatsApp Business Cloud API oficial de Meta**, con cola offline.

> Nombre provisional. La marca se mantiene por continuidad con el negocio; si el negocio crece a otros rubros, una alternativa más neutra sería **Báscula POS**. La integración de WhatsApp de este repositorio se documenta también como módulo de **TiendaControl**.

![Panel de inicio](verification/02-dashboard.png)

## Lo que ya funciona

- **POS offline real**: carrito mixto bulto + granel del mismo producto, apertura explícita de bultos, pagos efectivo/transferencia/mixto/crédito, ticket gráfico y compartir por WhatsApp.
- **Inventario dual**: bultos cerrados con peso real por lote y granel en unidad base. El stock total siempre se deriva de los lotes y del kardex.
- **Kardex contable**: costo promedio ponderado, movimientos `RECEPCION`, `VENTA_BULTO`, `VENTA_GRANEL`, `APERTURA_BULTO`, ajustes y `MERMA_GRANEL`, con saldos de bultos y granel después de cada movimiento.
- **Pedidos a proveedores**: borrador → enviado → parcial → recibido → cerrado; imagen tipo factura generada en el dispositivo con logo, ítems, totales y QR para WhatsApp.
- **CMR**: cantidades realmente recibidas, faltantes, bultos dañados convertidos a granel, pesos variables, productos no pedidos, factura y cuenta por pagar.
- **OCR**: imagen o PDF → propuesta de proveedor, fechas, ítems y totales → **revisión humana obligatoria** → confirmación con kardex y cuenta por pagar.
- **Caja**: apertura, ingresos, egresos, cierre con efectivo contado, diferencia y auditoría.
- **Reportes**: utilidad separando bultos y granel, ventas, inventario valorizado, cuentas por cobrar, cuentas por pagar, aperturas y mermas, con exportación CSV.
- **PWA**: manifest, service worker (Serwist/Workbox), instalación, precache de rutas, fallback offline y funcionamiento del POS sin red.
- **WhatsApp con proveedor seleccionable**: Baileys (dispositivo vinculado por QR, no oficial) o Meta Cloud API (oficial, con webhook, plantillas aprobadas y ventana de 24 h). Ambos usan la misma cola offline, logs, opt-in de clientes y botones de ticket, pedido, CMR y recordatorio. Sin proveedores activos siguen disponibles los enlaces `wa.me` manuales.
- **Roles**: dueño, cajero y bodega, con permisos de interfaz y RLS/trigger SQL incluidos para Supabase.

![POS con carrito](verification/04-pos-cart.png)

## Uso diario en la tienda

1. **Abre la caja** con el efectivo inicial (Ajustes no es necesario; desde Caja o desde el mismo POS).
2. **Vende** en POS: busca o escanea, elige presentación (bulto o granel), cobra y comparte el ticket. Si el granel no alcanza, confirma la apertura del bulto propuesto.
3. **Pide y recibe**: crea el pedido, envíalo por WhatsApp; cuando llegue la mercancía registra la CMR con cantidades y pesos reales, dañados y productos no pedidos.
4. **Digitaliza facturas** en Facturas OCR, corrige la propuesta y confirma. La factura queda como cuenta por pagar.
5. **Cierra la caja** contando el efectivo. Si hay diferencia, escribe el motivo.
6. **Revisa** Reportes: utilidad por presentación, inventario valorizado, cartera y auditoría. Exporta a CSV cuando lo necesites.
7. Al final del día, asegúrate de que el indicador de sincronización esté al día o de que los cambios estén en la cola local.
8. Si usas WhatsApp, revisa **Configuración → WhatsApp** para elegir el proveedor activo, confirmar la sesión o la conexión oficial y revisar la cola de envíos.

La app avisa si estás sin conexión; puedes seguir vendiendo, recibiendo y cerrando caja. La sincronización se reintenta al volver la red.

Si WhatsApp está habilitado, el dueño elige entre Baileys y Meta Cloud API en **Configuración → WhatsApp**; los envíos quedan en una cola local y se reintentan. [Guía de Baileys y Meta](docs/WHATSAPP.md) · [Guía paso a paso de Meta Cloud API](docs/WHATSAPP-META.md).

## Inicio rápido

Requisitos: **Node.js 20+** (probado con Node 26), **pnpm 11** (el proyecto fija `packageManager: pnpm@11.28.5`). Chrome/Edge actualizado para las funciones de cámara, Web Share y PWA.

```bash
pnpm install
pnpm dev
```

Abre <http://localhost:3000>. Si no hay variables de Supabase configuradas, la app entra en **modo local** y carga automáticamente datos de demostración. Elige un perfil en la pantalla de acceso:

| Perfil | Uso |
| --- | --- |
| Dueño / Administrador | Todo el sistema, incluyendo precios, reportes de utilidad y ajustes |
| Cajero | POS, caja y reportes de ventas/cartera |
| Bodega | Inventario, pedidos, recepción CMR, OCR y auditoría |

No hay contraseña en modo demo: es un entorno local de evaluación. Para producción se usa Supabase Auth y RLS.

```powershell
# PowerShell
Copy-Item .env.example .env.local

# macOS / Linux
cp .env.example .env.local
```

`NEXT_PUBLIC_DEMO_DATA` se puede omitir: si Supabase está configurado, los datos demo se desactivan automáticamente para no mezclar catálogos de ejemplo con la tienda real.

### Producción

```bash
pnpm build
pnpm start
```

El build genera `public/sw.js` con el precache de la aplicación.

### Pruebas

```bash
pnpm test        # Vitest: dominio, kardex, CMR, caja, seed, OCR, E.164, Graph API/plantillas Meta y dispatcher
pnpm typecheck   # TypeScript estricto

# bridge de WhatsApp (paquete npm separado)
cd wa-bridge
npm test
npm run typecheck
npm run build
```

Resultado verificado en este workspace: **39/39 pruebas de la PWA** (incluye cifrado, firma de webhook, Graph API con mocks, mapeo de plantillas y plan de plantillas del dispatcher), **8/8 pruebas del bridge**, typecheck y build de producción correctos. Los flujos visuales se prueban en Chrome real (login demo, venta mixta, ticket, imagen de pedido, kardex, POS sin conexión y configuración de WhatsApp). La conexión de Meta con credenciales reales queda pendiente de staging: no se envió un mensaje real a Meta.

Para repetir la verificación de navegador:

```bash
# Terminal 1: build de producción en el puerto 3100
pnpm build
pnpm exec next start -p 3100

# Terminal 2 · PowerShell (requiere Google Chrome; ajusta CHROME_PATH si hace falta)
$env:CHROME_PATH = "C:\Program Files\Google\Chrome\Application\chrome.exe"
$env:VERIFY_BASE_URL = "http://localhost:3100"
pnpm verify:browser
pnpm verify:mobile   # viewport 390x844, carrito como hoja inferior
pnpm verify:extra    # nuevo pedido, formulario de producto y CMR
# requiere build con NEXT_PUBLIC_WHATSAPP_ENABLED=true y el bridge local:
# pnpm verify:whatsapp
```

Las capturas quedan en `verification/`. La verificación de navegador no sustituye una prueba con credenciales reales de Supabase/OpenAI/WhatsApp; ver *Estado de verificación y límites*.

## Configuración

Copia `.env.example` y completa solo lo que uses:

| Variable | Obligatoria | Uso |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | No | URL pública para metadatos y enlaces |
| `NEXT_PUBLIC_SUPABASE_URL` | Para sincronizar | URL del proyecto Supabase |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Para sincronizar | Clave anon (la seguridad real está en RLS) |
| `OPENAI_API_KEY` | Para OCR remoto | Se usa solo en el servidor, nunca llega al navegador |
| `OPENAI_OCR_MODEL` | No | Modelo de visión; por defecto `gpt-4.1-mini` |
| `NEXT_PUBLIC_DEMO_DATA` | No | `true` fuerza demo local; `false` la desactiva. Si se omite, se activa solo cuando no hay Supabase |
| `NEXT_PUBLIC_WHATSAPP_ENABLED` | No | Habilita el proveedor Baileys; debe ser `true` y recompilar |
| `NEXT_PUBLIC_META_WHATSAPP_ENABLED` | No | Habilita el proveedor Meta Cloud API; debe ser `true` y recompilar |
| `NEXT_PUBLIC_DEFAULT_COUNTRY_CODE` | No | Indicativo por defecto para números locales; `57` por defecto |
| `WA_BRIDGE_URL` | Para Baileys | URL HTTPS del microservicio `wa-bridge`; solo la usa el servidor Next.js |
| `WA_BRIDGE_TOKEN` | Para Baileys | Mismo secreto que usa el bridge. **Nunca** debe llevar prefijo `NEXT_PUBLIC_` |
| `WA_DEV_ALLOW_UNAUTHENTICATED` | Solo local | Permite usar las rutas de WhatsApp sin Supabase para pruebas; jamás en producción |
| `META_GRAPH_VERSION` | Para Meta | Versión de Graph API; por defecto `v27.0` (verificada como última estable al implementar) |
| `META_GRAPH_BASE_URL` | Solo pruebas | Permite apuntar a un mock de Graph API; en producción se omite |
| `SUPABASE_SERVICE_ROLE_KEY` | Para Meta | **Solo servidor Next.js**: lee/escribe `whatsapp_config`, credenciales cifradas, plantillas, webhook y logs. Nunca en variables `NEXT_PUBLIC_` |
| `ENCRYPTION_KEY` | Para Meta | Clave de 32 bytes en base64 o 64 hex para AES-256-GCM de los secretos de Meta. Genera con `openssl rand -base64 32` |

`SUPABASE_SERVICE_ROLE_KEY` sigue siendo opcional para una instalación 100 % Baileys sin Meta; en ese caso no se lee `whatsapp_config` y la cola usa el puente. Para Meta es obligatoria. El [README del bridge](wa-bridge/README.md) tiene las variables propias de ese servicio.

### OCR

- **Con `OPENAI_API_KEY`**: `POST /api/ocr` envía la imagen/PDF al proveedor configurado, con salida JSON estricta, y devuelve una propuesta. Límite actual de la función: 4 MB y `maxDuration = 60`. El archivo no se guarda en el proveedor (`store: false`).
- **Sin clave**: para imágenes, el navegador usa Tesseract.js como respaldo local (requiere descargar el modelo `spa` la primera vez; después queda en caché). Para PDF se requiere OCR remoto o captura manual.
- **Siempre**: el resultado se muestra en un formulario editable. Nada se registra hasta pulsar *Confirmar y registrar factura*.

### Supabase

1. Crea un proyecto.
2. Ejecuta `supabase/migrations/0001_init.sql`, `0002_whatsapp.sql` y `0003_whatsapp_meta.sql` en el SQL Editor (o con Supabase CLI).
3. Crea el primer usuario en Authentication. El trigger lo registra como `CASHIER`.
4. Promuévelo a dueño:
   ```sql
   update public.profiles set role = 'ADMIN' where id = '<uuid-del-usuario>';
   ```
5. Configura `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
6. Verifica que el bucket privado `invoices` exista; la migración lo crea con límites de 10 MB y tipos permitidos.

En Vercel, las variables `NEXT_PUBLIC_*` se inyectan en build; cámbialas y vuelve a desplegar si cambian.

### WhatsApp: Baileys y Meta Cloud API

**Configuración → WhatsApp** permite elegir un solo proveedor activo:

1. **Conexión por QR (Baileys)**: el dueño escanea el WhatsApp del negocio. Es la integración no oficial ya existente y se mantiene intacta. Se habilita con `NEXT_PUBLIC_WHATSAPP_ENABLED=true`.
2. **Conexión oficial Meta (Cloud API)**: la PWA llama a la Graph API desde Route Handlers de Next.js, sin `wa-bridge`, con credenciales cifradas, webhook firmado y plantillas aprobadas. Se habilita con `NEXT_PUBLIC_META_WHATSAPP_ENABLED=true`.

Los enlaces manuales `wa.me` y Web Share siguen como respaldo. Sin flags activas, el módulo no aparece. La configuración y la cola local se conservan al cambiar de proveedor.

```mermaid
flowchart LR
    PWA["PWA: cola IndexedDB"] -->|"Supabase Bearer"| DISPATCH["/api/whatsapp/dispatch<br/>dispatcher server-side"]
    PWA --> HOOK["useWhatsAppSession / QR"]
    HOOK --> PROXY["/api/whatsapp/session/*"]
    DISPATCH -->|"modo baileys"| BRIDGE["wa-bridge<br/>Fastify + Baileys"]
    BRIDGE <--> VOL["volumen auth_info"]
    BRIDGE --> WA["WhatsApp Web"]
    DISPATCH -->|"modo meta"| GRAPH["Meta Graph API<br/>mensajes + media"]
    GRAPH <--> META["WhatsApp Business"]
    META -->|"mensajes y estados"| WEBHOOK["/api/whatsapp/webhook<br/>firma X-Hub-Signature-256"]
    WEBHOOK --> DB[("Supabase: whatsapp_config, whatsapp_templates,<br/>whatsapp_logs, whatsapp_inbound_messages")]
    DISPATCH --> DB
    CONFIG["/configuracion/whatsapp"] --> DB
```

#### Baileys por QR

1. Sigue [wa-bridge/README.md](wa-bridge/README.md) y despliega el microservicio con volumen persistente (no forma parte del workspace pnpm). Define `WA_BRIDGE_TOKEN`.
2. Aplica `supabase/migrations/0002_whatsapp.sql`.
3. En Vercel añade `WA_BRIDGE_URL`, `WA_BRIDGE_TOKEN` y `NEXT_PUBLIC_WHATSAPP_ENABLED=true`; vuelve a desplegar.
4. Entra como dueño a **Configuración → WhatsApp → Conexión por QR → Vincular dispositivo** y escanea el QR.

> Es una conexión **no oficial** al protocolo de WhatsApp Web. Lee las [advertencias](docs/WHATSAPP.md#10-advertencias-legales-y-de-riesgo) y usa una cuenta dedicada al negocio.

#### Meta Cloud API oficial

1. Aplica `supabase/migrations/0003_whatsapp_meta.sql`.
2. En Vercel configura `NEXT_PUBLIC_META_WHATSAPP_ENABLED=true`, `SUPABASE_SERVICE_ROLE_KEY`, `ENCRYPTION_KEY` y `META_GRAPH_VERSION` (por defecto `v27.0`). La guía de variables está en [docs/WHATSAPP-META.md](docs/WHATSAPP-META.md).
3. Crea la app/WABA, registra el número, genera el token de System User y el App Secret; configura el webhook `/api/whatsapp/webhook` con el verify token.
4. Desde **Configuración → WhatsApp → Conexión oficial Meta**, guarda `phone_number_id`, `waba_id`, access token, App Secret, verify token y teléfono empresarial. El servidor prueba el token antes de guardar.
5. Sincroniza/crea las plantillas de ticket, pedido, CMR y recordatorio; espera la aprobación y asócialas a cada caso de uso.
6. Activa el modo Meta. Fuera de la ventana de 24 h la app usa la plantilla aprobada; dentro, puede enviar texto/imagen/documento libre.

Qué incluye el proveedor oficial:

- Configuración singleton en `whatsapp_config` con secretos cifrados AES-256-GCM; el frontend solo recibe campos públicos y booleanos de configuración.
- Webhook `GET` (handshake) y `POST` con verificación HMAC, rate limit, estados `sent/delivered/read/failed` y registro de mensajes entrantes para la ventana de 24 h.
- Envío de texto, imagen y PDF; las imágenes/PDF se suben a Meta (`/{phone_number_id}/media`) y se envían por `media_id`, sin exponer URLs públicas.
- Gestor de plantillas: sincronización, creación, asignación por caso de uso y edición/reenvío de plantillas rechazadas.
- Dispatcher `whatsappDispatcher.ts` que decide entre Baileys y Meta según `whatsapp_config.mode` en cada intento; la cola conserva jobs y no hace fallback silencioso ante un error de Meta.
- Logs con `provider`, `meta_message_id`, plantilla y `delivery_status`; auditoría de configuración/cambios de modo/envíos; contador mensual de envíos en el dashboard.
- Botón de envío que consulta `/api/whatsapp/route-info` y muestra proveedor, texto libre/plantilla, motivo de bloqueo y nota de costo.

El uso de Meta implica costos por conversación/mensaje según categoría y país, aprobación de plantillas, ventana de 24 h y posible verificación del negocio. La guía completa, pasos del panel de Meta, plantillas sugeridas y solución de problemas está en [docs/WHATSAPP-META.md](docs/WHATSAPP-META.md). El detalle de Baileys, cola, riesgos y operación está en [docs/WHATSAPP.md](docs/WHATSAPP.md).

## Arquitectura en una vista

```mermaid
flowchart LR
    subgraph Device["Dispositivo (Android / iOS / tablet / PC)"]
        UI["Next.js App Router<br/>React + Tailwind + componentes shadcn-style"]
        Store["Zustand<br/>sesión, negocio, UI"]
        Domain["Dominio contable<br/>TypeScript puro + transacciones"]
        DB["IndexedDB / Dexie<br/>fuente de verdad local"]
        Outbox["Outbox ordenada<br/>idempotencia por UUID"]
        Print["Canvas + QR<br/>tickets, pedidos, imagen"]
        SW["Service Worker<br/>Serwist / Workbox"]
    end

    subgraph Cloud["Vercel"]
        Next["Next.js SSR/estático"]
        OCR["/api/ocr<br/>OCR remoto"]
    end

    subgraph Backend["Supabase"]
        Auth["Auth"]
        PG["Postgres + RLS<br/>ledger, catálogo, caja"]
        Trigger["Trigger kardex<br/>stock + costo promedio"]
        Storage["Storage<br/>facturas originales"]
    end

    UI --> Domain --> DB
    Domain --> Outbox
    UI --> Print
    UI <--> SW
    SW -.-> Next
    UI --> OCR -.-> OpenAI["Proveedor OCR"]
    Outbox -->|"REST / PostgREST<br/>upsert idempotente"| PG
    PG --> Trigger
    PG -->|"snapshot / pull"| DB
    UI --> Auth --> PG
    OCR --> Storage
```

Documentos detallados:

- [Arquitectura, sincronización, despliegue, roadmap y preguntas abiertas](docs/ARQUITECTURA.md)
- [Modelo de datos y relación con la adenda bulto/granel](docs/MODELO-DATOS.md)
- [Matriz de aceptación y evidencia de pruebas](docs/ACEPTACION.md)
- [WhatsApp Baileys y Meta Cloud API: arquitectura, cola, despliegue y riesgos](docs/WHATSAPP.md)
- [Guía paso a paso de Meta Cloud API: WABA, webhook, plantillas, costos y pruebas](docs/WHATSAPP-META.md)
- [README del microservicio wa-bridge](wa-bridge/README.md)
- [Esquema SQL/RLS/trigger](supabase/migrations/0001_init.sql), [migración WhatsApp](supabase/migrations/0002_whatsapp.sql) y [migración Meta](supabase/migrations/0003_whatsapp_meta.sql)

## Estructura del proyecto

```text
src/
  app/
    (app)/                  # área autenticada y shell de navegación
      page.tsx              # dashboard
      pos/page.tsx          # POS a pantalla completa
      inventario/           # catálogo, ficha, lotes, kardex
      pedidos/              # lista, nuevo, detalle + imagen WhatsApp
      recepcion/            # CMR por pedido
      ocr/                  # revisión humana de facturas
      caja/                 # turnos, movimientos, cierres
      reportes/             # utilidad, ventas, inventario, cartera, auditoría
      ajustes/              # negocio, logo, PWA, sync, reset demo
      configuracion/whatsapp/ # selector Baileys/Meta, plantillas, cola, historial
    api/ocr/route.ts        # OCR remoto server-side
    api/whatsapp/[...path]/ # proxy autenticado hacia wa-bridge
    api/whatsapp/image/     # ejemplo de render con next/og (Satori)
    api/whatsapp/config/    # lectura/guardado de modo y credenciales Meta
    api/whatsapp/dispatch/  # dispatcher server-side Baileys/Meta
    api/whatsapp/route-info/# canal, ventana 24 h y plantilla para la UI
    api/whatsapp/webhook/   # handshake + eventos firmados de Meta
    api/whatsapp/meta/templates/ # sincronización, creación y edición
    api/whatsapp/logs/      # consulta de estados de entrega
    login/page.tsx
    providers.tsx           # bootstrap local, Serwist, cache de navegación
    sw.ts                   # service worker (se compila a public/sw.js)
  components/
    pos/                    # carrito, checkout, ticket, escáner, caja rápida
    inventory/              # formulario de producto, precios masivos, ajustes
    purchases/              # proveedor, imagen de pedido
    reports/                # pago a proveedor
    whatsapp/               # modal QR, botón de envío, runner, panel Meta y plantillas
    cash/, layout/, auth/, ui/
  lib/
    domain/                 # ventas, inventario, kardex, compras, CMR, caja, reportes
    db/                     # Dexie, seed demo
    sync/engine.ts          # push outbox + pull snapshot + subida de adjuntos
    ocr/                    # parser local, cliente Tesseract
    print/                  # render Canvas de tickets/pedidos + Web Share
    whatsapp/               # cola, dispatcher, Graph API, cifrado, webhook, E.164, imagen OG
                            # meta/ (config, crypto, signature, templates, webhook processor)
    supabase/, auth/, hooks/, files.ts
  test/                     # setup de Vitest/fake-indexeddb
public/
  manifest.webmanifest      # manifiesto PWA
  icons/                    # iconos any/maskable/apple/favicon
  sounds/                   # beeps del POS (WAV)
wa-bridge/                  # microservicio Node independiente (Baileys, Docker)
supabase/migrations/         # Postgres + RLS + trigger + Storage + WhatsApp
scripts/                    # assets y verificación Chrome (incluye WhatsApp UI)
verification/               # capturas de la verificación real
docs/                       # arquitectura, modelo, aceptación, WhatsApp
```

## Reglas contables implementadas

- **Dinero en centavos** y cantidades en unidad base. El costo promedio se conserva con precisión fraccionaria en centavos por unidad base; los totales se redondean a centavos.
- **Precio de venta** por presentación. El margen se define como **markup sobre costo**: `precio = costo_base × factor × (1 + margen/100)`. En reportes se muestra el margen sobre ventas.
- **Lotes de bulto** con peso real. El kardex descuenta el peso real del bulto vendido o abierto; el peso nominal se usa para etiquetas, órdenes y costo de referencia.
- **Apertura de bulto** es un movimiento explícito `APERTURA_BULTO` (no venta, no compra): −1 bulto, +peso real a granel, cantidad base total sin cambio. El POS la propone y exige confirmación.
- **Venta mixta** reserva primero los bultos que se venderán completos y luego abre los bultos más antiguos no reservados para cubrir el granel.
- **CMR**: los bultos dañados se registran como granel con su peso total; el costo por kilo se recalcula con el peso real. Los productos no pedidos se agregan como `EXTRA` y suman a la factura y a la cuenta por pagar.
- **Caja**: `esperado = base inicial + ventas en efectivo + ingresos − egresos`; el cierre guarda contado, esperado y diferencia.
- **Crédito simple**: la venta a crédito queda como cuenta por cobrar por su valor completo. El abono parcial de CxC está en el roadmap, no en esta entrega.

## Estado de verificación y límites

Verificado:

- `pnpm test`: 39/39. Incluye dominio, seed, OCR, E.164, cifrado AES-256-GCM, firma HMAC del webhook, Graph API con `fetch` mockeado, mapeo de plantillas Meta y compatibilidad de cabeceras/variables del plan de plantillas.
- `pnpm typecheck`: sin errores.
- `pnpm build`: compila Next.js 15, genera el service worker y publica `/api/whatsapp/*`, el proxy de Baileys, configuración/plantillas/webhook/dispatch de Meta y `/configuracion/whatsapp`.
- Chrome real contra la build: login demo, dashboard, venta mixta (bulto + 3,5 kg granel), ticket gráfico, kardex, imagen de pedido con QR, nuevo pedido, formulario de producto con ubicación, CMR con “Llenar lo pedido”, OCR/caja/reportes/ajustes. La apertura forzada de un bulto para cubrir granel está cubierta por las pruebas de dominio y por el flujo de confirmación del checkout.
- **POS cargado sin conexión** desde el service worker (precache + cache de navegación con URLs string).
- **Viewport móvil 390×844** sin desbordamiento horizontal: login, dashboard, POS, selector de producto y carrito como hoja inferior.
- **wa-bridge**: 8/8 pruebas, typecheck y build; arranque real con generación de QR de Baileys (277 caracteres), `/health`, `/session/status` autenticado y rechazo sin token, cancelación de vinculación, `logout` con QR activo, rate limit 20→429 y prueba de envío sin sesión (409).
- **PWA + bridge en Chrome real** con `WA_DEV_ALLOW_UNAUTHENTICATED`: estado “No vinculado”, SSE “Tiempo real activo”, modal con QR 280×280, botón de recordatorio con opt-in, cola local y render `next/og` de 64.610 bytes; 0 errores de página.
- **Proveedor Meta:** pruebas unitarias de Graph API, cifrado, firma y plantillas. La UI con el selector y el formulario se valida en la build; la conexión real con Meta, el webhook desde su panel, la aprobación de plantillas y un envío real quedan para staging con credenciales.

No verificado contra servicios reales (no hay credenciales en este entorno):

- Inicio de sesión y sync contra un proyecto Supabase real. El esquema, RLS, trigger y el adaptador están incluidos, pero deben probarse en un staging antes de go-live.
- Subida de facturas a Supabase Storage.
- Llamada real a OpenAI y OCR de PDF; la pantalla y el parser local sí están cubiertos por pruebas/visualización.
- Cámara en Android/iOS físico. En iOS la cámara requiere HTTPS/PWA instalada; el flujo con lector USB/Bluetooth usa el campo de búsqueda y no depende de la cámara.
- Alertas de vencimiento: no se implementaron porque el catálogo actual no maneja fechas de caducidad; el lote físico y el peso real sí están en el kardex. Está anotado como pregunta abierta.
- **Qué no se verificó de WhatsApp:** escanear el QR con una cuenta real, enviar un mensaje a un tercero, ver el estado `delivered` en una conversación real y desvincular desde el teléfono. El bridge y la UI se probaron con una sesión sin vincular y un destinatario de prueba; hace falta un staging con una cuenta dedicada para esas pruebas.
- **Docker:** no se construyó la imagen en este entorno porque Docker no estaba disponible; el `Dockerfile` y `docker-compose.yml` se validaron por revisión y el build TypeScript del bridge sí se ejecutó. Construye la imagen y monta el volumen antes de desplegar.
- **Supabase y la integración de WhatsApp:** las migraciones `0002_whatsapp.sql` y `0003_whatsapp_meta.sql`, el proxy autenticado de Next.js, la RLS y la sincronización de `contacts`/`whatsapp_logs`/`wa_sessions` no se probaron contra un proyecto Supabase real.
- **Meta Cloud API real:** no se creó una app/WABA, no se registró un número, no se configuró un webhook en Meta, no se aprobaron plantillas ni se envió un mensaje real. El código y las pruebas con mocks están listos; sigue la [guía de staging](docs/WHATSAPP-META.md#verificacion-en-staging) antes de activar el modo Meta en producción.
- La integración Baileys es **no oficial**; Meta Cloud API es oficial pero tiene reglas, costos y aprobación. El detalle y las advertencias están en [docs/WHATSAPP.md](docs/WHATSAPP.md) y [docs/WHATSAPP-META.md](docs/WHATSAPP-META.md). El webhook guarda mensajes entrantes y la ventana de 24 h, pero no se implementó una bandeja de conversaciones.

Decisiones y límites que conviene conocer:

- La sincronización actual es **snapshot completo** (pull de todas las filas) con upsert idempotente. Para una tienda pequeña es suficiente; para volúmenes mayores se debe migrar a un RPC de cambios incrementales. Está documentado en [ARQUITECTURA](docs/ARQUITECTURA.md#5-estrategia-offline-y-de-sincronización).
- Los conflictos de catálogo son **last-write-wins a nivel de fila**, con propietario de campos para inventario y costo (el cliente no los envía). No se implementaron relojes vectoriales; el razonamiento está en el documento de arquitectura.
- Las ventas offline concurrentes **no se rechazan**: son eventos inmutables. El servidor puede quedar con stock negativo y eso se considera una señal de sobreventa a reconciliar.
- Las facturas electrónicas fiscales (DIAN/SAT/SRI/etc.), notas crédito y devoluciones completas no están implementadas.
- La numeración de comprobantes es local y secuencial (`V-000001`, `PED-000001`, etc.). En escenarios multi-dispositivo puede colisionar; se requiere numeración fiscal/servidor antes de facturación real.
- El catálogo de configuración del negocio (logo, datos, WhatsApp) se guarda en el dispositivo; no se sincroniza en esta entrega.
- El adjunto original de la factura se guarda en IndexedDB y se sube a Supabase Storage cuando hay sesión; todavía no existe una vista para descargarlo desde otro dispositivo. Queda disponible en el panel de Storage para contabilidad.
- **WhatsApp Baileys:** el bridge corre como una sola instancia con un volumen persistente para `auth_info/`; no se escala horizontalmente. El QR se emite por SSE y, para resistir cortes de función en Vercel, la PWA también hace polling. La cola se drena mientras la PWA está abierta; no hay Background Sync.
- **WhatsApp Meta:** la configuración, los secretos cifrados, las plantillas, el webhook y los logs oficiales requieren `SUPABASE_SERVICE_ROLE_KEY` y `ENCRYPTION_KEY` en el servidor. El webhook registra mensajes entrantes para la ventana de 24 h, sin bandeja de conversaciones. Fuera de esa ventana se requiere una plantilla aprobada; si no existe, el botón bloquea el envío proactivo. El rate limit del webhook es en memoria por instancia de Vercel; para tráfico alto se recomienda un almacén distribuido.
- **Proveedores/campañas:** la cola offline limita medios a 2,5 MB; el bridge acepta hasta 8 MB y rate limit de 20 mensajes/min. El envío masivo no está pensado ni recomendado. Meta factura por conversación/mensaje y exige opt-in; la app no implementa facturación.

## Licencia y uso

Proyecto entregado para el negocio ConcentradosGR. No se incluye una licencia de distribución abierta; define una antes de publicar el repositorio.

---

Si vas a llevarlo a una tienda real, empieza por las [preguntas abiertas](docs/ARQUITECTURA.md#10-preguntas-abiertas-para-cerrar-antes-de-producción) y el [plan de despliegue](docs/ARQUITECTURA.md#8-despliegue-en-vercel-y-supabase).
