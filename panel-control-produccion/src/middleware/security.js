const path = require('path');
const { getSessionByTokenHash, writeAuditLog } = require('../db');
const { hashToken, safeEqual } = require('../services/authService');

const SESSION_COOKIE_NAME = 'sgp_sid';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const ALLOWED_EXTENSIONS = new Set(['.xlsx', '.xls', '.csv']);

function getClientIp(req) {
  return String(req.ip || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown')
    .split(',')[0]
    .trim()
    .slice(0, 64);
}

function isHttpsRequest(req) {
  return Boolean(req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https');
}

function securityHeaders(req, res, next) {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );
  if (isHttpsRequest(req)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

function createRateLimiter({ windowMs, max, message }) {
  const hits = new Map();
  const MAX_KEYS = 2000;

  return function rateLimitMiddleware(req, res, next) {
    const now = Date.now();
    if (hits.size > MAX_KEYS) {
      for (const [key, entry] of hits.entries()) {
        if (now > entry.resetAt) hits.delete(key);
      }
      while (hits.size > MAX_KEYS) {
        hits.delete(hits.keys().next().value);
      }
    }

    const ip = getClientIp(req);
    let entry = hits.get(ip);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(ip, entry);
    }

    entry.count++;
    if (entry.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: message || 'Demasiadas solicitudes. Intentá nuevamente en unos minutos.'
      });
    }
    next();
  };
}

const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 8,
  message: 'Demasiados intentos de inicio de sesión desde esta IP. Esperá 15 minutos.'
});

const uploadLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Límite de carga de archivos alcanzado. Intentá nuevamente en unos minutos.'
});

const apiLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: 'Límite de solicitudes API alcanzado. Esperá unos instantes.'
});

function parseCookies(req) {
  const header = req.headers.cookie;
  const cookies = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(val);
    } catch (_) {
      cookies[key] = val;
    }
  }
  return cookies;
}

function attachSession(req) {
  if (req.user && req.session) return true;
  const cookies = parseCookies(req);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken || rawToken.length < 32) return false;

  const tokenHash = hashToken(rawToken);
  const record = getSessionByTokenHash(tokenHash);
  if (!record) return false;

  if (record.activo !== 1) return false;
  if (new Date(record.expires_at).getTime() <= Date.now()) return false;

  req.session = {
    id: record.session_id,
    token_hash: tokenHash,
    csrf_token: record.csrf_token,
    expires_at: record.expires_at
  };
  req.user = {
    id: record.usuario_id,
    username: record.username,
    nombre_completo: record.nombre_completo,
    rol: record.rol
  };
  return true;
}

function requireAuth(req, res, next) {
  if (!attachSession(req)) {
    return res.status(401).json({ error: 'Sesión requerida. Iniciá sesión para continuar.' });
  }

  if (!SAFE_METHODS.has(req.method.toUpperCase())) {
    const csrfHeader = String(req.headers['x-csrf-token'] || '');
    if (!csrfHeader || !safeEqual(csrfHeader, req.session.csrf_token)) {
      writeAuditLog({
        usuario: req.user.username,
        rol: req.user.rol,
        accion: 'CSRF_BLOCKED',
        detalle: `Solicitud bloqueada sin CSRF válido: ${req.method} ${req.originalUrl}`,
        ip: getClientIp(req)
      });
      return res.status(403).json({ error: 'Token CSRF inválido o ausente.' });
    }
  }

  next();
}

function requireRole(...allowedRoles) {
  return function roleMiddleware(req, res, next) {
    if (!req.user) {
      return res.status(401).json({ error: 'Sesión requerida.' });
    }
    if (!allowedRoles.includes(req.user.rol)) {
      writeAuditLog({
        usuario: req.user.username,
        rol: req.user.rol,
        accion: 'ACCESS_DENIED',
        detalle: `Acceso denegado a ${req.method} ${req.originalUrl} (requiere: ${allowedRoles.join('/')})`,
        ip: getClientIp(req)
      });
      return res.status(403).json({ error: 'Permisos insuficientes para esta operación.' });
    }
    next();
  };
}

// Validación real por extensión y firma binaria (magic bytes) para evitar subida de archivos disfrazados
function validateSpreadsheetFile(file) {
  if (!file || !file.buffer || file.buffer.length === 0) {
    throw new Error('Archivo vacío o ausente.');
  }
  const ext = path.extname(String(file.originalname || '')).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error('Formato no permitido. Solo se aceptan archivos .xlsx, .xls o .csv.');
  }

  const buf = file.buffer;
  if (ext === '.xlsx') {
    const isZip = buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
    if (!isZip) {
      throw new Error('El archivo .xlsx no posee una firma binaria OOXML válida (posible archivo corrupto o disfrazado).');
    }
  } else if (ext === '.xls') {
    const isOle = buf.length >= 4 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0;
    if (!isOle) {
      throw new Error('El archivo .xls no posee una firma binaria Excel válida.');
    }
  } else if (ext === '.csv') {
    const sample = buf.subarray(0, Math.min(buf.length, 512));
    if (sample.includes(0x00)) {
      throw new Error('El archivo .csv contiene bytes binarios inválidos.');
    }
  }
}

module.exports = {
  SESSION_COOKIE_NAME,
  getClientIp,
  isHttpsRequest,
  securityHeaders,
  loginLimiter,
  uploadLimiter,
  apiLimiter,
  attachSession,
  requireAuth,
  requireRole,
  validateSpreadsheetFile
};
