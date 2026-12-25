# wa-bridge

Microservicio Node.js que mantiene una sesión de **WhatsApp Web con Baileys** para la PWA de ConcentradosGR/TiendaControl. Permite vincular una cuenta por **código QR** y enviar mensajes de texto, imágenes y documentos a contactos individuales.

> **No es una integración oficial de WhatsApp/Meta.** Está sujeto a los Términos de Servicio de WhatsApp y puede provocar restricciones o bloqueos de la cuenta. Usa una **cuenta dedicada al negocio**, nunca la cuenta personal principal. La alternativa oficial es la [WhatsApp Business Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api).
>
> **Modo Meta en la PWA:** la WhatsApp Business Cloud API oficial se implementa directamente en los Route Handlers de Next.js (`/api/whatsapp/dispatch`, `/api/whatsapp/webhook`), con credenciales cifradas y webhook firmado. **No usa este microservicio.** `wa-bridge` solo se necesita cuando el proveedor activo es Baileys; ambas opciones conviven y se eligen en Configuración → WhatsApp. Guía: [`docs/WHATSAPP-META.md`](../docs/WHATSAPP-META.md).

Versión de Baileys: `@whiskeysockets/baileys` **7.3.1** (usa >= 7.2.2 por los avisos de seguridad del proyecto).

## Arquitectura

```mermaid
flowchart LR
    PWA["PWA Next.js<br/>cola IndexedDB + SSE"] -->|"Bearer Supabase + HTTPS"| PROXY["Proxy Next.js<br/>/api/whatsapp/*"]
    PROXY -->|"Bearer WA_BRIDGE_TOKEN"| BRIDGE["wa-bridge<br/>Fastify + Baileys"]
    BRIDGE -->|"WebSocket"| WA["WhatsApp Web"]
    BRIDGE -->|"service role (solo metadatos)"| SUPA["Supabase<br/>wa_sessions"]
    BRIDGE <-->|"volumen persistente"| VOL["auth_info/"]
```

El token del bridge **no** se expone al navegador. En producción la PWA habla con su propio proxy de Next.js, que verifica la sesión de Supabase y luego inyecta el token server-side.

## Estructura

```text
wa-bridge/
  src/
    index.ts              # Fastify, CORS, logging, seguridad y arranque
    config.ts             # variables de entorno validadas con Zod
    auth.ts               # token compartido + verificación de Origin
    baileys.ts            # WhatsAppManager: QR, envío, logout, reconexión
    session-meta.ts       # metadatos + limpieza del volumen
    supabase-meta.ts      # espejo opcional de wa_sessions
    routes/session.ts     # /session/status, /qr, /events, /logout, /pairing/stop
    routes/messages.ts    # /messages/send, /send-image, /send-document, /status
    utils/phone.ts        # E.164
    utils/media.ts        # base64/URL, HTTPS, bloqueo de IP privadas, tamaño
    utils/rate-limit.ts   # 20 mensajes/min por actor
  tests/                  # phone, rate-limit y media
  Dockerfile
  docker-compose.yml
  .env.example
```

## Inicio local

```bash
cd wa-bridge
npm install
cp .env.example .env
# genera un secreto real: openssl rand -hex 32
npm run dev
```

El bridge escucha por defecto en `http://localhost:8080`. `GET /health` es público; el resto exige:

```http
Authorization: Bearer <WA_BRIDGE_TOKEN>
```

Para el entorno local de la PWA se recomienda usar un token distinto al de producción.

### Variables de entorno

