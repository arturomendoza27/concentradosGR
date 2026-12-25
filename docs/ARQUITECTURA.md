# ConcentradosGR · Arquitectura y entrega técnica

## 1. Resumen ejecutivo

ConcentradosGR es una **PWA offline-first** para una tienda agropecuaria que vende el mismo producto por bulto cerrado y a granel. El dispositivo es la fuente de verdad mientras no hay red: cada venta, recepción, apertura de bulto o cierre de caja se escribe en IndexedDB dentro de una transacción, junto con su kardex y su cola de sincronización. La sincronización con Supabase es idempotente por UUID y el servidor deriva el stock y el costo promedio desde el kardex. La interfaz está en español; el código y los comentarios están en inglés.

Decisiones centrales:

- **Next.js 15 + TypeScript + Tailwind** para una PWA instalable, con POS a pantalla completa y componentes propios estilo shadcn/ui.
- **Kardex dual** en unidad base con bultos cerrados + granel, **lotes de bulto con peso real** y costo promedio ponderado.
- **POS con planner de inventario**: reserva bultos completos y abre los más antiguos no reservados solo con confirmación explícita y auditada.
- **CMR** con faltantes, sobrantes, productos no pedidos, bultos dañados convertidos a granel y costos recalculados con peso real.
- **OCR con revisión humana obligatoria**, factura original adjunta y creación diferida de inventario y cuenta por pagar.
- **WhatsApp** con Web Share API + `wa.me` como respaldo manual y un módulo opcional con dos proveedores: Baileys por QR y WhatsApp Business Cloud API oficial de Meta (ver [`WHATSAPP.md`](WHATSAPP.md) y [`WHATSAPP-META.md`](WHATSAPP-META.md)). El modo activo se elige en Configuración → WhatsApp.
- **Supabase** para Auth, Postgres/RLS, Storage y el esquema de sincronización; el OCR remoto corre en una función de Vercel.
- **Despliegue inicial** en Vercel + Supabase, con límites de tamaño/duración explícitos y una ruta de endurecimiento para producción.

La demo local, los tests de dominio, el build de producción y un flujo real en Chrome están verificados. La integración viva con Supabase, Storage y OpenAI no se pudo probar en este entorno por falta de credenciales; el esquema y los adaptadores están incluidos y marcados como pendientes de staging.

---

## 2. Decisiones de arquitectura

### 2.1 Stack elegido

| Capa | Elección | Por qué |
| --- | --- | --- |
| Frontend | Next.js 15 (App Router), React 19, TypeScript estricto | Server components para el shell, rutas API para OCR, PWA y despliegue directo en Vercel. La mayor parte de la app es cliente para funcionar offline. |
| Estilo | Tailwind CSS + componentes propios inspirados en shadcn/ui | Control total del diseño táctil, sin arrastrar un sistema de componentes pesado. No se agregó el CLI de shadcn. |
| Estado UI | Zustand | Sesión demo/Supabase, negocio y toasts. El estado de negocio persistente vive en Dexie, no en Zustand. |
| Datos locales | IndexedDB vía Dexie | Transacciones reales, índices compuestos, reactividad con `useLiveQuery` y blobs para adjuntos. |
| PWA | Serwist (Workbox) con service worker tipado | Precache de la app, estrategias de runtime para Next.js, fallback offline y control de versiones del SW. |
| Backend | Supabase: Auth + Postgres + RLS + Storage | Un solo proveedor cubre autenticación, permisos, base relacional, almacenamiento de facturas y futura Realtime. |
| OCR | Ruta API en Vercel con OpenAI Responses API; Tesseract.js como respaldo local para imágenes | El OCR pesado no se ejecuta en el cliente salvo el respaldo de imagen; la revisión humana es obligatoria. |
| Imágenes | Canvas 2D + `qrcode` en el cliente | Sin `html2canvas` ni Satori: control exacto del layout, funciona offline y no requiere red ni fuentes remotas. |
| Audio | Web Audio API con WAV precargados | Beeps de escaneo, bulto, granel, éxito y error con baja latencia; se degradan silenciosamente si el navegador bloquea audio. |
| Escaneo | Lector USB/Bluetooth sobre el campo de búsqueda; cámara con `html5-qrcode` cargado bajo demanda | No se carga el escáner de cámara hasta que se necesita. |
| Pruebas | Vitest + fake-indexeddb + Playwright core contra Chrome real | El dominio contable se prueba en Node; el flujo y la PWA se prueban contra la build. |

### 2.2 Dependencias y justificación

