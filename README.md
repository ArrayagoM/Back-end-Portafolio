# BackProtafolio
Back del portafolio

## Agencia IA (`/agencia/*`)

La agencia de agentes (entrevista → análisis → diseño → desarrollo → QA/SEO/seguridad → revisión) vive en `agencia/`
(ESM, sin dependencias) y se monta en este servidor con `src/routes/agenciaRoutes.js`.

- `GET /agencia/api/llm`, `POST /agencia/api/projects`, `GET /agencia/api/projects/:id/events` (SSE), `GET /agencia/sites/:id/` …
- Modo demo público por defecto (`PUBLIC_DEMO=1`): sin código de acceso usa el motor simulado y límites por IP. Con `ACCESS_CODE` + `X-Access-Code` usa el LLM real (`GROQ_API_KEY`, etc.).
- Datos efímeros en `/tmp` (Vercel). Orígenes permitidos: `AGENCIA_ALLOWED_ORIGINS` o `FRONTEND_URL` (coma) + dominios propios.
- La interfaz está en el portafolio (`/agencia-demo`) y apunta acá con `?api=<url>/agencia`.

## Reseñas (`/api/review/*`)

Solo se muestran reseñas **reales y aprobadas**. Las 52 reseñas de ejemplo que se sembraban al arrancar se eliminaron del código y ya no se muestran ni cuentan para el puntaje.

- `GET /api/review` → reseñas publicadas (`author`, `company`, `content`, `rating`, `createdAt`).
- `GET /api/review/summary` → `{ total, average, distribution, percentages }` calculado solo con aprobadas (`average` es `null` si no hay).
- `POST /api/review` → un cliente deja su reseña: `{ author, company?, email?, rating (1-5), content, startedAt (ms), website (honeypot, vacío) }`. Responde 202 y queda **pendiente**.
- Anti-spam: honeypot, tiempo mínimo de llenado, sin links, máx. 3 por IP por día, tope de 50 pendientes.
- Moderación: llega un email a `REVIEWS_NOTIFY_EMAIL` (o `EMAIL`) con un botón para aprobar o rechazar. También hay un panel en `GET /api/review/panel` (pide la clave).
- Editar estado y borrar: `PATCH/DELETE /api/review/admin/:id` con header `X-Admin-Key`.

Variables nuevas: `REVIEWS_ADMIN_KEY` (obligatoria para moderar, larga y secreta), `REVIEWS_NOTIFY_EMAIL` (opcional), `API_PUBLIC_URL` (opcional, URL pública del backend para los links del email).
