const crypto = require('crypto');
const Review = require('../models/Review');
const sendEmail = require('../config/nodemailer');

// ─── Configuración ────────────────────────────────────────────────────────────
// REVIEWS_ADMIN_KEY: clave secreta para moderar (panel y links del email). Sin ella, la moderación queda cerrada.
// REVIEWS_NOTIFY_EMAIL: a dónde llega el aviso de reseña nueva (por defecto EMAIL).
// API_PUBLIC_URL: URL pública del backend para armar los links del email (si no, se toma del request).
const ADMIN_KEY = () => process.env.REVIEWS_ADMIN_KEY || '';
const MAX_PER_IP_PER_DAY = 3;
const MAX_PENDING = 50; // si hay tantas sin moderar, se dejan de aceptar nuevas (anti-flood)
const MIN_FILL_MS = 4000; // un humano tarda más de 4 s en escribir una reseña

// Lo único que la API pública devuelve de cada reseña
const PUBLIC_FIELDS = 'author company content rating createdAt';
// Solo reseñas reales y aprobadas se muestran o cuentan
const PUBLIC_FILTER = { status: 'approved', isFiction: false };
// Reseñas reales sin moderar (incluye las viejas sin campo status)
const PENDING_FILTER = { isFiction: false, status: { $in: ['pending', null] } };