- `dexie` / `dexie-react-hooks`: capa IndexedDB y queries reactivas. Alternativa `idb` no ofrece consultas ni transacciones tan ergonómicas.
- `zustand`: estado de sesión y UI. No se usa para reemplazar la base local.
- `@supabase/supabase-js`: Auth y PostgREST/Storage.
- `@serwist/next` + `serwist`: PWA y precache. Se desactivó el worker de cache-on-navigation del plugin por un bug de clonado de `URL`; la caché de navegación se hace con URLs string propias.
- `qrcode`: QR en pedidos, tickets y enlaces de WhatsApp.
- `html5-qrcode`: escaneo por cámara en Android/tablet/iOS con carga diferida.
- `tesseract.js`: OCR local opcional para imágenes sin clave de OpenAI. No se descarga hasta usarlo.
- `lucide-react`: iconografía consistente y liviana.
- `clsx` + `tailwind-merge`: composición de clases.
- No se incluyó Redux, React Query, Recharts ni una librería de formularios: el estado del servidor es Dexie y los reportes usan tablas y barras CSS.

### 2.3 Decisiones contables

- **Dinero en centavos** y cantidades en unidad base. El costo promedio maneja centavos fraccionarios por unidad base; los totales se redondean a centavos.
- **Margen = markup sobre costo** (`precio = costo_base × factor × (1 + margen/100)`). En reportes se muestra el margen sobre venta. Está explícito en la UI de precios masivos y en el formulario de producto.
- **Cartografía de inventario**: el kardex es la fuente de verdad; `stock_*` y `avg_cost_base_cents` en el producto son proyecciones. El cliente que vende no envía stock, solo movimientos.
- **Lotes de bulto**: cada bulto físico es un lote con peso real. El costo de una venta de bulto usa el peso real consumido; el costo de una venta a granel usa `cantidad × factor` en base. El costo de referencia por presentación en la ficha del producto usa el factor nominal y se etiqueta como costo nominal.
- **Precio por bulto y por granel independientes**: cada presentación tiene su precio y su margen propio.
- **Crédito simple**: la venta a crédito registra una cuenta por cobrar por el valor no pagado. No hay abonos parciales de CxC en esta entrega.

### 2.4 Backend: por qué Supabase

Se eligió Supabase sobre Neon o PlanetScale porque el problema no es solo Postgres: hacen falta **Auth, RLS, Storage de facturas y Realtime** en el mismo proyecto. PlanetScale es MySQL y no ofrece ese paquete; Neon es un Postgres excelente pero obliga a integrar Auth y Storage por separado. Con Supabase, el proyecto ya trae `auth.uid()`, políticas por fila y un bucket para las facturas originales.

El costo de esa decisión es acoplamiento al ecosistema Supabase y límites de RLS para ocultar columnas. Se mitiga con una capa de dominio/sync propia y con el esquema SQL versionado en el repositorio.

### 2.5 OCR: por qué servidor + revisión humana

Un OCR de facturas nunca es exacto. El flujo hace una propuesta, la muestra en un formulario editable y **solo al confirmar** crea kardex, factura de proveedor y cuenta por pagar. El OCR remoto se ejecuta en `/api/ocr` porque la clave de OpenAI no puede vivir en el navegador; para imágenes sin conexión se intenta Tesseract.js local. Los PDFs requieren OCR remoto o captura manual.

### 2.6 WhatsApp: por qué empezar con `wa.me`

La API oficial de WhatsApp Cloud permite plantillas y adjuntos, pero exige número verificado, plantillas aprobadas, ventana de atención, consentimiento y costos por conversación. Para el MVP se usa la **Web Share API** (que sí adjunta la imagen como archivo en Android/Chrome y algunos navegadores) y, como fallback, se **descarga la imagen y se abre `wa.me`** con el texto. El usuario adjunta la imagen ya descargada. Esto funciona hoy, sin aprobación de Meta, y es lo que usa la tienda desde el día 1.

> **Módulo opcional implementado:** incluye el WhatsApp vinculado por QR con **Baileys** en un microservicio aparte (`wa-bridge`) y la **WhatsApp Business Cloud API oficial de Meta** desde Route Handlers de Next.js, con dispatcher por modo, configuración cifrada, webhook firmado, plantillas, ventana de 24 h, cola offline, opt-in y logs. La vía `wa.me` sigue como respaldo manual. Arquitectura, seguridad, despliegue y riesgos: [`WHATSAPP.md`](WHATSAPP.md) y [`WHATSAPP-META.md`](WHATSAPP-META.md).

### 2.7 Nombre

Se mantiene **ConcentradosGR** por continuidad con el negocio. Si la tienda crece a otros rubros, una marca alternativa más neutra es **Báscula POS**. El identificador técnico del proyecto es `concentradosgr`. El nombre **TiendaControl** se usa en la documentación de la integración de WhatsApp como alias del negocio; el módulo funciona independientemente de la marca visible.

---

## 3. Diagrama de arquitectura