| Variable | Default | Uso |
| --- | --- | --- |
| `PORT` | `8080` | Puerto HTTP |
| `HOST` | `0.0.0.0` | Interfaz de escucha |
| `WA_BRIDGE_TOKEN` | — | **Obligatorio**. Secreto compartido con el proxy de Next.js. Mínimo 16 caracteres; usa 32+ bytes aleatorios |
| `WA_ALLOWED_ORIGINS` | vacío | Orígenes exactos permitidos si un navegador llama directo al bridge. La PWA no lo necesita |
| `WA_AUTH_DIR` | `./auth_info` | Carpeta de credenciales de Baileys; debe ser un volumen persistente |
| `WA_SESSION_ID` | `default` | Id de la fila `wa_sessions` |
| `WA_LOG_LEVEL` | `info` | `fatal/error/warn/info/debug/trace/silent` |
| `WA_SUPABASE_URL` | vacío | Opcional; activa el espejo de metadatos |
| `WA_SUPABASE_SERVICE_ROLE_KEY` | vacío | Solo en el bridge; **nunca** en la PWA |
| `WA_RATE_LIMIT_MAX` | `20` | Mensajes por ventana |
| `WA_RATE_LIMIT_WINDOW_MS` | `60000` | Ventana de rate limit |
| `WA_MEDIA_MAX_BYTES` | `8388608` | Tamaño máximo de imagen/PDF (8 MB) |
| `WA_MAX_BODY_MB` | `16` | Límite del cuerpo JSON de Fastify |
| `WA_PAIRING_IDLE_MS` | `300000` | Tras este tiempo sin `/session/qr`, se detiene la rotación de QR si no hay sesión vinculada |
| `WA_PAIRING_WAIT_MS` | `15000` | Espera máxima de `/session/qr` por un QR |
| `WA_RECONNECT_BASE_MS` | `2000` | Base del backoff de reconexión |
| `WA_RECONNECT_MAX_MS` | `60000` | Tope del backoff |
| `WA_AUTO_CONNECT` | `true` | Reintentar con las credenciales existentes al arrancar |
| `WA_MEDIA_HOST_ALLOWLIST` | vacío | Hosts públicos HTTPS permitidos para `imageUrl`/`pdfUrl`. Vacío = cualquier host público |
| `WA_SSE_KEEPALIVE_MS` | `15000` | Ping SSE |

## API

### Sesión

| Método | Ruta | Uso |
| --- | --- | --- |
| `GET` | `/session/status` | Snapshot sin QR: `status`, `phoneNumber`, `pushName`, `linkedAt`, `lastError` |
| `GET` | `/session/qr` | Inicia/continúa la vinculación y devuelve el snapshot con `qr`. Espera hasta `WA_PAIRING_WAIT_MS` |
| `GET` | `/session/events` | SSE con `event: update` y snapshots completos (incluye QR). Keepalive `: ping` |
| `POST` | `/session/logout` | Cierra sesión, limpia credenciales y deja el estado en `disconnected`. El siguiente QR es nuevo |
| `POST` | `/session/pairing/stop` | Extra: cancela un intento de vinculación cuando el admin cierra el modal |

Estados: `disconnected`, `connecting`, `waiting_qr`, `connected`, `logged_out`, `error`.

- El QR lo emite Baileys por `connection.update`; el bridge lo publica por SSE y por `/session/qr`. La PWA hace polling de respaldo cada 2,5 s, porque el QR rota cada ~20 s.
- Si WhatsApp cierra la sesión (`DisconnectReason.loggedOut`), se borra el contenido de `auth_info/` y se vuelve a pedir QR.
- La reconexión usa backoff exponencial con jitter; los códigos permanentes (`forbidden`, `multideviceMismatch`, `connectionReplaced`) paran el reintento y quedan como `error` visible.
- `loginFailure` de v7 se loguea y se expone como `lastError`; casos bloqueados/limitados no se reintentan en bucle.

### Mensajes

```http
POST /messages/send
Authorization: Bearer <token>
Content-Type: application/json

{ "to": "573001234567", "text": "Hola", "messageId": "job-uuid-opcional" }
```

```http
POST /messages/send-image
{ "to": "573001234567", "base64": "...", "caption": "...", "mimetype": "image/png", "messageId": "..." }
# o { "to": "...", "imageUrl": "https://..." }
```

```http
POST /messages/send-document
{ "to": "...", "base64": "...", "filename": "factura.pdf", "caption": "...", "messageId": "..." }
# o { "to": "...", "pdfUrl": "https://..." }
```

`GET /messages/status/:messageId` devuelve el último estado en memoria (`queued`, `sent`, `delivered`, `read`, `played`, `failed`, `unknown`). El mapa se pierde al reiniciar el proceso. La PWA guarda los estados en su log local/Supabase.

