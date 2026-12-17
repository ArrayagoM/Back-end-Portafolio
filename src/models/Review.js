const mongoose = require('mongoose');

// Estados de moderación: toda reseña nueva entra como 'pending' y solo se
// publica cuando Martín la aprueba. Las reseñas de ejemplo viejas (isFiction)
// nunca se muestran ni cuentan para el puntaje.
const STATUSES = ['pending', 'approved', 'rejected'];

const reviewSchema = new mongoose.Schema({
  author: { type: String, required: true, trim: true, maxlength: 80 },
  // Empresa o proyecto (opcional), se muestra debajo del nombre
  company: { type: String, trim: true, maxlength: 80 },
  content: { type: String, required: true, trim: true, maxlength: 1200 },
  rating: { type: Number, min: 1, max: 5, required: true },
  // Email solo para que Martín pueda verificar que es un cliente real. Nunca se expone en la API pública.
  email: { type: String, trim: true, lowercase: true, maxlength: 120, select: false },
  status: { type: String, enum: STATUSES, default: 'pending', index: true },
  isFiction: { type: Boolean, default: true },
  // Hash del IP (no el IP) para limitar envíos repetidos
  ipHash: { type: String, select: false, index: true },
  moderatedAt: { type: Date },
  createdAt: { type: Date, default: Date.now },
});

reviewSchema.statics.STATUSES = STATUSES;

module.exports = mongoose.model('Review', reviewSchema);
