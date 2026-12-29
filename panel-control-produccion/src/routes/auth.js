const express = require('express');
const {
  getUsuarioByUsername,
  getUsuarioById,
  listUsuarios,
  createUsuario,
  updateUsuario,
  recordFailedLogin,
  recordSuccessfulLogin,
  createSession,
  deleteSessionByTokenHash,
  deleteSessionsByUsuario,
  purgeExpiredSessions,
  writeAuditLog,
  listAuditLog
} = require('../db');
const {
  hashPassword,
  verifyPassword,
  validatePasswordStrength,
  generateSessionTokens
} = require('../services/authService');
const {
  SESSION_COOKIE_NAME,
  getClientIp,
  isHttpsRequest,
  loginLimiter,
  attachSession,
  requireAuth,
  requireRole
} = require('../middleware/security');

const router = express.Router();
const ALLOWED_ROLES = new Set(['ADMIN', 'RRHH', 'SUPERVISOR']);
const SESSION_TTL_SEC = 8 * 60 * 60;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

function setSessionCookie(res, req, rawToken) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${SESSION_TTL_SEC}`
  ];
  if (isHttpsRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res, req) {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=0'
  ];
  if (isHttpsRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

router.get('/me', (req, res) => {
  if (!attachSession(req)) {
    return res.json({ authenticated: false });
  }
  return res.json({
    authenticated: true,
    user: req.user,
    csrfToken: req.session.csrf_token
  });
});

router.post('/login', loginLimiter, (req, res) => {
  const ip = getClientIp(req);
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');

  if (!username || !password) {
    return res.status(400).json({ error: 'Ingresá usuario y contraseña.' });
  }

  const user = getUsuarioByUsername(username);
  if (!user || user.activo !== 1) {
    writeAuditLog({
      usuario: username.slice(0, 60),
      rol: '',
      accion: 'LOGIN_FAIL',
      detalle: 'Usuario inexistente o desactivado',
      ip
    });
    return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
  }

  if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    writeAuditLog({
      usuario: user.username,
      rol: user.rol,
      accion: 'LOGIN_LOCKED_BLOCK',
      detalle: `Intento bloqueado (cuenta bloqueada hasta ${user.locked_until})`,
      ip
    });
    return res.status(423).json({
      error: 'Cuenta bloqueada temporalmente por intentos fallidos. Intentá más tarde o contactá a un administrador.'
    });
  }

  if (!verifyPassword(password, user.password_hash)) {
    const result = recordFailedLogin(user.id, MAX_FAILED_ATTEMPTS, LOCK_MINUTES);
    if (result.locked) {
      writeAuditLog({
        usuario: user.username,
        rol: user.rol,
        accion: 'LOGIN_LOCKED',
        detalle: `Cuenta bloqueada ${LOCK_MINUTES} min tras ${result.attempts} intentos fallidos`,
        ip
      });
      return res.status(423).json({
        error: 'Cuenta bloqueada temporalmente por intentos fallidos. Intentá más tarde o contactá a un administrador.'
      });
    }
    writeAuditLog({
      usuario: user.username,
      rol: user.rol,
      accion: 'LOGIN_FAIL',
      detalle: `Contraseña inválida (intento ${result.attempts}/${MAX_FAILED_ATTEMPTS})`,
      ip
    });
    return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
  }

  purgeExpiredSessions();
  recordSuccessfulLogin(user.id);

  const { rawToken, tokenHash, csrfToken } = generateSessionTokens();
  const expiresAt = new Date(Date.now() + SESSION_TTL_SEC * 1000).toISOString();
  createSession({
    token_hash: tokenHash,
    usuario_id: user.id,
    csrf_token: csrfToken,
    ip,
    user_agent: String(req.headers['user-agent'] || '').slice(0, 180),
    expires_at: expiresAt
  });

  setSessionCookie(res, req, rawToken);
  writeAuditLog({
    usuario: user.username,
    rol: user.rol,
    accion: 'LOGIN_OK',
    detalle: 'Inicio de sesión exitoso',
    ip
  });

  return res.json({
    authenticated: true,
    user: {
      id: user.id,
      username: user.username,
      nombre_completo: user.nombre_completo,
      rol: user.rol
    },
    csrfToken
  });
});

router.post('/logout', requireAuth, (req, res) => {
  deleteSessionByTokenHash(req.session.token_hash);
  clearSessionCookie(res, req);
  writeAuditLog({
    usuario: req.user.username,
    rol: req.user.rol,
    accion: 'LOGOUT',
    detalle: 'Cierre de sesión',
    ip: getClientIp(req)
  });
  return res.json({ success: true });
});

router.post('/change-password', requireAuth, (req, res) => {
  const currentPassword = String(req.body?.current_password || '');
  const newPassword = String(req.body?.new_password || '');

  const user = getUsuarioById(req.user.id);
  if (!user || !verifyPassword(currentPassword, user.password_hash)) {
    writeAuditLog({
      usuario: req.user.username,
      rol: req.user.rol,
      accion: 'PASSWORD_CHANGE_FAIL',
      detalle: 'Contraseña actual incorrecta',
      ip: getClientIp(req)
    });
    return res.status(400).json({ error: 'La contraseña actual no es correcta.' });
  }

  const check = validatePasswordStrength(newPassword);
  if (!check.valid) {
    return res.status(400).json({ error: check.error });
  }

  updateUsuario(user.id, { password_hash: hashPassword(newPassword) });
  deleteSessionsByUsuario(user.id, req.session.token_hash);

  writeAuditLog({
    usuario: req.user.username,
    rol: req.user.rol,
    accion: 'PASSWORD_CHANGE',
    detalle: 'Contraseña actualizada por el usuario',
    ip: getClientIp(req)
  });

  return res.json({ success: true });
});

/* ==================== ADMINISTRACIÓN DE USUARIOS Y AUDITORÍA (SOLO ADMIN) ==================== */

router.get('/users', requireAuth, requireRole('ADMIN'), (req, res) => {
  try {
    return res.json(listUsuarios());
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/users', requireAuth, requireRole('ADMIN'), (req, res) => {
  try {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const nombreCompleto = String(req.body?.nombre_completo || '').trim();
    const rol = String(req.body?.rol || 'RRHH').toUpperCase();
    const password = String(req.body?.password || '');

    if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
      return res.status(400).json({ error: 'El usuario debe tener entre 3 y 32 caracteres (letras, números, . _ -).' });
    }
    if (!nombreCompleto) {
      return res.status(400).json({ error: 'El nombre completo es obligatorio.' });
    }
    if (!ALLOWED_ROLES.has(rol)) {
      return res.status(400).json({ error: 'Rol inválido.' });
    }
    const check = validatePasswordStrength(password);
    if (!check.valid) {
      return res.status(400).json({ error: check.error });
    }

    const created = createUsuario({
      username,
      nombre_completo: nombreCompleto,
      rol,
      password_hash: hashPassword(password)
    });

    writeAuditLog({
      usuario: req.user.username,
      rol: req.user.rol,
      accion: 'USER_CREATE',
      detalle: `Usuario creado: ${created.username} (rol: ${created.rol})`,
      ip: getClientIp(req)
    });

    return res.status(201).json(created);
  } catch (err) {
    if (String(err.message || '').includes('UNIQUE')) {
      return res.status(409).json({ error: 'Ya existe un usuario con ese nombre.' });
    }
    return res.status(400).json({ error: err.message });
  }
});

router.put('/users/:id', requireAuth, requireRole('ADMIN'), (req, res) => {
  try {
    const targetId = Number(req.params.id);
    const existing = getUsuarioById(targetId);
    if (!existing) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }

    const updates = {};
    const details = [];

    if (req.body?.nombre_completo !== undefined) {
      updates.nombre_completo = String(req.body.nombre_completo).trim();
    }
    if (req.body?.rol !== undefined) {
      const nextRol = String(req.body.rol).toUpperCase();
      if (!ALLOWED_ROLES.has(nextRol)) {
        return res.status(400).json({ error: 'Rol inválido.' });
      }
      if (targetId === req.user.id && nextRol !== 'ADMIN') {
        return res.status(400).json({ error: 'No podés quitarte el rol de Administrador.' });
      }
      updates.rol = nextRol;
      details.push(`rol=${nextRol}`);
    }
    if (req.body?.activo !== undefined) {
      const nextActivo = req.body.activo ? 1 : 0;
      if (targetId === req.user.id && nextActivo === 0) {
        return res.status(400).json({ error: 'No podés desactivar tu propia cuenta.' });
      }
      updates.activo = nextActivo;
      details.push(`activo=${nextActivo}`);
    }
    if (req.body?.unlock) {
      updates.failed_attempts = 0;
      updates.locked_until = null;
      details.push('desbloqueado');
    }
    if (req.body?.new_password) {
      const check = validatePasswordStrength(String(req.body.new_password));
      if (!check.valid) {
        return res.status(400).json({ error: check.error });
      }
      updates.password_hash = hashPassword(String(req.body.new_password));
      updates.failed_attempts = 0;
      updates.locked_until = null;
      details.push('clave reseteada');
    }

    const updated = updateUsuario(targetId, updates);
    if (updates.activo === 0 || updates.password_hash) {
      deleteSessionsByUsuario(targetId);
    }

    writeAuditLog({
      usuario: req.user.username,
      rol: req.user.rol,
      accion: 'USER_UPDATE',
      detalle: `Usuario ${existing.username}: ${details.join(', ') || 'actualizado'}`,
      ip: getClientIp(req)
    });

    return res.json(updated);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.get('/audit', requireAuth, requireRole('ADMIN'), (req, res) => {
  try {
    return res.json(listAuditLog(req.query.limit || 80));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