`messageId` es opcional; si se envía, se usa como id de Baileys para que un reintento del cliente no genere un mensaje distinto. La PWA envía el id de su job.

Validaciones y límites:

- `to` se normaliza a dígitos E.164 (8–15 dígitos). Se envía al JID `<digitos>@s.whatsapp.net` (solo chats individuales).
- Texto máximo 4096 caracteres; caption 1024.
- Medios: base64 o URL pública HTTPS; máximo 8 MB en el bridge.
- `imageUrl`/`pdfUrl`: solo HTTPS, sin credenciales, bloques de IP privadas/documentación/reservadas, redirecciones verificadas y allowlist opcional. Para pruebas locales usa base64.
- Rate limit por actor: el proxy envía `x-wa-actor-id`; si se llama directo, se usa la IP. Al exceder: `429 RATE_LIMITED` y `Retry-After`.

Respuesta de envío:

```json
{ "ok": true, "messageId": "AB12...", "status": "sent", "to": "573001234567", "timestamp": "..." }
```

## Seguridad

- `WA_BRIDGE_TOKEN` obligatorio; comparación en tiempo constante. El bridge no arranca sin él.
- Verificación de `Origin` si el header está presente. Con `WA_ALLOWED_ORIGINS` vacío, un navegador no puede llamar directo; el proxy server-side sí puede.
- `auth_info/` contiene claves de larga vida. Está en el volumen persistente y no se expone por API. No lo subas a Git.
- El bridge usa la `service role` de Supabase **solo** para `wa_sessions`. La clave no se envía a la PWA.
- Los endpoints de vinculación y cierre de sesión son solo para `ADMIN` en el proxy de Next.js; `status` y envío aceptan personal autenticado.
- Logs Pino; se redacta `authorization`.
- Un solo proceso/replicado. No compartas `auth_info/` entre varias instancias ni escales horizontalmente el servicio.

## Despliegue

### Railway (recomendado para empezar)

1. Crea un servicio desde el repositorio, usando `wa-bridge/` como Root Directory y el `Dockerfile` incluido.
2. Variables: `WA_BRIDGE_TOKEN`, `WA_AUTH_DIR=/app/auth_info`, `PORT=8080`, `WA_LOG_LEVEL=info`, y opcionalmente `WA_SUPABASE_URL`/`WA_SUPABASE_SERVICE_ROLE_KEY` y las de límites.
3. Añade un **volumen persistente** montado en `/app/auth_info`. Sin volumen, cada redeploy pide QR.
4. Configura el healthcheck en `/health`. Deja **1 réplica**.
5. Genera un dominio HTTPS y copia la URL en `WA_BRIDGE_URL` del proyecto Vercel.
6. Verifica desde Vercel que el proxy alcanza el bridge; no necesitas abrir el bridge a navegadores.

### Render

- Crea un **Web Service** tipo Docker con `wa-bridge/` como context, `Dockerfile`, healthcheck `/health`.
- Añade un **Disk** (plan de pago) montado en `/app/auth_info`; en el servicio usa `WA_AUTH_DIR=/app/auth_info`.
- Variables y 1 réplica. El disk debe estar attachado antes de escanear el QR.

### Fly.io

```bash
cd wa-bridge
fly launch --dockerfile Dockerfile --no-deploy
fly volumes create wa_auth --size 1 --region <tu-region>
# añade a fly.toml:
# [mounts]
#   source = "wa_auth"
#   destination = "/app/auth_info"
# y una sola machine (min_machines_running = 1, sin autoescalado)
fly secrets set WA_BRIDGE_TOKEN=<token> WA_AUTH_DIR=/app/auth_info
fly deploy
fly scale count 1
```

El `fly.toml` no se incluye porque depende de la región y de la app; el montaje y el replicado único son la parte crítica.

### VPS con Docker Compose

```bash
cd wa-bridge
cp .env.example .env
# edita .env y garantiza que WA_BRIDGE_TOKEN coincida con Vercel
docker compose up -d --build
docker compose logs -f wa-bridge
```

