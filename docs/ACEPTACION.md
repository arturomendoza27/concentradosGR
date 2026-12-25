# Matriz de aceptación y evidencia

## Criterios de aceptación de la adenda bulto/granel

| # | Criterio | Implementación / prueba | Estado |
| --- | --- | --- | --- |
| 1 | Un producto con bulto de 40 kg se puede vender como bulto completo o a granel en la misma transacción y el inventario refleja bultos cerrados y granel restante. | `domain.test.ts` → “vende bulto y granel del mismo producto en un ticket…”. El POS y el checkout permiten ambas líneas; la venta descuenta los lotes reales. | Cumple |
| 2 | Si se vende granel sin stock suficiente, el sistema ofrece abrir un bulto (registrado como `APERTURA_BULTO`) y continúa la venta. | `previewSalePlan` detecta faltante, propone lotes no reservados y el checkout exige confirmación. Prueba de dominio y venta de Concentrado Postura del seed. | Cumple |
| 3 | El kardex muestra la composición dual (bultos cerrados + granel kg) en cada movimiento y el costo promedio ponderado en kg es correcto. | Campos `balance_sacks_closed`, `balance_closed_base`, `balance_bulk_base`, `balance_total_base`; pruebas de venta mixta y CMR verifican saldos y `avgCostAfterCents`. | Cumple |
| 4 | Los reportes de utilidad separan claramente ingresos/utilidad de bultos vs. granel. | `buildProfitReport` y pestaña Utilidad de Reportes; prueba de dominio y captura `verification/14-reportes-utilidad.png`. | Cumple |
| 5 | La recepción de pedidos permite registrar bultos dañados como granel y pesos reales variables. | CMR con `actualWeightPerSackBase`, `damagedSacks`, `damagedWeightBase`; prueba de dominio y página `/recepcion/[orderId]`. | Cumple |
| 6 | Todo funciona offline y se sincroniza respetando la estrategia de conflictos definida. | Dominio local + outbox + SW. En Chrome real se cargó `/pos` sin red. La sincronización con Supabase está implementada y documentada, pero no se probó contra un proyecto real por falta de credenciales. | Parcialmente verificado (offline sí; backend pendiente de staging) |

## Criterios generales del sistema

| Requisito | Evidencia |
| --- | --- |
| POS rápido con bulto/granel y cantidades decimales | Capturas `03-pos.png`, `04-pos-cart.png`, `05-checkout.png`; teclado táctil para granel en `ProductPickerModal`. |
| Apertura de bulto auditada y con confirmación | `sales.ts` (`NEEDS_OPEN_CONFIRMATION`), check en checkout, kardex `APERTURA_BULTO`. |
| Ticket y compartir por WhatsApp | `renderTicketImage`, `TicketModal`, `shareImageToWhatsApp`, QR con `qrcode`. Captura `06-ticket.png`. |
| Imagen de pedido tipo factura | `renderOrderImage`, `OrderImageModal`. Captura `10-order-image.png`. |
| CMR con diferencias, no pedidos y factura | `purchases.ts` (`receiveShipment`), página CMR, pruebas de dominio. |
| OCR con revisión humana + factura original | `/api/ocr`, Tesseract fallback, formulario de revisión. La página está verificada; la llamada real a OCR no se ejecutó por falta de clave. |
| Caja con apertura/cierre/arqueo | `cash.ts`, pruebas de dominio, captura `13-caja.png`; cierre con diferencia exige nota. |
| Reportes + CSV | Pestañas de Reportes, `downloadCsv`; capturas `14` y `15`. |
| PWA | `manifest.webmanifest`, `sw.ts`, precache generado, fallback offline `/~offline`; captura `17-pos-offline.png`. |
| Roles | `permissions.ts`, navegación, guards, RLS SQL. |
| Auditoría | `auditLogs` en cada operación crítica; pestaña Auditoría de Reportes. |
| Kardex valorizado y utilidad separada | Reportes y ficha del producto; SQL trigger. |
| CRUD de productos con ubicación | Formulario de producto (`location`), ficha y columna en el esquema SQL. |
| POS usable con una mano | Verificación en viewport 390×844: sin desbordamiento horizontal, carrito como hoja inferior y botones de 44 px o más. |

## Criterios de aceptación de la integración WhatsApp