// ─── Utilidades ───────────────────────────────────────────────────────────────
function clientIp(req) {
  const fwd = (req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket?.remoteAddress || 'unknown';
}

function hashIp(ip) {
  return crypto.createHash('sha256').update(`${ADMIN_KEY() || 'reviews'}:${ip}`).digest('hex');
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return ba.length > 0 && ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function moderationToken(id) {
  return crypto.createHmac('sha256', ADMIN_KEY()).update(`review:${id}`).digest('hex');
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function publicBaseUrl(req) {
  if (process.env.API_PUBLIC_URL) return process.env.API_PUBLIC_URL.replace(/\/$/, '');
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0];
  return `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
}

function cleanText(v, max) {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

/** Middleware: exige la clave de admin en el header X-Admin-Key */
function requireAdmin(req, res, next) {
  if (!ADMIN_KEY()) return res.status(503).json({ message: 'Moderación no configurada (falta REVIEWS_ADMIN_KEY)' });
  if (!safeEqual(req.get('X-Admin-Key'), ADMIN_KEY())) return res.status(401).json({ message: 'No autorizado' });
  next();
}

async function buildSummary() {
  const rows = await Review.aggregate([
    { $match: PUBLIC_FILTER },
    { $group: { _id: '$rating', count: { $sum: 1 } } },
  ]);
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let total = 0;
  let sum = 0;
  for (const r of rows) {
    const star = Math.round(r._id);
    if (distribution[star] === undefined) continue;
    distribution[star] += r.count;
    total += r.count;
    sum += star * r.count;
  }
  const percentages = {};
  for (const k of Object.keys(distribution)) {
    percentages[k] = total ? Math.round((distribution[k] / total) * 100) : 0;
  }
  return {
    total,
    average: total ? Math.round((sum / total) * 10) / 10 : null,
    distribution,
    percentages,
  };
}

// ─── Público ──────────────────────────────────────────────────────────────────

/** Listar reseñas publicadas (reales y aprobadas) */
async function getAllReviews(req, res) {
  try {
    const filter = { ...PUBLIC_FILTER };
    const minRating = parseInt(req.query.minRating, 10);
    if (minRating >= 1 && minRating <= 5) filter.rating = { $gte: minRating };
    const reviews = await Review.find(filter).select(PUBLIC_FIELDS).sort({ createdAt: -1 }).limit(200);
    res.json(reviews);
  } catch (err) {
    res.status(500).json({ message: 'Error al obtener reseñas' });
  }
}

/** Puntaje, total y distribución calculados solo con reseñas aprobadas */
async function getSummary(req, res) {
  try {
    res.json(await buildSummary());
  } catch (err) {
    res.status(500).json({ message: 'Error al obtener el resumen' });
  }
}

/** Un cliente deja su reseña: queda pendiente hasta que Martín la apruebe */
async function createReview(req, res) {
  const accepted = () =>
    res.status(202).json({ ok: true, message: '¡Gracias! Tu reseña se va a publicar cuando sea revisada.' });

  try {
    const body = req.body || {};

    // Anti-spam 1: honeypot (campo oculto que solo llenan los bots) → respondemos OK sin guardar
    if (cleanText(body.website, 200)) return accepted();
    // Anti-spam 2: formulario enviado demasiado rápido
    const startedAt = Number(body.startedAt);
    if (startedAt && Date.now() - startedAt < MIN_FILL_MS) return accepted();

    const author = cleanText(body.author, 80);
    const company = cleanText(body.company, 80);
    const content = typeof body.content === 'string' ? body.content.trim().slice(0, 1200) : '';
    const email = cleanText(body.email, 120).toLowerCase();
    const rating = Number(body.rating);

    const errors = [];
    if (author.length < 2) errors.push('Poné tu nombre.');
    if (content.length < 20) errors.push('La reseña tiene que tener al menos 20 caracteres.');
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) errors.push('Elegí de 1 a 5 estrellas.');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.push('El email no es válido.');
    // Anti-spam 3: links en el texto
    if ((content.match(/https?:\/\/|www\./gi) || []).length > 0) errors.push('No incluyas links en la reseña.');
    if (errors.length) return res.status(400).json({ ok: false, message: errors[0], errors });

    // Anti-spam 4: límite por IP y tope de pendientes
    const ipHash = hashIp(clientIp(req));
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [fromIp, pending] = await Promise.all([
      Review.countDocuments({ ipHash, createdAt: { $gte: since } }),
      Review.countDocuments(PENDING_FILTER),
    ]);
    if (fromIp >= MAX_PER_IP_PER_DAY) {
      return res.status(429).json({ ok: false, message: 'Ya recibimos tus reseñas de hoy. ¡Gracias!' });
    }
    if (pending >= MAX_PENDING) {
      return res.status(503).json({ ok: false, message: 'No podemos recibir reseñas en este momento. Probá más tarde.' });
    }

    const review = await Review.create({
      author,
      company: company || undefined,
      content,
      rating,
      email: email || undefined,
      status: 'pending',
      isFiction: false,
      ipHash,
    });

    await notifyNewReview(req, review).catch((e) => console.error('[Reviews] No se pudo enviar el aviso:', e.message));
    return accepted();
  } catch (err) {
    console.error('[Reviews] Error al crear reseña:', err.message);
    res.status(500).json({ ok: false, message: 'No se pudo enviar la reseña. Probá de nuevo.' });
  }
}

async function notifyNewReview(req, review) {
  const to = process.env.REVIEWS_NOTIFY_EMAIL || process.env.EMAIL;
  if (!to || !process.env.EMAIL) return;
  const base = publicBaseUrl(req);
  const link = ADMIN_KEY()
    ? `${base}/api/review/moderar/${review._id}?token=${moderationToken(review._id)}`
    : null;
  const stars = '★'.repeat(review.rating) + '☆'.repeat(5 - review.rating);
  await sendEmail({
    to,
    subject: `Reseña nueva para revisar: ${review.author} (${review.rating}★)`,
    html: `
      <p><strong>${escapeHtml(review.author)}</strong>${review.company ? ` · ${escapeHtml(review.company)}` : ''}</p>
      <p style="color:#e67e22;font-size:18px">${stars}</p>
      <blockquote style="border-left:3px solid #e67e22;padding-left:10px">${escapeHtml(review.content)}</blockquote>
      ${review.email ? `<p>Email que dejó: ${escapeHtml(review.email)}</p>` : '<p>No dejó email.</p>'}
      ${link
        ? `<p><a href="${link}" style="background:#e67e22;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Revisar y aprobar o rechazar</a></p>`
        : '<p>Configurá REVIEWS_ADMIN_KEY para moderar desde el email.</p>'}
      <p style="color:#888;font-size:12px">No se publica nada hasta que la apruebes.</p>`,
  });
}

// ─── Moderación desde el link del email ───────────────────────────────────────

function moderationPage(title, inner) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;background:#111;color:#eee;max-width:640px;margin:40px auto;padding:0 16px}
.card{background:#1b1b1b;border:1px solid #333;border-radius:12px;padding:20px;margin:14px 0}
.stars{color:#e67e22;font-size:20px}button{font-size:16px;padding:10px 18px;border-radius:8px;border:0;cursor:pointer;margin-right:8px}
.ok{background:#27ae60;color:#fff}.no{background:#c0392b;color:#fff}.muted{color:#999;font-size:13px}
input{font-size:16px;padding:8px;border-radius:6px;border:1px solid #444;background:#000;color:#eee;width:100%;box-sizing:border-box}</style>
</head><body>${inner}</body></html>`;
}

function reviewCardHtml(r) {
  return `<div class="card">
  <div><strong>${escapeHtml(r.author)}</strong>${r.company ? ` · ${escapeHtml(r.company)}` : ''}</div>
  <div class="stars">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</div>
  <p>${escapeHtml(r.content)}</p>
  <div class="muted">${r.email ? `Email: ${escapeHtml(r.email)} · ` : ''}Estado: ${escapeHtml(r.status || 'pending')} · ${new Date(r.createdAt).toLocaleString('es-AR')}</div>
</div>`;
}

function checkToken(req) {
  return ADMIN_KEY() && safeEqual(req.query.token || req.body?.token, moderationToken(req.params.id));
}

/** GET: muestra la reseña con botones. No cambia nada (los lectores de email abren links solos). */
async function moderationForm(req, res) {
  try {
    if (!checkToken(req)) return res.status(401).send(moderationPage('Link inválido', '<h2>Link inválido o vencido</h2>'));
    const r = await Review.findById(req.params.id).select('+email');
    if (!r) return res.status(404).send(moderationPage('No encontrada', '<h2>La reseña ya no existe</h2>'));
    const token = escapeHtml(req.query.token);
    res.send(moderationPage('Revisar reseña', `<h2>Revisar reseña</h2>${reviewCardHtml(r)}
<form method="post"><input type="hidden" name="token" value="${token}">
<button class="ok" name="action" value="approve">Aprobar y publicar</button>
<button class="no" name="action" value="reject">Rechazar</button></form>`));
  } catch (err) {
    res.status(400).send(moderationPage('Error', '<h2>No se pudo abrir la reseña</h2>'));
  }
}

/** POST: aplica la decisión */
async function moderationSubmit(req, res) {
  try {
    if (!checkToken(req)) return res.status(401).send(moderationPage('Link inválido', '<h2>Link inválido o vencido</h2>'));
    const action = req.body?.action;
    if (!['approve', 'reject'].includes(action)) return res.status(400).send(moderationPage('Error', '<h2>Acción inválida</h2>'));
    const status = action === 'approve' ? 'approved' : 'rejected';
    const r = await Review.findByIdAndUpdate(
      req.params.id,
      { $set: { status, moderatedAt: new Date() } },
      { new: true }
    ).select('+email');
    if (!r) return res.status(404).send(moderationPage('No encontrada', '<h2>La reseña ya no existe</h2>'));
    res.send(moderationPage('Listo', `<h2>${status === 'approved' ? 'Publicada ✔' : 'Rechazada'}</h2>${reviewCardHtml(r)}
<p class="muted">Podés cambiar la decisión desde el panel de reseñas.</p>`));
  } catch (err) {
    res.status(400).send(moderationPage('Error', '<h2>No se pudo guardar</h2>'));
  }
}

// ─── Panel de admin (JSON, con X-Admin-Key) ───────────────────────────────────

async function adminList(req, res) {
  try {
    const status = req.query.status || 'pending';
    const filter = status === 'pending' ? PENDING_FILTER : { isFiction: false, status };
    const reviews = await Review.find(filter).select('+email').sort({ createdAt: -1 }).limit(200);
    res.json(reviews);
  } catch (err) {
    res.status(500).json({ message: 'Error al listar' });
  }
}

async function adminSetStatus(req, res) {
  try {
    const { status } = req.body || {};
    if (!Review.STATUSES.includes(status)) return res.status(400).json({ message: 'Estado inválido' });
    const r = await Review.findByIdAndUpdate(
      req.params.id,
      { $set: { status, moderatedAt: new Date() } },
      { new: true }
    );
    if (!r) return res.status(404).json({ message: 'Reseña no encontrada' });
    res.json(r);
  } catch (err) {
    res.status(400).json({ message: 'Error al actualizar' });
  }
}

async function adminDelete(req, res) {
  try {
    const deleted = await Review.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ message: 'Reseña no encontrada' });
    res.json({ message: 'Reseña eliminada', id: req.params.id });
  } catch (err) {
    res.status(500).json({ message: 'Error al eliminar' });
  }
}

