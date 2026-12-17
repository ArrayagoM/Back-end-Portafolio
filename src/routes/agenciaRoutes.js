// Agencia IA montada dentro de este backend, en /agencia/*  (p. ej. POST /agencia/api/projects).
//
// El código de la agencia (carpeta /agencia, ESM y sin dependencias) trae su propio servidor HTTP; acá se le
// pasan las peticiones tal cual (server.emit('request')) y se resuelve lo que el entorno serverless necesita:
//  - modo demo público ACTIVADO por defecto: sin clave de acceso usa el LLM simulado, con límites por IP;
//  - datos de la oficina en /tmp (efímero en Vercel); la oficina es una demostración, no almacena nada importante;
//  - las auditorías de seguridad (clientes, cartas firmadas, hallazgos) SÍ se guardan: en la misma MongoDB del
//    backend (URL_DEPLOY), colección pentest_engagements. Sin URL_DEPLOY quedan en archivos (solo para desarrollo);
//  - CORS con lista de orígenes permitidos (la interfaz vive en el portafolio, no en este servidor).
const { Router } = require('express');

const router = Router();

const DEFAULT_ORIGINS = ['https://new-protfolio-xi.vercel.app', 'https://tinchodev.it.com', 'https://www.tinchodev.it.com', 'https://martinarrayago.lat', 'https://www.martinarrayago.lat'];
const origins = () =>
  new Set(
    [...DEFAULT_ORIGINS, ...String(process.env.AGENCIA_ALLOWED_ORIGINS || process.env.FRONTEND_URL || '').split(',')]
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );
const isLocal = (o) => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(o) || /^https:\/\/new-protfolio[\w-]*\.vercel\.app$/i.test(o);

// Defaults del entorno (no pisan lo que ya esté definido en Vercel)
process.env.PUBLIC_DEMO = process.env.PUBLIC_DEMO ?? '1';
process.env.TRUST_PROXY = process.env.TRUST_PROXY ?? 'all';
// Ritmo entre pasos (ms): el original (700) es para mirar la oficina en una PC; en serverless el trabajo solo avanza mientras
// haya una conexión abierta (límite de duración), así que se acelera para que la entrega termine en ~1 minuto.
process.env.PACE = process.env.PACE ?? (process.env.VERCEL ? '150' : '700');
process.env.DATA_DIR = process.env.DATA_DIR ?? (process.env.VERCEL ? '/tmp/agencia-data' : require('path').join(process.cwd(), 'tmp', 'agencia-data'));

// Colección de MongoDB para las auditorías, usando la conexión que ya abre index.js (connectDB).
async function pentestCollection() {
  const mongoose = require('mongoose');
  const conn = mongoose.connection;
  if (conn.readyState !== 1) {
    let timer;
    await Promise.race([
      conn.asPromise(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('MongoDB no respondió a tiempo')), 10000); }),
    ]).finally(() => clearTimeout(timer));
  }
  return conn.db.collection('pentest_engagements');
}

let serverPromise = null;
function getServer() {
  if (!serverPromise) {
    serverPromise = Promise.all([
      import('../../agencia/server/index.js'),
      import('../../agencia/core/pentest/stores.js'),
    ]).then(([m, stores]) => m.createApp({
      pentestStore: process.env.URL_DEPLOY ? stores.mongoStore(pentestCollection) : stores.fileStore(),
    }));
  }
  return serverPromise;
}

router.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    if (origins().has(origin.replace(/\/+$/, '')) || isLocal(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Access-Code, X-Operator-Code');
      res.setHeader('Access-Control-Max-Age', '600');
    } else if (req.method === 'OPTIONS') {
      return res.status(403).json({ error: 'Origen no permitido' });
    }
    // el servidor de la agencia solo acepta mismo origen: acá ya validamos el origen, así que se lo ocultamos
    delete req.headers.origin;
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

// Importante: esta ruta se monta ANTES de express.json() (ver app.js) para que el cuerpo llegue sin consumir.
router.use(async (req, res) => {
  try {
    (await getServer()).emit('request', req, res);
  } catch (err) {
    console.error('[agencia] no se pudo iniciar:', err);
    if (!res.headersSent) res.status(500).json({ error: 'La agencia no está disponible' });
  }
});

module.exports = router;