| # | Criterio | Evidencia | Estado |
| --- | --- | --- | --- |
| 1 | Vinculación por QR con Baileys y sesión persistente | `/session/qr` real generó un payload de 277 caracteres; `useMultiFileAuthState` sobre volumen; QR verificado en Chrome real. | Cumple; falta escanear con cuenta real |
| 2 | El QR se renueva y la UI escucha estado en tiempo real | SSE del bridge a través del proxy + polling de respaldo; Chrome mostró “Tiempo real activo” y QR 280×280. | Cumple; el refresco visual de 20 s no se dejó correr varios ciclos |
| 3 | Envío de texto, imagen y PDF por API | Endpoints, validación, rate limit y pruebas unitarias; envío de texto sin sesión devuelve 409. | Implementado; no se envió a un número real |
| 4 | Cola offline con reintentos y logs | `whatsappService` + Dexie + `whatsappLogs`; Chrome encoló un recordatorio con opt-in. | Cumple; drenado real pendiente de cuenta vinculada |
| 5 | Integración en ticket, pedido, CMR y recordatorios | Botones en `TicketModal`, `OrderImageModal`, detalle de pedido y Reportes; `SendWhatsAppButton` reutilizable. | Implementado; solo el flujo de Cuentas por cobrar se clickeó en Chrome |
| 6 | Imagen tipo factura / ticket | Canvas en flujos reales + ejemplo `next/og` verificado (PNG 900×1200). | Cumple |
| 7 | SQL/RLS de contacts, logs y sesiones | `supabase/migrations/0002_whatsapp.sql`. | Implementado; no ejecutado en Supabase |
| 8 | Despliegue separado de Vercel | Dockerfile, compose y guías Railway/Render/Fly/VPS. | Documentado; no se desplegó |
| 9 | Seguridad y advertencias legales | Token, auth Supabase, roles, Origin, rate limit, opt-in, secretos; riesgos y migración a API oficial documentados. | Cumple; opt-in se valida en la PWA, no en el bridge |

## Criterios de aceptación del proveedor Meta Cloud API

| # | Criterio | Evidencia | Estado |
| --- | --- | --- | --- |
| 1 | Selector de modo Baileys/Meta con un solo proveedor activo, confirmación y auditoría | `whatsapp_config.mode`, selector superior y diálogo de confirmación; `WHATSAPP_MODE_CHANGED` en `audit_logs`. | Cumple en código/build; auditar contra Supabase real pendiente |
| 2 | Configuración cifrada y validada | AES-256-GCM + `ENCRYPTION_KEY`; el token se prueba con `GET /{phone_number_id}` antes de guardar; `GET /config` no devuelve secretos; RLS impide lectura directa. | Cumple en pruebas unitarias; sin credenciales reales |
| 3 | Webhook GET/POST con HMAC y rate limit | `/api/whatsapp/webhook`, verify token en tiempo constante, firma `X-Hub-Signature-256` sobre cuerpo crudo, rate limit en memoria y actualización de logs/inbound. | Cumple en pruebas de firma/build; webhook Meta real pendiente |
| 4 | Envío texto/imagen/PDF y soporte de plantillas | `metaWhatsAppService`, subida de medios y envío con `media_id`, plantillas con cabecera/cuerpo; pruebas con `fetch` mockeado. | Cumple con mocks; no se envió por Meta real |
| 5 | Ventana de 24 h y bloqueo sin plantilla | `route-info` + dispatcher revisan `whatsapp_inbound_messages`/`contacts.last_inbound_at`; sin plantilla aprobada fuera de ventana devuelve `META_TEMPLATE_REQUIRED`. | Cumple en código; requiere prueba de extremo a extremo |
| 6 | Gestor de plantillas | Listado, sincronización, creación, asociación por caso de uso y edición/reenvío de rechazadas; tabla `whatsapp_templates`. | Cumple en código/UI; aprobación real pendiente |
| 7 | Cola offline, dispatcher y logs por proveedor | La cola envía a `/api/whatsapp/dispatch`; se guarda `provider`, `meta_message_id`, plantilla y `delivery_status`; migración Dexie v3 y SQL. | Cumple en typecheck/build; drenado Meta real pendiente |
| 8 | Costos/avisos y contador mensual | Tarjetas de costos/reglas Meta, nota de costo en el botón y contador local por categoría/mes en el dashboard. | Cumple; no calcula importes ni factura |
| 9 | Documentación y staging | `WHATSAPP-META.md` con WABA, webhook, plantillas sugeridas, variables, seguridad, costos, troubleshooting y checklist. | Cumple |

## Pruebas ejecutadas

```text
PWA (Vitest):
Test Files  9 passed (9)
Tests       39 passed (39)

  ✓ 7 pruebas de dominio (venta mixta, aperturas, CMR, caja)
  ✓ 1 prueba de consistencia del seed
  ✓ 2 pruebas del parser OCR
  ✓ 4 pruebas de normalización E.164/contactos de WhatsApp
  ✓ 5 pruebas de cifrado AES-256-GCM
  ✓ 3 pruebas de firma HMAC del webhook
  ✓ 8 pruebas del servicio Graph API para Meta (mocks)
  ✓ 3 pruebas de mapeo/validación de plantillas
  ✓ 6 pruebas del plan de plantillas del dispatcher (cabecera, variables, componentes)

Bridge:
  8/8 pruebas (phone, rate-limit, media)
```

