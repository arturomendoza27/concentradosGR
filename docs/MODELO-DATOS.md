# Modelo de datos

El esquema ejecutable está en [`supabase/migrations/0001_init.sql`](../supabase/migrations/0001_init.sql). Es la fuente de verdad del modelo; no se mantiene un `schema.prisma` paralelo para evitar dos definiciones que se desincronicen. Las entidades locales de Dexie (`src/lib/domain/types.ts`) usan los mismos nombres en camelCase y se traducen a snake_case al sincronizar.

## Principios

1. **El kardex es la fuente de verdad del inventario.** `products.stock_sacks_closed`, `stock_closed_base`, `stock_bulk_base` y `avg_cost_base_cents` son proyecciones; en Supabase las mantiene un trigger `BEFORE INSERT` sobre `kardex_movements`. El cliente nunca envía esas cuatro columnas al servidor.
2. **Cada bulto cerrado es un lote físico** (`sack_lots`) con su peso real. Así el kardex cuadra aunque el proveedor entregue 39,4 kg en un bulto nominal de 40 kg.
3. **Unidades:** cantidades en la unidad base del producto (`kg`, `lb` o `unit`) con 6 decimales; dinero en centavos enteros. Los costos unitarios usan centavos por unidad base con 4 decimales para no perder precisión en el promedio ponderado.
4. **Eventos inmutables:** ventas, ítems, pagos, kardex, CMR, movimientos de caja y auditoría se agregan; no se editan. Los catálogos, pedidos, caja, lotes y facturas de proveedor sí tienen estado mutable.
5. **Un proyecto Supabase = una tienda.** No hay `business_id` en esta versión; el aislamiento es por proyecto. Un modelo multi-sucursal requiere agregar `business_id` y políticas por inquilino.

## Diagrama entidad-relación

```mermaid
erDiagram
    CATEGORY ||--o{ PRODUCT : clasifica
    PRODUCT ||--o{ PRESENTATION : "se vende como"
    PRODUCT ||--o{ SACK_LOT : "tiene bultos físicos"
    PRESENTATION ||--o{ SACK_LOT : "tipo de bulto"
    PRODUCT ||--o{ KARDEX_MOVEMENT : "movimientos"
    SUPPLIER ||--o{ PURCHASE_ORDER : recibe
    PURCHASE_ORDER ||--o{ PURCHASE_ORDER_ITEM : contiene
    PRODUCT ||--o{ PURCHASE_ORDER_ITEM : pedido
    PURCHASE_ORDER ||--o{ RECEIPT : "se recibe en"
    SUPPLIER ||--o{ RECEIPT : entrega
    RECEIPT ||--o{ RECEIPT_ITEM : detalla
    RECEIPT ||--o| SUPPLIER_INVOICE : "genera CxP"
    RECEIPT ||--o{ SACK_LOT : "crea lotes"
    PURCHASE_ORDER_ITEM ||--o{ RECEIPT_ITEM : "recibido contra"
    CASH_SESSION ||--o{ SALE : "agrupa"
    CASH_SESSION ||--o{ CASH_MOVEMENT : "movimientos"
    SALE ||--o{ SALE_ITEM : contiene
    SALE ||--o{ SALE_PAYMENT : "se paga con"
    PRODUCT ||--o{ SALE_ITEM : vendido
    PRESENTATION ||--o{ SALE_ITEM : "presentación vendida"
    SALE ||--o{ SACK_LOT : "consume"
    PROFILE ||--o{ AUDIT_LOG : "actor"
    SUPPLIER ||--o{ SUPPLIER_INVOICE : factura
    SUPABASE_USER ||--o{ PROFILE : "auth.users"
```

`SUPABASE_USER` representa `auth.users`; el resto de tablas son del esquema `public`.

## Tablas

### Catálogo

| Tabla | Propósito | Campos clave |
| --- | --- | --- |
| `categories` | Categorías de productos | `id`, `name`, `color` |
| `suppliers` | Proveedores y su WhatsApp | `name`, `contact_name`, `phone`, `active` |
| `products` | Producto y proyecciones de stock | `sku`, `barcode`, `category_id`, `location`, `base_unit`, `sack_weight_nominal`, `stock_sacks_closed`, `stock_closed_base`, `stock_bulk_base`, `avg_cost_base_cents`, `min_stock_base` |
| `presentations` | Formas de venta | `kind` (`SACK`/`BULK`), `factor`, `sale_price_cents`, `markup_percent`, `is_default` |
| `sack_lots` | Bultos físicos cerrados/abiertos/vendidos | `weight_base`, `remaining_weight_base`, `presentation_id`, `received_at`, `status` |
| `kardex_movements` | Libro de inventario | `sequence`, `type`, `qty_base`, `sacks_delta`, `bulk_delta`, `unit_cost_base_cents`, `total_cost_cents`, `avg_cost_after_cents`, saldos duales |
| `attachments` | Metadatos de facturas adjuntas | `name`, `mime_type`, `storage_path` (bucket `invoices`) |

