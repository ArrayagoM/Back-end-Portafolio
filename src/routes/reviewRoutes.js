const { Router } = require('express');
const router = Router();
const {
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
} = require('../controllers/reviewController');

// ─── Público ──────────────────────────────────────────────
// Reseñas publicadas (solo reales y aprobadas)
router.get('/', getAllReviews);
// Puntaje promedio, total y distribución (solo aprobadas)
router.get('/summary', getSummary);
router.get('/stats', getSummary); // alias por compatibilidad
// Un cliente deja su reseña (queda pendiente de aprobación)
router.post('/', createReview);

// ─── Moderación desde el link del email (token firmado) ──
router.get('/moderar/:id', moderationForm);
router.post('/moderar/:id', moderationSubmit);

// ─── Panel de admin (requiere X-Admin-Key) ───────────────
router.get('/panel', adminPanel);
router.get('/admin', requireAdmin, adminList);
router.patch('/admin/:id', requireAdmin, adminSetStatus);
router.delete('/admin/:id', requireAdmin, adminDelete);

module.exports = router;