```mermaid
flowchart TB
    subgraph Client["Dispositivo del negocio"]
        direction TB
        UI["UI Next.js 15<br/>POS · Inventario · Pedidos · CMR · OCR · Caja"]
        State["Zustand<br/>sesión y preferencias"]
        Domain["Dominio TypeScript<br/>transacciones atómicas"]
        Dexie["IndexedDB / Dexie<br/>fuente de verdad local"]
        Outbox["Outbox ordenada<br/>UUID + reintentos"]
        Files["Adjuntos<br/>Blob en IndexedDB"]
        SW["Service Worker<br/>Serwist"]
        Media["Canvas + QR + Web Audio"]
    end

    subgraph Vercel["Vercel"]
        Next["Next.js App Router<br/>SSR + assets"]
        OCR["/api/ocr<br/>función Node, 60 s, 4 MB"]
    end

    subgraph Supabase["Supabase"]
        Auth["Auth<br/>usuarios y sesión"]
        PG["Postgres<br/>RLS"]
        Trig["Trigger kardex<br/>stock + costo promedio"]
        Bucket["Storage<br/>bucket privado invoices"]
    end

    OpenAI["OpenAI Responses API<br/>visión / PDF"]

    UI --> State
    UI --> Domain
    UI --> Media
    Domain --> Dexie
    Domain --> Outbox
    Domain --> Files
    Files --> Bucket
    Outbox -->|"PostgREST upsert"| PG
    PG --> Trig
    PG -->|"pull snapshot"| Dexie
    UI -->|"Auth"| Auth
    Auth --> PG
    UI --> SW
    OCR --> OpenAI
    SW -.->|"cache assets/rutas"| Next
    Next -.-> UI
```

### Flujo de una venta offline

```mermaid
sequenceDiagram
    actor C as Cajero
    participant POS as POS
    participant DB as Dexie/IndexedDB
    participant OB as Outbox
    participant SB as Supabase
    participant P as Postgres + trigger

    C->>POS: Cobrar venta (bultos + granel)
    POS->>POS: planCart(): reserva bultos, calcula aperturas
    POS->>DB: transacción rw: sale, items, payments, kardex, lotes, caja
    POS->>OB: filas idempotentes (UUID)
    DB-->>POS: venta confirmada
    POS-->>C: ticket + sonido de éxito
    Note over POS,DB: Sin internet la venta ya quedó guardada

    C->>POS: Sincronizar
    POS->>SB: upsert por tabla (padres primero)
    SB->>P: insert/upsert
    P->>P: trigger: stock y promedio desde kardex
    P-->>POS: OK
    POS->>SB: pull snapshot
    SB-->>POS: filas
    POS->>DB: bulkPut solo si no hay outbox pendiente
```

### Estados del pedido

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> SENT: enviar / compartir
    SENT --> PARTIALLY_RECEIVED: CMR con faltantes
    SENT --> RECEIVED: CMR completo
    PARTIALLY_RECEIVED --> RECEIVED: se completa
    PARTIALLY_RECEIVED --> CLOSED: cerrar con diferencias
    RECEIVED --> CLOSED: cerrar
    CLOSED --> [*]