- `tsc --noEmit`: sin errores (PWA y wa-bridge).
- `next build`: compilado, 17 páginas prerenderizadas y las rutas API `/api/whatsapp/[...path]`, `/api/whatsapp/image`, configuración/plantillas/webhook/dispatch/route-info/logs de Meta; service worker generado.
- `wa-bridge`: `npm run build` correcto, `/health`, auth, QR real, cancelación de pairing, `logout` con QR activo, rate limit 20→429, pruebas de envío sin sesión.
- Chrome real (Playwright core + Chrome del sistema): login demo, POS mixto, checkout, ticket, kardex, pedido con imagen, CMR, OCR, caja, reportes, ajustes, service worker y POS sin conexión. Un segundo recorrido abrió el formulario de nuevo pedido, el alta de producto con ubicación y la pantalla CMR con “Llenar lo pedido” y producto no pedido; 0 errores de página.
- Chrome real con bridge local y `WA_DEV_ALLOW_UNAUTHENTICATED`: página de configuración de WhatsApp, QR, modal de envío con opt-in, cola local y render OG. Capturas `26-whatsapp-qr.png`, `28-whatsapp-send-modal.png`, `29-whatsapp-queue.png` y `30-og-ticket.png`. En el build final con la bandera deshabilitada se verificó la vista de activación (`31-whatsapp-disabled.png`).
- Chrome real para el panel Meta con `NEXT_PUBLIC_META_WHATSAPP_ENABLED=true` y respuestas de `/api/whatsapp/config` y `/api/whatsapp/meta/templates` simuladas: modo Meta activo, credenciales de ejemplo, plantillas aprobadas/rechazadas, botón de edición y contador del dashboard. Capturas `32-whatsapp-meta.png`, `33-whatsapp-meta-templates.png` y `34-whatsapp-usage.png`; 0 errores de página. No sustituye la prueba contra Meta real.
- Chrome real en viewport móvil 390×844: login, dashboard, POS, selector de producto y carrito como hoja inferior; desbordamiento horizontal 0 px.
- Errores de página en la corrida final: **0**. Durante la prueba offline, Next emite un aviso de prefetch RSC fallido (esperado al navegar sin red); no impide cargar el POS y operar.

## Lo que falta probar antes de un go-live

1. Supabase real: login, RLS con los tres roles, sincronización, trigger de kardex, Storage, `contacts`/`whatsapp_logs`/`wa_sessions` y RLS de estas tablas.
2. OpenAI real con imagen y PDF; precisión del OCR y manejo de facturas de distintos proveedores.
3. Cámara en Android/iOS; lector USB/Bluetooth en la tablet de la tienda.
4. Dos dispositivos simultáneos: venta offline concurrente, apertura de caja, recepciones y pagos.
5. Volumen real: productos, ventas, tiempo de pull completo y almacenamiento local.
6. WhatsApp real: escanear con una cuenta dedicada, enviar a un número de prueba, verificar entrega/lectura, revocar desde el teléfono y probar en el hosting del bridge con volumen persistente.
7. Meta Cloud API real: app/WABA/número, System User token, `SUPABASE_SERVICE_ROLE_KEY`, `ENCRYPTION_KEY`, webhook HTTPS verificado y suscrito, cuatro plantillas aprobadas, envío real, estados `delivered`/`read`, inbound/ventana de 24 h y errores de token. El checklist está en `docs/WHATSAPP-META.md`.
8. RLS y service role de `whatsapp_config`, `whatsapp_templates`, `whatsapp_inbound_messages` y columnas de proveedor en `whatsapp_logs` contra Supabase real.
9. Pruebas de impresión térmica si se decide agregarla.

## Decisión de alcance

La entrega prioriza que el POS, el kardex y el CMR sean correctos y usables sin internet. La facturación electrónica fiscal, devoluciones, abonos parciales y pagos a proveedores como eventos inmutables quedaron fuera de esta versión y documentados en el roadmap. WhatsApp ofrece ahora dos proveedores opcionales: Baileys (no oficial, requiere cuenta dedicada) y Meta Cloud API (oficial, con WABA, webhook, plantillas, costos y verificación). El modo activo se elige en Configuración → WhatsApp; el proveedor oficial requiere staging y credenciales reales antes de producción.