El volumen `wa_auth` conserva `auth_info/`. El contenedor corre como usuario `node` (uid 1000); si usas un bind mount propio, asegúrate de que ese uid pueda escribir en la carpeta.

### Reverse proxy, SSE y buffering

Si pones Nginx delante del bridge, habilita streaming para SSE (el frontend usa SSE a través del proxy de Next.js):

```nginx
location /session/events {
  proxy_pass http://127.0.0.1:8080;
  proxy_http_version 1.1;
  proxy_set_header Connection "";
  proxy_set_header Authorization $http_authorization;
  proxy_buffering off;
  proxy_cache off;
  proxy_read_timeout 3600s;
}
```

Si el frontend llama directo al bridge desde el navegador (no es la configuración recomendada), define `WA_ALLOWED_ORIGINS=https://tu-dominio` y usa el token solo en el servidor; no pongas `WA_BRIDGE_TOKEN` con prefijo `NEXT_PUBLIC_`.

### Vercel (frontend)

```env
WA_BRIDGE_URL=https://wa-bridge.tu-dominio.com
WA_BRIDGE_TOKEN=<mismo secreto que el bridge>
NEXT_PUBLIC_WHATSAPP_ENABLED=true
NEXT_PUBLIC_APP_URL=https://tu-dominio
```

Aplica `supabase/migrations/0002_whatsapp.sql` y vuelve a desplegar. La PWA no puede desplegar ni mantener este proceso: Vercel no soporta WebSockets/sesiones persistentes de Baileys.

## Protocolo de QR y persistencia

1. La PWA (admin) llama `GET /session/qr` a través del proxy.
2. El bridge crea un socket Baileys con `useMultiFileAuthState(auth_info)`.
3. Baileys emite `connection.update.qr`; el bridge guarda el string, lo publica por SSE y lo devuelve.
4. La PWA pinta el QR con `qrcode` y lo refresca al recibir nuevos eventos o por polling.
5. Al escanear, WhatsApp cierra con `restartRequired` y Baileys reconecta; el bridge crea un socket nuevo y abre la sesión.
6. `connection.update.open` obtiene `sock.user`, el número y el pushName; se persisten `session-meta.json` y (si Supabase está configurado) `wa_sessions`.

`useMultiFileAuthState` está marcado como *deprecado* en Baileys 7 para producción; el proyecto lo usa porque es el requisito y funciona con un volumen persistente. Si se necesita más de un proceso o consistencia transaccional, migra a `useSqliteAuthState` y monta el archivo SQLite en el volumen.

## Mensajes entrantes

Esta entrega es de envío. Baileys ya queda conectado y el socket emite eventos; la fase 2 puede escuchar `messages.upsert`, normalizar contenido con `normalizeMessageContent`, asociar JIDs a contactos y publicar los mensajes en una tabla `whatsapp_inbox`. No se implementa ni se almacena contenido entrante todavía.

## Pruebas

```bash
npm test          # phone, rate-limit y media
npm run typecheck
npm run build
```

Las pruebas no conectan a WhatsApp ni requieren sesión. La verificación del QR se hizo en local con una sesión sin vincular; no se debe versionar `auth_info/`. La imagen Docker no se construyó en el entorno de desarrollo (Docker no estaba disponible), aunque el Dockerfile y el `npm run build` fueron revisados/ejecutados; haz el primer `docker build` en un entorno con Docker antes de producción.

## Solución de problemas

- **El QR no aparece:** revisa logs del bridge; puede haber un `loginFailure`, un bloqueo de red o un QR expirado. `WA_LOG_LEVEL=debug` ayuda; no publiques el QR.
- **`logged_out`:** la cuenta quitó el dispositivo o WhatsApp revocó la sesión; el bridge limpió las credenciales. Vuelve a vincular.
- **`connectionReplaced`:** otra instancia usa las mismas credenciales. No escales el servicio y no compartas el volumen.
- **No llegan mensajes:** la PWA debe estar abierta para drenar la cola de IndexedDB. El bridge no almacena la cola de la PWA.
- **`BODY_TOO_LARGE`:** reduce la imagen/PDF o usa una URL pública. La cola offline de la PWA limita a 2,5 MB para respetar el límite de funciones de Vercel.
