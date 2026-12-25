# ConcentradosGR

**PWA offline-first para tiendas agropecuarias que venden por bulto y a granel.** POS, inventario dual con kardex, pedidos a proveedores con imagen para WhatsApp, recepción CMR con pesos reales, OCR de facturas con revisión humana, caja, cartera, reportes y **WhatsApp vinculado por QR** con cola offline.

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
- **WhatsApp vinculado (Baileys, no oficial)**: vincula el WhatsApp del negocio por QR y envía tickets, pedidos, resúmenes de recepción y recordatorios desde una cola offline con reintentos. Incluye logs, opt-in de clientes, seguridad y roles. Se activa con variables de entorno; sin ellas siguen disponibles los enlaces `wa.me` manuales.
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
8. Si usas WhatsApp vinculado, revisa **Configuración → WhatsApp** para confirmar la sesión y la cola de envíos.

La app avisa si estás sin conexión; puedes seguir vendiendo, recibiendo y cerrando caja. La sincronización se reintenta al volver la red.

Si la integración de WhatsApp está habilitada, el dueño puede vincular el número del negocio en **Configuración → WhatsApp**; los envíos quedan en una cola local y se reintentan. [Guía del módulo de WhatsApp](docs/WHATSAPP.md).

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
pnpm test        # Vitest: dominio, kardex, CMR, caja, seed, OCR y normalización E.164
pnpm typecheck   # TypeScript estricto

# bridge de WhatsApp (paquete npm separado)
cd wa-bridge
npm test
npm run typecheck
npm run build
```

Resultado verificado en este workspace: **14/14 pruebas de la PWA**, **8/8 pruebas del bridge**, build de producción correcto y flujo real en Chrome (login demo, venta mixta, ticket, imagen de pedido, kardex y recarga del POS sin conexión).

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
| `NEXT_PUBLIC_WHATSAPP_ENABLED` | No | Debe ser `true` y recompilar para mostrar los botones/cola del WhatsApp vinculado |
| `NEXT_PUBLIC_DEFAULT_COUNTRY_CODE` | No | Indicativo por defecto para números locales; `57` por defecto |
| `WA_BRIDGE_URL` | Para WhatsApp | URL HTTPS del microservicio `wa-bridge`; solo la usa el proxy de Next.js |
| `WA_BRIDGE_TOKEN` | Para WhatsApp | Mismo secreto que usa el bridge. **Nunca** debe llevar prefijo `NEXT_PUBLIC_` |
| `WA_DEV_ALLOW_UNAUTHENTICATED` | Solo local | Permite usar el proxy sin Supabase para pruebas con el bridge; jamás en producción |

`SUPABASE_SERVICE_ROLE_KEY` no se usa en el frontend ni en el proxy. Solo el microservicio `wa-bridge` puede usarla, opcionalmente, para espejar `wa_sessions`; su [README](wa-bridge/README.md) tiene las variables propias del bridge.

### OCR

- **Con `OPENAI_API_KEY`**: `POST /api/ocr` envía la imagen/PDF al proveedor configurado, con salida JSON estricta, y devuelve una propuesta. Límite actual de la función: 4 MB y `maxDuration = 60`. El archivo no se guarda en el proveedor (`store: false`).
- **Sin clave**: para imágenes, el navegador usa Tesseract.js como respaldo local (requiere descargar el modelo `spa` la primera vez; después queda en caché). Para PDF se requiere OCR remoto o captura manual.
- **Siempre**: el resultado se muestra en un formulario editable. Nada se registra hasta pulsar *Confirmar y registrar factura*.

### Supabase

1. Crea un proyecto.
2. Ejecuta `supabase/migrations/0001_init.sql` y `supabase/migrations/0002_whatsapp.sql` en el SQL Editor (o con Supabase CLI).
3. Crea el primer usuario en Authentication. El trigger lo registra como `CASHIER`.
4. Promuévelo a dueño:
   ```sql
   update public.profiles set role = 'ADMIN' where id = '<uuid-del-usuario>';
   ```
5. Configura `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
6. Verifica que el bucket privado `invoices` exista; la migración lo crea con límites de 10 MB y tipos permitidos.

En Vercel, las variables `NEXT_PUBLIC_*` se inyectan en build; cámbialas y vuelve a desplegar si cambian.

### WhatsApp vinculado (Baileys)

La integración permite que el dueño escanee un QR desde **Configuración → WhatsApp** y use esa sesión para enviar documentos desde la PWA. Está **deshabilitada por defecto** (`NEXT_PUBLIC_WHATSAPP_ENABLED=false`); los enlaces manuales `wa.me` existentes siguen funcionando.