```

Los extras y las recepciones adicionales se pueden registrar mientras el pedido no esté cerrado o cancelado.

---

## 4. Modelo de datos

La definición completa está en [`supabase/migrations/0001_init.sql`](../supabase/migrations/0001_init.sql) y la explicación de relaciones, índices y la adenda bulto/granel en [`MODELO-DATOS.md`](MODELO-DATOS.md).

Resumen de entidades:

- **Catálogo:** `categories`, `suppliers`, `products`, `presentations`.
- **Inventario físico:** `sack_lots` (un lote por bulto real).
- **Libro:** `kardex_movements` (append-only, con saldos duales).
- **Compras:** `purchase_orders`, `purchase_order_items`.
- **Recepción:** `receipts`, `receipt_items`, `supplier_invoices`.
- **Ventas:** `sales`, `sale_items`, `sale_payments`.
- **Caja:** `cash_sessions`, `cash_movements`.
- **Auditoría y archivos:** `audit_logs`, `attachments`.

### Invariantes de inventario

```text
stock_total_base   = stock_closed_base + stock_bulk_base
stock_closed_base  = Σ weight_base de sack_lots con status = SEALED
stock_sacks_closed = cantidad de sack_lots con status = SEALED
```

- `APERTURA_BULTO`: `qty_base = 0`, `sacks_delta = -1`, `bulk_delta = +peso_real`.
- `VENTA_BULTO`: `qty_base = -peso_real_consumido`, `sacks_delta = -N`.
- `VENTA_GRANEL`: `qty_base = -qty`, `bulk_delta = -qty`.
- `RECEPCION`: `qty_base = +total_real`, `sacks_delta = +bultos_intactos`, `bulk_delta = +dañados + granel`.
- `AJUSTE_POSITIVO` en bultos crea lotes nuevos con el peso indicado.

El trigger de Postgres aplica la misma ecuación que el dominio local. Ver la sección de sincronización para las diferencias de costo en concurrencia.

---

## 5. Estrategia offline y de sincronización

### 5.1 Fuente de verdad y transacciones

- Toda operación de escritura del dominio abre una transacción Dexie que incluye todos los stores relevantes, el contador de numeración y el outbox. Si falla una validación, no se escribe nada.
- Las proyecciones de stock del producto se actualizan en la misma transacción que el movimiento de kardex y los lotes.
- Las ventas, recepciones, pagos de proveedor y cierres de caja no se completan si falta una precondición (caja abierta, stock suficiente, confirmación de apertura, etc.).
- El POS requiere una sesión de caja abierta; si no existe, el cajero la abre sin salir del flujo de cobro.

### 5.2 Outbox

Cada fila modificada se encola en `outbox` con:

- `id` del evento, `table`, `rowId`, `payload` completo.
- `status` (`PENDING`, `SYNCED`, `ERROR`), `attempts`, `nextAttemptAt`, `lastError`.
- `createdAt`, `deviceId`.

La sincronización ordena por **tabla padre primero** (categorías → proveedores → productos → presentaciones → pedidos → recepción → facturas → ventas → lotes → kardex → caja → auditoría) y luego por fecha. Esto respeta las llaves foráneas de Postgres.

Filas con documentos inmutables (`sales`, `sale_items`, `sale_payments`, `receipts`, `receipt_items`, `kardex_movements`, `cash_movements`, `audit_logs`) se envían con `ON CONFLICT DO NOTHING`. Las tablas mutables (productos maestros, presentaciones, pedidos, caja, lotes, facturas) usan upsert. Ver `src/lib/sync/engine.ts`.

### 5.3 Idempotencia

- Todos los IDs son UUID generados en el cliente (`crypto.randomUUID`). Un reintento del mismo documento no duplica ni vuelve a mover stock.
- Las tablas inmutables usan `ignoreDuplicates` en Supabase; las mutables usan upsert por `id`.
- La subida de adjuntos es por `attachment.id`, con `upsert: true` en Storage.
- La cola marca un evento como `SYNCED` solo después de que el servidor responde. Si se pierde la respuesta, el siguiente intento es seguro.
- Los contadores de numeración son locales. En un entorno con varios dispositivos pueden colisionar; es una decisión pendiente de producción (ver preguntas abiertas).

### 5.4 Resolución de conflictos

No se implementaron relojes vectoriales. Se eligió un modelo mixto, adecuado para el tipo de datos de esta tienda:

1. **Inventario, ventas y CMR:** son eventos inmutables y conmutativos. Dos cajas pueden vender el mismo producto sin conexión; el servidor no rechaza la segunda venta. Aplica ambos kardex y el stock derivado puede quedar negativo. **El stock local es asesor, no una reserva global.** El negativo es una señal de sobreventa que debe reconciliarse; no se pierde ninguna venta.
2. **Stock y costo promedio:** el servidor es autoritativo. El trigger del kardex recalcula stock y promedio; por eso el cliente no envía esos campos del producto. Al hacer pull, la proyección del servidor reemplaza la local en dispositivos limpios. Las líneas de venta conservan el costo con el que se cobraron offline; una recepción concurrente puede hacer que la utilidad del servidor y la del ticket difieran. Es una diferencia a revisar, no una pérdida de datos.
3. **Catálogo y precios:** last-write-wins a nivel de fila para datos maestros; los campos de inventario y costo tienen dueño distinto (los calcula el servidor). Si dos administradores editan el mismo producto, gana la última escritura que llega. La app bloquea el pull mientras haya outbox pendiente, de modo que un dispositivo no pisa sus propios cambios sin enviar.
4. **Pedidos:** la transición de estado es LWW por `updatedAt` y `version`; las recepciones son eventos aditivos. Dos recepciones concurrentes del mismo pedido se suman en `received_base`; el estado se recalcula por el cliente que origina cada recepción. Casos raros de doble recepción total pueden requerir revisión manual.
5. **Caja:** la app permite una sola sesión abierta en el dispositivo. El servidor no impone unicidad global de sesiones abiertas en esta entrega; varias cajas offline pueden abrir turnos y sincronizarlos. Cada cierre guarda su propio esperado y diferencia.
6. **Cuentas por pagar:** las facturas de proveedor son mutables (pago parcial). Un pago concurrente desde dos dispositivos puede dejar un saldo incorrecto hasta reconciliar; el pago es un evento de negocio que debería moverse a una tabla inmutable de pagos en la siguiente iteración.

**Por qué no relojes vectoriales:** las operaciones críticas son eventos inmutables y el stock se deriva; no hay fusión de contadores que requiera un orden parcial. Los datos maestros tienen pocos campos y un dueño claro. Añadir relojes híbridos por campo sería la evolución natural si se habilita edición colaborativa intensa de catálogo/precios.

### 5.5 Pull, reintentos y recuperación

- `syncNow()` primero sube el outbox; descarga un **snapshot completo** de las tablas; aplica `bulkPut` local. Antes de hacer pull verifica que no haya cambios locales pendientes; si los hay, no pisa la base local y lo reporta.
- En fallos de red o RLS, el evento queda en `ERROR`, con `attempts` y `nextAttemptAt` (backoff exponencial hasta 60 min). La sincronización automática respeta la ventana; el botón manual de sincronizar la fuerza.
- La cola de sincronización es visible en la cabecera y en Ajustes (pendientes, última sincronización, modo local/Supabase).
- Los adjuntos se suben a Storage cuando hay sesión y conexión. Si fallan, se reintentan en la siguiente sincronización sin bloquear ventas ni kardex.

### 5.6 Limitaciones conscientes del protocolo

- El pull es **snapshot completo**, no incremental. Para volúmenes grandes se debe pasar a un RPC de cambios incrementales (`updated_at > cursor`) o a Realtime. En una tienda pequeña/mediana con pocos miles de documentos es aceptable; el costo crece con el historial.
- No hay servidor de autoridad para fusionar precios por campo ni para rechazar ventas por stock; es una decisión deliberada para no perder ventas offline.
- La numeración local y la caja multi-dispositivo requieren una definición de negocio antes de escalar.
- El catálogo de configuración del negocio (logo, datos, WhatsApp) está local en `meta`; no viaja en el outbox.

Estas limitaciones están mapeadas a preguntas abiertas y al roadmap.

---

## 6. Estructura y módulos de código

La estructura completa y los comandos están en el [README](../README.md#estructura-del-proyecto). Los archivos clave:

| Módulo | Archivos | Responsabilidad |
| --- | --- | --- |
| Dominio | `src/lib/domain/types.ts`, `money.ts`, `ledger.ts`, `inventory.ts`, `sacks.ts`, `sales.ts`, `purchases.ts`, `cash.ts`, `reports.ts` | Reglas contables y transacciones atómicas |
| Base local | `src/lib/db/db.ts`, `seed.ts` | Esquema Dexie y datos demo |
| Sync | `src/lib/sync/engine.ts` | Outbox, push por tablas, pull, adjuntos |
| POS | `src/app/(app)/pos/page.tsx`, `src/components/pos/*` | Catálogo, carrito, planner, checkout, ticket, cámara, audio |
| Inventario | `src/app/(app)/inventario/**`, `src/components/inventory/*` | Productos, precios, ajustes, apertura, lotes, kardex |
| Compras | `src/app/(app)/pedidos/**`, `src/components/purchases/*` | Pedido, imagen, CMR, diferencias |
| OCR | `src/app/(app)/ocr/page.tsx`, `src/app/api/ocr/route.ts`, `src/lib/ocr/*` | Subida, OCR remoto/local, revisión y confirmación |
| Caja | `src/app/(app)/caja/page.tsx`, `src/components/cash/*` | Turnos, movimientos, arqueo y cierre |
| Reportes | `src/app/(app)/reportes/page.tsx`, `src/lib/domain/reports.ts` | Utilidad, ventas, inventario, cartera, auditoría y CSV |
| PWA | `public/manifest.webmanifest`, `src/app/sw.ts`, `src/app/providers.tsx` | Instalación, precache, offline y registro |
| Datos SQL | `supabase/migrations/0001_init.sql` | Tablas, índices, RLS, trigger, Storage |

### 6.1 POS

- Búsqueda por nombre/SKU/código en un campo siempre enfocable; los lectores USB/Bluetooth escriben el código y Enter abre la ficha del producto.
- La cámara usa `html5-qrcode` bajo demanda y cierra al detectar.
- El planner (`previewSalePlan`) reserva los bultos que se venderán completos **por presentación**, cubre el granel con stock suelto y, si falta, elige los bultos más antiguos no reservados para abrirlos.
- El checkout exige una casilla de confirmación cuando hay aperturas; el precio de venta es fijo por presentación y el inventario descuenta el peso real.
- Sonidos distintos para bulto y granel, beep de escaneo, éxito de cobro y error; vibración cuando el navegador la soporta.
- El ticket se genera como PNG en el cliente y se comparte con Web Share API o `wa.me` + descarga.

### 6.2 Inventario y kardex

- Producto con múltiples presentaciones `SACK`/`BULK`, factor, precio y margen por presentación.
- Precios masivos por categoría y tipo con dos modos: fijar margen sobre costo o ajustar el precio actual en un porcentaje.
- Ajuste positivo/negativo y merma de granel; apertura de bulto separada.
- La ficha muestra stock total, bultos cerrados con su peso, granel, costo promedio, valor, lotes y kardex por secuencia con saldos duales.
- El margen de referencia de una presentación usa costo nominal × factor; el costo real de las ventas de bulto usa peso real. El reporte de utilidad usa el costo real consumido.

### 6.3 Compras, CMR y cuentas por pagar

- Pedido con ítems en bultos y/o granel, costo por base y total estimado.
- Imagen tipo factura con logo/datos del negocio, tabla, totales y QR de WhatsApp; se genera localmente.
- Recepción por pedido o por OCR: cantidades reales, peso real por bulto, bultos dañados, granel, productos no pedidos, factura y adjunto. El detalle del pedido permite abrir el adjunto local y enviar un resumen de recepción por WhatsApp al proveedor.
- El costo real por kg se recalcula con el peso real; el estado del pedido pasa a parcial/recibido.
- La factura del proveedor crea una cuenta por pagar; los pagos se registran desde Cartera (efectivo con salida de caja o transferencia).

### 6.4 OCR

- Subida de imagen/PDF, extracción remota con JSON estricto o Tesseract local para imágenes.
- Formulario de revisión: proveedor, número, fechas, líneas, producto, presentación, cantidad, peso, total y mapeo al catálogo.
- Al confirmar: recepción `source=OCR`, kardex de entrada, factura del proveedor, cuenta por pagar y guardado del archivo original (IndexedDB y, si hay sesión, Supabase Storage).

### 6.5 Caja y reportes

- Apertura con base, ingresos/egresos con motivo, cierre con efectivo contado y diferencia; la diferencia exige explicación antes de cerrar.
- Reportes separados por bulto y granel, por producto, con margen, utilidad, inventario valorizado, CxC, CxP, aperturas y mermas.
- CSV con BOM y separador `;` para abrir directo en Excel en español.

### 6.6 Seguridad y roles

- UI: los permisos se aplican en la navegación y en acciones críticas (`src/lib/domain/permissions.ts`).
- Dominio: las funciones críticas validan el rol del actor (ajustes, precios, CMR, caja, pagos, configuración).
- Supabase: RLS en todas las tablas, lectura para personal autenticado y escritura por rol. El trigger de kardex es `security definer` para que un cajero pueda insertar el movimiento sin poder editar el producto directamente.
- Auditoría de ajustes, aperturas, cierres, recepciones, pagos, precios y configuración.

---

## 7. PWA

- `public/manifest.webmanifest`: nombre, iconos 192/512, maskable, `display: standalone`, `theme_color`, shortcuts a POS, Caja e Inventario.
- `src/app/sw.ts`: Serwist con `precacheEntries: self.__SW_MANIFEST`, `skipWaiting`, `clientsClaim`, `navigationPreload`, `defaultCache` de Next y fallback `/~offline`.
- El plugin de Serwist registra el service worker; su `cacheOnNavigation` se desactivó por un fallo real de clonado de `URL` en Chrome. `src/app/providers.tsx` implementa la misma idea con URLs string y `CACHE_URLS`.
- El precache incluye las rutas estáticas de la app y assets de `/_next/static`. Las rutas dinámicas visitadas se agregan con el cache de navegación.
- La app no depende de red para vender, recibir, ajustar, cerrar caja o consultar reportes locales.
- En la verificación real, el POS cargó con el contexto de red apagado después de que el service worker tomó control.

---

## 8. Despliegue en Vercel y Supabase

### 8.1 Pasos

1. Subir el repositorio a GitHub/GitLab.
2. Importar en Vercel. Framework: Next.js. Build: `pnpm build`. Install: `pnpm install` (el repo fija pnpm 11.28.5).
3. Configurar Node 22 LTS o superior en Vercel (el build local se hizo con Node 26; Next 15.5 soporta Node 18.18+).
4. Variables:
   - `NEXT_PUBLIC_APP_URL=https://tu-dominio`
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `OPENAI_API_KEY`, `OPENAI_OCR_MODEL` (opcional)
   - `NEXT_PUBLIC_DEMO_DATA=false` para una tienda real
5. Crear el proyecto Supabase, ejecutar `supabase/migrations/0001_init.sql`, crear usuarios y promover al dueño:
   ```sql
   update public.profiles set role = 'ADMIN' where id = '<uuid>';
   ```
6. Verificar en Auth → URL Configuration el dominio de Vercel.
7. Configurar el bucket `invoices` (la migración lo crea). Es privado; la app sube con RLS y el bucket tiene límite de 10 MB.
8. Hacer un ciclo de staging: login, primera sincronización, venta offline, reconexión, CMR, factura, pago y cierre de caja en dos dispositivos.

### 8.2 Límites y consideraciones de Vercel

- **OCR** es una función Node (`runtime = "nodejs"`, `maxDuration = 60`) y limita el archivo a **4 MB** para respetar el límite de body de las funciones. La duración efectiva depende del plan; si el proveedor OCR tarda más, hay que pasar a una cola (Supabase Edge Function + Storage + webhook) o a un servicio OCR asíncrono. No se debe subir un PDF de 20 MB directo por esta ruta.
- Para archivos grandes: subir a Supabase Storage con URL firmada y enviar esa referencia a una función asíncrona; el formulario manual sigue disponible.
- **Service Worker**: `next.config.mjs` envía `Cache-Control: no-cache` para `/sw.js` y `Service-Worker-Allowed: /`.
- **Cron**: los recordatorios de pago y alertas de vencimiento quedan para v1. Opciones: Vercel Cron (si el plan lo permite) o `pg_cron` de Supabase + Edge Function. No se incluye un cron en esta entrega.
- **Backups**: activar backups/PITR de Supabase y exportar CSV periódicamente; el outbox local no reemplaza un backup.
- **HTTPS**: Vercel lo provee; es requisito para cámara, service worker, Web Share y PWA en iOS.
- **Observabilidad**: se recomienda Sentry/Logtail y alertas de errores de sync; hoy los errores se muestran en UI y en `outbox.lastError`.
- **Dominio**: apuntar un dominio propio; `NEXT_PUBLIC_APP_URL` debe quedar actualizado para metadatos y QR.

### 8.3 PWA en tienda

- Instalar en tablets Android como PWA y fijarla en pantalla completa; en iPhone, agregar a pantalla de inicio (la cámara requiere HTTPS/instalada).
- El POS se usa en horizontal en tablets y en vertical con una mano en teléfono; el carrito se abre como hoja inferior en móvil.
- Hacer una prueba de aceptación en el dispositivo real de la tienda: lector USB/Bluetooth, cámara, impresora térmica si se agrega y red intermitente.

---

## 9. Roadmap por fases

### Fase 0 — Entregable actual (hecho)

- Dominio contable dual bulto/granel, POS offline, carrito mixto, aperturas auditadas, ticket, pedidos con imagen, CMR, OCR con revisión, caja, reportes, roles, PWA, SQL/RLS/trigger y documentación.
- Verificación: 10 tests, typecheck, build, Chrome real y POS offline.

### Fase 1 — MVP para abrir la tienda (2–4 semanas)

Prioridad: lo que se usa el día 1.

- Provisionar Supabase/Vercel y hacer staging con datos reales de la tienda.
- Definir país/moneda/impuestos y si los precios son finales; ajustar tickets/factura.
- Cargar catálogo real, proveedores y stock inicial mediante CMR o importación.
- Capacitación de cajero/bodega y prueba con lector/cámara en el dispositivo real.
- Cierre de caja diario, control de diferencias y respaldo automático.
- Flujo diario: abrir caja → vender → recibir pedidos → OCR/manual → cerrar caja.
- Primeras semanas: revisar semanalmente kardex, mermas, aperturas y márgenes por presentación.

### Fase 2 — v1 (6–10 semanas)

- Devoluciones y anulaciones con nota crédito y reverso de kardex/caja.
- Abonos parciales de CxC, vencimientos, recordatorios automáticos (WhatsApp/plantillas o enlace).
- Pagos a proveedores como tabla inmutable de pagos y conciliación; retenciones si aplican.
- Numeración fiscal/servidor para tickets/facturas; integración con facturación electrónica del país.
- Edición de pedidos en borrador; duplicar pedidos; historial de precios por proveedor.
- Importación/exportación Excel, etiquetas con código de barras y QR por producto.
- Impresión térmica 58/80 mm y PDF además de imagen.
- Sincronización incremental (RPC/Realtime) y resolución de conflictos de caja multidispositivo.
- Endurecer RLS/columnas: vistas/RPC para ocultar costos a cajeros y bodega si el negocio lo pide.
- Tests E2E de dos dispositivos y pruebas de caos de red.

### Fase 3 — v2 (3–6 meses)

- Multi-sucursal/multi-inquilino con `tenant_id` y RLS por tienda.
- Integración con báscula (serial/Bluetooth), etiquetas por lote y trazabilidad de vencimientos.
- Pronóstico de demanda y sugerencias de compra por rotación/margen.
- Portal de proveedores y conciliación de facturas/OC.
- Integración contable (exportación a sistemas contables), tesorería y flujo de caja proyectado.
- WhatsApp: bandeja de conversaciones/automatizaciones sobre la Cloud API ya integrada, y conciliación de costos. El envío con plantillas aprobadas, opt-in, webhook, ventana de 24 h y recordatorios desde la cola ya está implementado; falta la puesta en marcha con credenciales reales de Meta.
- Analítica avanzada: cohortes de clientes, rentabilidad por presentación/categoría, alertas de margen.
- OCR asíncrono con cola, corrección asistida y almacenamiento de originales con retención configurable.

---

## 10. Preguntas abiertas para cerrar antes de producción

1. **País, moneda e impuestos.** ¿Los precios de venta incluyen IVA/impuesto al consumo? ¿Se requiere discriminarlo en el ticket? ¿Qué obligaciones de facturación electrónica aplican (DIAN, SAT, SRI, SIN, etc.) y quién provee el proveedor tecnológico?
2. **Definición de “margen”.** Se implementó margen sobre costo (markup). ¿El dueño espera margen sobre precio de venta? Es un cambio de fórmula y de etiquetas; hay que confirmarlo antes de cargar precios.
3. **Peso real del bulto.** ¿El precio del bulto es fijo aunque pese 39,4 kg en vez de 40? Así se implementó. ¿Se debe ajustar el precio del bulto al peso real o mantenerlo fijo y cargar la diferencia al costo?
4. **Sobreventa offline.** ¿Se acepta vender sin stock local y reconciliar después (modelo actual), o se requiere reservar stock entre dispositivos? Reservar exige conexión o un diseño de cuotas/leases offline.
5. **Cajas por tienda.** ¿Una sola caja abierta por tienda o una por terminal/cajero? Hoy la app permite una por dispositivo; el servidor no impone una única sesión global.
6. **Devoluciones y anulaciones.** ¿Cómo se devuelve un bulto abierto o granel? ¿Se repone al inventario a costo promedio actual o al costo original? Esto define el diseño de notas crédito.
7. **Crédito a clientes.** ¿Crédito simple de contado diferido o con abonos? ¿Se necesitan cupos, avales, vencimientos y recordatorios automáticos?
8. **Facturas de proveedor.** ¿El total de la factura siempre coincide con lo recibido? Si faltan bultos pero la factura llega por el pedido completo, ¿cómo se contabiliza la diferencia? Hoy se guarda la diferencia para revisión.
9. **Numeración.** ¿Se exige numeración fiscal por resolución, series y rangos? Sin eso, la numeración local puede colisionar entre dispositivos.
10. **WhatsApp.** ¿Cuál será el proveedor activo por defecto, Baileys o Meta Cloud API? El módulo ya permite ambos; Meta exige WABA, número verificado, plantillas aprobadas, presupuesto mensual, webhook público y opt-in. Definir quién administra la app de Meta, el System User y la rotación/`ENCRYPTION_KEY` antes de producción.
11. **OCR y privacidad.** ¿Se autoriza enviar facturas a OpenAI, o se requiere un proveedor local/regional? ¿Cuánto tiempo se deben conservar los originales?
12. **Alcance de datos sensibles.** ¿Bodega y cajeros deben ver costos y utilidad? Hoy la interfaz los oculta, pero RLS permite lectura al personal autenticado para el snapshot offline; si se exige secreto, hay que pasar a vistas/RPC con columnas filtradas.
13. **Escala y dispositivos.** ¿Cuántos productos, ventas/día y dispositivos simultáneos? Si crece el historial, hay que migrar el pull completo a incremental.
14. **Infraestructura.** ¿Supabase cloud está aprobado? ¿Hay requisitos de datos en el país o de servidor on-premise?
15. **Operación del día 1.** ¿Se imprimen tickets térmicos? ¿Se usan etiquetas/báscula? ¿Quién carga el catálogo inicial y con qué saldos/costos?
16. **Logo y datos legales.** ¿Se cuenta con logo, NIT/RUC, dirección, teléfonos y pie de ticket definitivos?
17. **Roles reales.** ¿El dueño tendrá un solo usuario o varios administradores? ¿Bodega puede crear proveedores y cambiar precios, o solo el dueño?
18. **Vencimientos.** ¿Los concentrados/insumos manejan fecha de vencimiento o lote del fabricante? Hoy el kardex controla lote físico y peso real, pero no alertas de vencimiento; si aplica, se agrega al lote y a los reportes.

---

## 11. Verificación, aceptación y límites

- Pruebas de dominio: `src/lib/domain/domain.test.ts`, `src/lib/db/seed.test.ts`, `src/lib/ocr/parse.test.ts`.
- Cobertura de aceptación de la adenda: [`ACEPTACION.md`](ACEPTACION.md).
- Capturas reales de Chrome: [`verification/`](../verification/).
- El build de producción y la recarga offline del POS se validaron en este entorno.
- Queda pendiente probar con credenciales reales: Supabase Auth/RLS/sync, bucket de Storage, OpenAI OCR y cámara en dispositivos físicos. No se debe pasar a producción sin ese staging y sin resolver las preguntas de la sección 10 que afecten la contabilidad.

### Anexo A — Cómo se implementó la apertura de bulto

```ts
// src/lib/domain/sales.ts (extracto)
if (plan.plan.needsOpenSacks && !input.confirmOpenSacks) {
  throw new DomainError("NEEDS_OPEN_CONFIRMATION", "...", plan.plan);
}
for (const open of plan.plan.opens) {
  // openSackLot escribe APERTURA_BULTO: qtyBase 0, sacksDelta -1, bulkDelta +peso real
}
```

La confirmación se pide en el checkout; el botón de cobro queda bloqueado hasta marcarla. Cada apertura tiene quién, cuándo, motivo y referencia a la venta.

### Anexo B — Decisión abierta sobre costos por presentación

El requerimiento original pide que el costo de una presentación sea `costo_base × factor`. Para bultos con peso real variable eso no cuadra con el kardex: un bulto de 39,4 kg descuenta 39,4 kg, no 40. La implementación usa:

- **Costo de referencia** (ficha del producto, precios sugeridos): `costo_base × factor`.
- **Costo real de la venta** (utilidad, COGS, reportes): `costo_base × kilos reales consumidos`.

Si el negocio prefiere que la utilidad de bultos use siempre el factor nominal, se puede cambiar, pero el inventario en kg quedaría desalineado con el costo. La decisión recomendada es la actual.