Índices relevantes: `lower(sku)` único, `lower(barcode)` único parcial, `(product_id, status)` y `(product_id, presentation_id, status)` en lotes, `(product_id, created_at)` y `(product_id, sequence)` en kardex.

### Compras y CMR

| Tabla | Propósito | Campos clave |
| --- | --- | --- |
| `purchase_orders` | Pedido a proveedor | `status`, `total_cents`, `version`, `sent_at`, `closed_at` |
| `purchase_order_items` | Líneas pedidas | `sacks`, `bulk_base`, `requested_base`, `unit_cost_base_cents`, `sort_order`, `received_*` |
| `receipts` | Recepción (CMR) por pedido o por OCR | `order_id`, `invoice_number`, `invoice_total_cents`, `inventory_value_cents`, `source`, `attachment_id` |
| `receipt_items` | Lo que realmente llegó | `closed_sacks`, `actual_weight_per_sack_base`, `damaged_sacks`, `damaged_weight_base`, `bulk_base`, `total_base`, `total_cents`, `kind` (`ORDERED`/`EXTRA`) |
| `supplier_invoices` | Cuenta por pagar | `number`, `due_date`, `total_cents`, `paid_cents`, `status`, `receipt_id` |

El total de una línea de recepción se calcula así:

```text
total_base = closed_sacks × actual_weight_per_sack + damaged_weight + bulk_base
inventory_value_cents = round(total_base × costo_real_por_base)
```

Si la factura del proveedor trae un total distinto, `receipts.invoice_total_cents` y `supplier_invoices.total_cents` guardan el total facturado y la diferencia se registra en notas para revisión contable.

### Ventas y caja

| Tabla | Propósito | Campos clave |
| --- | --- | --- |
| `cash_sessions` | Turno de caja | `number`, `status`, `opening_float_cents`, `expected_cash_cents`, `counted_cash_cents`, `difference_cents` |
| `cash_movements` | Movimientos que afectan el efectivo | `type` (`SALE`, `CASH_IN`, `CASH_OUT`), `amount_cents` con signo |
| `sales` | Venta POS | `number`, `cash_session_id`, `subtotal_cents`, `discount_cents`, `total_cents`, `paid_cents`, `credit_cents`, `change_cents`, `payment_status` |
| `sale_items` | Línea de venta (bulto o granel) | `presentation_kind`, `quantity`, `factor`, `unit_price_cents`, `net_cents`, `qty_base`, `unit_cost_base_cents`, `cost_cents`, `profit_cents` |
| `sale_payments` | Medios de pago | `method` (`CASH`, `TRANSFER`, `CREDIT`), `amount_cents` |
| `audit_logs` | Auditoría de acciones críticas | `action`, `entity`, `details`, `actor_id`, `role`, `device_id` |

`sale_items.cost_cents` usa el costo promedio vigente y la cantidad real consumida: el peso real de los lotes para líneas `SACK`, y `quantity × factor` para líneas `BULK`. Por eso la utilidad de bultos y granel es exacta incluso cuando los pesos varían.

### Seguridad

- `profiles` enlaza `auth.users.id` con el rol de la app (`ADMIN`, `CASHIER`, `WAREHOUSE`).
- RLS está habilitado en todas las tablas de negocio.
- La lectura se abre al personal autenticado para permitir el snapshot offline. Las escrituras se restringen por rol: catálogo y compras para dueño/bodega; ventas y caja para dueño/cajero; kardex y lotes para los tres (los efectos de una venta los necesita el cajero).
- Para confidencialidad estricta de costos/utilidad por rol, la siguiente iteración debe exponer vistas o RPC con columnas filtradas, porque RLS no permite ocultar columnas.
- La política de Storage permite leer el bucket `invoices` al personal autenticado y subir/actualizar solo a dueño/bodega.

## Cómo se integró la adenda de bultos y granel

