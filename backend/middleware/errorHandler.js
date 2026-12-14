const ApiError = require('../utils/ApiError');
const { translate } = require('../i18n/messages');

// Mirrors MAX_FILE_SIZE_MB in middleware/upload.js (not imported, to keep the
// error handler free of the upload/Cloudinary module's side effects).
const MAX_FILE_SIZE_MB = 10;

function notFound(req, res) {
  res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}` });
}

// Centralized error handler. Never leaks stack traces in production.
function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  let statusCode = err.statusCode || 500;
  let message = err.message || 'Internal server error';
  let details = err.details || null;

  if (err.name === 'ValidationError') {
    statusCode = 400;
    message = 'Validation failed';
    details = Object.values(err.errors).map((e) => e.message);
  } else if (err.code === 11000) {
    statusCode = 409;
    const field = Object.keys(err.keyValue || {})[0];
    message = field ? `Duplicate value for '${field}'` : 'Duplicate value';
  } else if (err.name === 'CastError') {
    statusCode = 400;
    message = `Invalid value for '${err.path}'`;
  } else if (err.name === 'MulterError') {
    // Upload limits (file size, file count, unexpected field) are client errors.
    if (err.code === 'LIMIT_FILE_SIZE') {
      statusCode = 413;
      message = `File too large (max ${MAX_FILE_SIZE_MB} MB per file)`;
    } else {
      statusCode = 400;
      message = err.code === 'LIMIT_UNEXPECTED_FILE' ? 'Too many files or unexpected file field' : err.message;
    }
  }

  if (statusCode === 500) {
    console.error(err);
  }

  // Phase D-5A: translated only for an authenticated requester who has
  // explicitly set languagePreference to 'hi'/'gu' - every other case
  // (unauthenticated, or the 'en' default) returns `message`/`details`
  // completely unchanged, so existing behavior and tests are unaffected.
  const lang = req.user?.languagePreference;
  message = translate(message, lang);
  if (Array.isArray(details)) {
    details = details.map((d) => {
      if (typeof d === 'string') return translate(d, lang);
      if (d && typeof d.message === 'string') return { ...d, message: translate(d.message, lang) };
      return d;
    });
  }

  res.status(statusCode).json({
    success: false,
    message,
    details,
    ...(process.env.NODE_ENV !== 'production' && statusCode === 500 ? { stack: err.stack } : {}),
  });
}

module.exports = { notFound, errorHandler, ApiError };