> Es una conexión **no oficial** al protocolo de WhatsApp Web. Lee las [advertencias y el roadmap a la API oficial](docs/WHATSAPP.md#10-advertencias-legales-y-de-riesgo). Usa una cuenta dedicada al negocio.

```mermaid
flowchart LR
    PWA["PWA: cola IndexedDB + SSE"] -->|"Supabase Bearer"| PROXY["Next.js /api/whatsapp/*"]
    PROXY -->|"WA_BRIDGE_TOKEN"| BRIDGE["wa-bridge<br/>Fastify + Baileys"]
    BRIDGE <-->|"volume auth_info"| VOL["Sesión persistente"]
    BRIDGE -->|"WebSocket"| WA["WhatsApp Web"]
```

Puesta en marcha:

1. Sigue [wa-bridge/README.md](wa-bridge/README.md) para desplegar el microservicio con volumen persistente y su `npm install`/`npm run build` (no forma parte del workspace pnpm). Define `WA_BRIDGE_TOKEN`.
2. Aplica `supabase/migrations/0002_whatsapp.sql`.
3. En Vercel añade `WA_BRIDGE_URL`, `WA_BRIDGE_TOKEN` y `NEXT_PUBLIC_WHATSAPP_ENABLED=true`, y vuelve a desplegar.
4. Entra como dueño a **Configuración → WhatsApp → Vincular dispositivo** y escanea el QR.

Qué incluye:

- QR en modal con refresco automático, SSE y polling de respaldo.
- Cola offline (`whatsappQueue` en IndexedDB) con reintentos con backoff, recarga tras cerrar la pestaña y estados `queued/sent/delivered/failed`.
- Botones reutilizables en ticket, pedido, resumen de CMR y recordatorios de cuentas por cobrar/pagar.
- Opt-in explícito para clientes; proveedores registrados no lo requieren. Contactos y logs se espejan a Supabase.
- Los adjuntos se generan en Canvas antes de encolar (para que viajen offline) y existe un ejemplo server-side con `next/og` en `/api/whatsapp/image`.
- Guía completa: [docs/WHATSAPP.md](docs/WHATSAPP.md).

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
- [WhatsApp vinculado: QR, cola offline, despliegue, riesgos y migración a Cloud API](docs/WHATSAPP.md)
- [README del microservicio wa-bridge](wa-bridge/README.md)
- [Esquema SQL/RLS/trigger](supabase/migrations/0001_init.sql) y [migración WhatsApp](supabase/migrations/0002_whatsapp.sql)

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
      configuracion/whatsapp/ # vincular dispositivo, cola, historial, riesgo
    api/ocr/route.ts        # OCR remoto server-side
    api/whatsapp/[...path]/ # proxy autenticado hacia wa-bridge
    api/whatsapp/image/     # ejemplo de render con next/og (Satori)
    login/page.tsx
    providers.tsx           # bootstrap local, Serwist, cache de navegación
    sw.ts                   # service worker (se compila a public/sw.js)
  components/
    pos/                    # carrito, checkout, ticket, escáner, caja rápida
    inventory/              # formulario de producto, precios masivos, ajustes
    purchases/              # proveedor, imagen de pedido
    reports/                # pago a proveedor
    whatsapp/               # modal QR, botón de envío, runner de cola
    cash/, layout/, auth/, ui/
  lib/
    domain/                 # ventas, inventario, kardex, compras, CMR, caja, reportes
    db/                     # Dexie, seed demo
    sync/engine.ts          # push outbox + pull snapshot + subida de adjuntos
    ocr/                    # parser local, cliente Tesseract
    print/                  # render Canvas de tickets/pedidos + Web Share
    whatsapp/               # servicio, hook SSE, API, E.164, tipos, imagen OG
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

- `pnpm test`: 14/14 (incluye 4 pruebas de normalización de números de WhatsApp).
- `pnpm typecheck`: sin errores.
- `pnpm build`: compila Next.js 15, genera el service worker y publica `/api/whatsapp/*`, `/api/whatsapp/image` y `/configuracion/whatsapp`.
- Chrome real contra la build: login demo, dashboard, venta mixta (bulto + 3,5 kg granel), ticket gráfico, kardex, imagen de pedido con QR, nuevo pedido, formulario de producto con ubicación, CMR con “Llenar lo pedido”, OCR/caja/reportes/ajustes. La apertura forzada de un bulto para cubrir granel está cubierta por las pruebas de dominio y por el flujo de confirmación del checkout.
- **POS cargado sin conexión** desde el service worker (precache + cache de navegación con URLs string).
- **Viewport móvil 390×844** sin desbordamiento horizontal: login, dashboard, POS, selector de producto y carrito como hoja inferior.
- **wa-bridge**: 8/8 pruebas, typecheck y build; arranque real con generación de QR de Baileys (277 caracteres), `/health`, `/session/status` autenticado y rechazo sin token, cancelación de vinculación, `logout` con QR activo, rate limit 20→429 y prueba de envío sin sesión (409).
- **PWA + bridge en Chrome real** con `WA_DEV_ALLOW_UNAUTHENTICATED`: estado “No vinculado”, SSE “Tiempo real activo”, modal con QR 280×280, botón de recordatorio con opt-in, cola local y render `next/og` de 64.610 bytes; 0 errores de página.

No verificado contra servicios reales (no hay credenciales en este entorno):

- Inicio de sesión y sync contra un proyecto Supabase real. El esquema, RLS, trigger y el adaptador están incluidos, pero deben probarse en un staging antes de go-live.
- Subida de facturas a Supabase Storage.
- Llamada real a OpenAI y OCR de PDF; la pantalla y el parser local sí están cubiertos por pruebas/visualización.
- Cámara en Android/iOS físico. En iOS la cámara requiere HTTPS/PWA instalada; el flujo con lector USB/Bluetooth usa el campo de búsqueda y no depende de la cámara.
- Alertas de vencimiento: no se implementaron porque el catálogo actual no maneja fechas de caducidad; el lote físico y el peso real sí están en el kardex. Está anotado como pregunta abierta.
- **Qué no se verificó de WhatsApp:** escanear el QR con una cuenta real, enviar un mensaje a un tercero, ver el estado `delivered` en una conversación real y desvincular desde el teléfono. El bridge y la UI se probaron con una sesión sin vincular y un destinatario de prueba; hace falta un staging con una cuenta dedicada para esas pruebas.
- **Docker:** no se construyó la imagen en este entorno porque Docker no estaba disponible; el `Dockerfile` y `docker-compose.yml` se validaron por revisión y el build TypeScript del bridge sí se ejecutó. Construye la imagen y monta el volumen antes de desplegar.
- **Supabase y la integración de WhatsApp:** la migración `0002_whatsapp.sql`, el proxy autenticado de Next.js y la sincronización de `contacts`/`whatsapp_logs`/`wa_sessions` no se probaron contra un proyecto Supabase real.
- La integración de WhatsApp es **no oficial** (Baileys); su hallazgo de código/actualizaciones y los riesgos de restricción están en [docs/WHATSAPP.md](docs/WHATSAPP.md). No se implementó recepción de mensajes entrantes en esta entrega.

Decisiones y límites que conviene conocer:

- La sincronización actual es **snapshot completo** (pull de todas las filas) con upsert idempotente. Para una tienda pequeña es suficiente; para volúmenes mayores se debe migrar a un RPC de cambios incrementales. Está documentado en [ARQUITECTURA](docs/ARQUITECTURA.md#5-estrategia-offline-y-de-sincronización).
- Los conflictos de catálogo son **last-write-wins a nivel de fila**, con propietario de campos para inventario y costo (el cliente no los envía). No se implementaron relojes vectoriales; el razonamiento está en el documento de arquitectura.
- Las ventas offline concurrentes **no se rechazan**: son eventos inmutables. El servidor puede quedar con stock negativo y eso se considera una señal de sobreventa a reconciliar.
- Las facturas electrónicas fiscales (DIAN/SAT/SRI/etc.), notas crédito y devoluciones completas no están implementadas.
- La numeración de comprobantes es local y secuencial (`V-000001`, `PED-000001`, etc.). En escenarios multi-dispositivo puede colisionar; se requiere numeración fiscal/servidor antes de facturación real.
- El catálogo de configuración del negocio (logo, datos, WhatsApp) se guarda en el dispositivo; no se sincroniza en esta entrega.
- El adjunto original de la factura se guarda en IndexedDB y se sube a Supabase Storage cuando hay sesión; todavía no existe una vista para descargarlo desde otro dispositivo. Queda disponible en el panel de Storage para contabilidad.
- **WhatsApp vinculado:** el bridge corre como una sola instancia con un volumen persistente para `auth_info/`; no se escala horizontalmente. El QR se emite por SSE y, para resistir cortes de función en Vercel, la PWA también hace polling. La cola se drena mientras la PWA está abierta; no hay Background Sync ni recepción de entrantes. La verificación de opt-in de clientes se hace en la PWA antes de encolar (endurecerla server-side está en el roadmap).
- **Proveedores/campañas:** la cola offline limita medios a 2,5 MB; el bridge acepta hasta 8 MB y rate limit de 20 mensajes/min. El envío masivo no está pensado ni recomendado en esta arquitectura no oficial.

## Licencia y uso

Proyecto entregado para el negocio ConcentradosGR. No se incluye una licencia de distribución abierta; define una antes de publicar el repositorio.

---

Si vas a llevarlo a una tienda real, empieza por las [preguntas abiertas](docs/ARQUITECTURA.md#10-preguntas-abiertas-para-cerrar-antes-de-producción) y el [plan de despliegue](docs/ARQUITECTURA.md#8-despliegue-en-vercel-y-supabase).
