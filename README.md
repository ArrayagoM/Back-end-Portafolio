# BackProtafolio
Back del portafolio

## Agencia IA (`/agencia/*`)

La agencia de agentes (entrevista → análisis → diseño → desarrollo → QA/SEO/seguridad → revisión) vive en `agencia/`
(ESM, sin dependencias) y se monta en este servidor con `src/routes/agenciaRoutes.js`.

- `GET /agencia/api/llm`, `POST /agencia/api/projects`, `GET /agencia/api/projects/:id/events` (SSE), `GET /agencia/sites/:id/` …
- Modo demo público por defecto (`PUBLIC_DEMO=1`): sin código de acceso usa el motor simulado y límites por IP. Con `ACCESS_CODE` + `X-Access-Code` usa el LLM real (`GROQ_API_KEY`, etc.).
- Datos efímeros en `/tmp` (Vercel). Orígenes permitidos: `AGENCIA_ALLOWED_ORIGINS` o `FRONTEND_URL` (coma) + dominios propios.
- La interfaz está en el portafolio (`/agencia-demo`) y apunta acá con `?api=<url>/agencia`.

### Auditorías de seguridad, fase 1 (`/agencia/api/engagements`)

Auditorías pasivas para clientes, con autorización firmada y revisión humana de cada hallazgo. Solo para el operador.

- **Activación:** definir `PENTEST_OPERATOR_CODE` (un código largo). Sin esa variable toda la sección responde 503. Cada pedido lleva la cabecera `X-Operator-Code`; 5 errores en 10 minutos bloquean la IP.
- **Datos del auditor en la carta y el informe:** `PENTEST_OPERATOR_NAME`, `PENTEST_OPERATOR_BRAND`, `PENTEST_OPERATOR_EMAIL`.
- **Orden obligatorio:** alcance → carta firmada registrada → dominio verificado → fase pasiva → revisar hallazgos → informe. Fuera de la ventana de fechas no corre nada. La fase activa no existe todavía.

| Método y ruta | Qué hace |
|---|---|
| `POST /engagements` | Crea la auditoría: `{ client:{name, contactName, contactEmail, emergencyPhone?}, targets:[dominios], window:{start, end}, exclusions?, notes? }` |
| `GET /engagements` · `GET /engagements/:id` | Lista y detalle (estado, bloqueos, instrucciones de verificación por dominio) |
| `GET /engagements/:id/authorization` | Modelo de carta en Markdown para que firme el cliente (revisarla con un abogado) |
| `POST /engagements/:id/authorization` | Registra la carta firmada: `{ signedByName, signedByRole, signedAt:'AAAA-MM-DD', documentSha256, receivedBy }` (`sha256sum carta.pdf`) |
| `POST /engagements/:id/verify` | `{ domain }`: busca el código en el TXT `_agencia-audit.<dominio>` o en `/.well-known/agencia-audit.txt` |
| `POST /engagements/:id/passive` | Corre la fase pasiva: SPF, DMARC, CAA, certificado TLS, redirección a HTTPS, cabeceras de seguridad, cookies y security.txt |
| `PATCH /engagements/:id/findings/:fid` | `{ status: 'confirmado' \| 'descartado' \| 'pendiente', note }` (descartar exige motivo) |
| `GET /engagements/:id/report?format=md\|html` | Informe con solo los hallazgos confirmados, CVSS 3.1 y referencia OWASP WSTG. Con pendientes responde 409 (`&borrador=1` para un borrador marcado) |

**Dónde se guarda:** en la misma MongoDB del backend (`URL_DEPLOY`), colección `pentest_engagements`, sin costo extra. Sin `URL_DEPLOY` se guarda en archivos (`DATA_DIR`), solo para desarrollo. Cada cambio lleva número de versión: si dos pedidos tocan la misma auditoría a la vez, el segundo recibe 409 en vez de pisar al primero. La bitácora está encadenada con SHA-256: si alguien la edita a mano en la base, la auditoría se frena y no se emite informe.

**Informe:** portada, resumen ejecutivo en lenguaje simple (armado con reglas fijas, no con IA), nivel de riesgo general, plan de corrección por plazos (ya / 30 días / 90 días), tabla de hallazgos con referencia H-01, H-02…, detalle con qué significa para el negocio, evidencia y corrección, y anexos (autorización, metodología, controles revisados, limitaciones, declaración firmada del auditor y huella final de la bitácora). La versión HTML está preparada para imprimir a PDF en A4 desde el navegador.

Limitaciones: la carta de autorización es un modelo y tiene que revisarla un abogado antes de usarla con clientes. Todavía no se probó contra un sitio real de punta a punta. La fase pasiva puede tardar más que el límite de tiempo de una función de Vercel en planes chicos si se cargan muchos dominios.

Tests: `npm run test:agencia` (sin red).

## Reseñas (`/api/review/*`)

Solo se muestran reseñas **reales y aprobadas**. Las 52 reseñas de ejemplo que se sembraban al arrancar se eliminaron del código y ya no se muestran ni cuentan para el puntaje.

- `GET /api/review` → reseñas publicadas (`author`, `company`, `content`, `rating`, `createdAt`).
- `GET /api/review/summary` → `{ total, average, distribution, percentages }` calculado solo con aprobadas (`average` es `null` si no hay).
- `POST /api/review` → un cliente deja su reseña: `{ author, company?, email?, rating (1-5), content, startedAt (ms), website (honeypot, vacío) }`. Responde 202 y queda **pendiente**.
- Anti-spam: honeypot, tiempo mínimo de llenado, sin links, máx. 3 por IP por día, tope de 50 pendientes.
- Moderación: llega un email a `REVIEWS_NOTIFY_EMAIL` (o `EMAIL`) con un botón para aprobar o rechazar. También hay un panel en `GET /api/review/panel` (pide la clave).
- Editar estado y borrar: `PATCH/DELETE /api/review/admin/:id` con header `X-Admin-Key`.

Variables nuevas: `REVIEWS_ADMIN_KEY` (obligatoria para moderar, larga y secreta), `REVIEWS_NOTIFY_EMAIL` (opcional), `API_PUBLIC_URL` (opcional, URL pública del backend para los links del email).