| Concepto solicitado | Implementación | Comentario |
| --- | --- | --- |
| `unidadBase` | `products.base_unit` | `kg`, `lb` o `unit`; se generaliza “granel” a la unidad base |
| `PresentacionVenta.factorConversion` | `presentations.factor` | Base contenida en una unidad vendida |
| `tipo BULTO_COMPLETO / GRANEL` | `presentations.kind` (`SACK`/`BULK`) | Bulto cerrado vs. producto suelto |
| `stockBultosCerrados` | `products.stock_sacks_closed` | Proyección del kardex y de los lotes |
| `stockGranelBase` | `products.stock_bulk_base` | Granel en unidad base |
| Fórmula `bultos × peso + granel` | **Ajustada** a `stock_closed_base + stock_bulk_base` | Cada lote tiene peso real; `sack_weight_nominal` es referencial |
| Peso real variable | `sack_lots.weight_base` | Se registra por bulto recibido |
| `MovimientoKardex.cantidadBase` | `qty_base` con signo | 0 en apertura |
| `cantidadBultos` / `cantidadGranelBase` | `sacks_delta` / `bulk_delta` | Con signo |
| Saldos duales | `balance_sacks_closed`, `balance_closed_base`, `balance_bulk_base`, `balance_total_base` | Visibles en cada fila del kardex |
| `costoUnitarioBase` | `unit_cost_base_cents` | Costo real del movimiento |
| Costo promedio | `avg_cost_after_cents` | Ponderado por base, usando costo real de cada recepción |
| Mermas | `movement_type MERMA_GRANEL` | Solo granel; ajustes negativos de bultos por `AJUSTE_NEGATIVO` |
| Apertura de bulto | `APERTURA_BULTO` | −1 bulto, +peso real a granel, total sin cambio |
| Venta mixta | Varias filas `sale_items` en la misma venta | El planner reserva bultos y abre los no reservados |
| CMR con bultos dañados | `receipt_items.damaged_sacks` / `damaged_weight_base` | No crea lote cerrado; suma granel |
| CMR con productos no pedidos | `receipt_items.kind = 'EXTRA'` | Suma a factura y CxP |

### Conflicto detectado y resuelto

La regla original “stock total = bultos cerrados × peso nominal + granel” deja de ser cierta cuando el proveedor entrega bultos con peso real distinto. Se resolvió así:

- Se conserva el conteo `stock_sacks_closed`.
- Se agrega `stock_closed_base` con la suma del peso real de los bultos cerrados.
- El stock total y el costo promedio usan siempre la suma de kilos reales.
- `sack_weight_nominal` y el factor de la presentación se usan para etiquetas, pedidos, precios de bulto y costo de referencia. La utilidad de una venta de bulto usa el peso real consumido; si todos los bultos pesan lo nominal, ambas fórmulas coinciden.

### Conflicto de presentaciones múltiples

El modelo del usuario tenía un `pesoBultoNominal` en el producto. La adenda también pide presentaciones como `BULTO_40KG` y `BULTO_50KG`. Por eso el tipo de bulto vive en `presentations` y cada lote referencia su `presentation_id`; el producto mantiene `sack_weight_nominal` solo como valor por defecto/referencia. El POS reserva y consume bultos por presentación, no por un saco genérico.

## Operaciones que mantienen la consistencia

1. Toda mutación del cliente ocurre en una transacción Dexie junto con sus filas de kardex, lotes, pagos y outbox.
2. El servidor aplica el trigger de kardex al recibir la fila, sin importar el orden en que llegaron las ventas de otros dispositivos.
3. El costo de salida del servidor se recalcula con el promedio vigente; las líneas de venta conservan el costo con el que se cobraron offline para que la utilidad del ticket no cambie por una recepción concurrente.
4. Un reintento de un documento ya aplicado no vuelve a mover stock: los IDs son UUID generados en el cliente y las tablas inmutables usan `ON CONFLICT DO NOTHING`.

## Lo que falta en el modelo para producción fiscal

- Impuestos por línea (IVA/impuesto al consumo) y precios con/sin impuesto.
- Devoluciones/anulaciones con nota crédito y su reverso de kardex/caja.
- Abonos parciales de cuentas por cobrar (hoy solo existe el crédito simple).
- Numeración fiscal por resolución y serie, con control de rangos.
- Multi-tienda/multi-sucursal con `tenant_id`.
- Facturación electrónica y su estado ante la autoridad tributaria.

Estos puntos están en las preguntas abiertas y el roadmap de [ARQUITECTURA](ARQUITECTURA.md).