/** Página del panel: pide la clave y modera desde el navegador */
function adminPanel(req, res) {
  res.send(moderationPage('Panel de reseñas', `<h2>Panel de reseñas</h2>
<div class="card"><label>Clave de admin<input id="key" type="password" autocomplete="current-password"></label>
<p><button class="ok" id="load">Entrar</button>
<select id="status"><option value="pending">Pendientes</option><option value="approved">Publicadas</option><option value="rejected">Rechazadas</option></select></p></div>
<div id="list"></div>
<script>
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
$('#key').value = sessionStorage.getItem('rk') || '';
async function api(path, opts = {}) {
  const r = await fetch('${'/api/review/admin'}' + path, { ...opts, headers: { 'Content-Type': 'application/json', 'X-Admin-Key': $('#key').value, ...(opts.headers || {}) } });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || r.status);
  return r.json();
}
async function load() {
  sessionStorage.setItem('rk', $('#key').value);
  try {
    const items = await api('?status=' + $('#status').value);
    $('#list').innerHTML = items.length ? items.map((r) => '<div class="card"><div><strong>' + esc(r.author) + '</strong>' + (r.company ? ' · ' + esc(r.company) : '') + '</div><div class="stars">' + '★'.repeat(r.rating) + '☆'.repeat(5 - r.rating) + '</div><p>' + esc(r.content) + '</p><div class="muted">' + (r.email ? 'Email: ' + esc(r.email) + ' · ' : '') + new Date(r.createdAt).toLocaleString('es-AR') + '</div><p>' +
      '<button class="ok" data-id="' + r._id + '" data-s="approved">Aprobar</button><button class="no" data-id="' + r._id + '" data-s="rejected">Rechazar</button><button data-id="' + r._id + '" data-del="1">Borrar</button></p></div>').join('') : '<p class="muted">No hay reseñas en esta lista.</p>';
  } catch (e) { $('#list').innerHTML = '<p class="muted">Error: ' + esc(e.message) + '</p>'; }
}
$('#load').onclick = load; $('#status').onchange = load;
$('#list').onclick = async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  try {
    if (b.dataset.del) { if (!confirm('¿Borrar para siempre?')) return; await api('/' + b.dataset.id, { method: 'DELETE' }); }
    else await api('/' + b.dataset.id, { method: 'PATCH', body: JSON.stringify({ status: b.dataset.s }) });
    load();
  } catch (err) { alert(err.message); }
};
if ($('#key').value) load();
</script>`));
}

module.exports = {
  getAllReviews,
  getSummary,
  createReview,
  moderationForm,
  moderationSubmit,
  adminPanel,
  adminList,
  adminSetStatus,
  adminDelete,
  requireAdmin,
  // exportados para tests
  buildSummary,
  moderationToken,
};
