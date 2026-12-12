const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../config');
const db = require('../db');

const SALT_ROUNDS = 10;
const DEVICE_COOKIE_LIFETIME = 365 * 24 * 60 * 60 * 1000;
const DEVICE_TOKEN_PATTERN = /^[a-f0-9]{64}$/i;
const DEVICE_LOCKED_ERROR = 'This account is linked to another device. Contact the administrator to reset its device lock.';

function hashPassword(plain) {
  return bcrypt.hashSync(plain, SALT_ROUNDS);
}

function verifyPassword(plain, hash) {
  return bcrypt.compareSync(plain, hash);
}

function signToken(payload) {
  return jwt.sign(payload, config.jwtSecret, { expiresIn: config.jwtExpiresIn });
}

function verifyToken(token) {
  try {
    return jwt.verify(token, config.jwtSecret);
  } catch {
    return null;
  }
}

function getTokenFromRequest(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7);
  if (req.cookies && req.cookies.token) return req.cookies.token;
  return null;
}

function deviceCookieName(userId) {
  return `student_device_${userId}`;
}

function hashDeviceToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function safeHashEquals(left, right) {
  if (!left || !right) return false;
  const leftBuffer = Buffer.from(left, 'hex');
  const rightBuffer = Buffer.from(right, 'hex');
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function setDeviceCookie(res, userId, token) {
  res.cookie(deviceCookieName(userId), token, {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'lax',
    path: '/',
    maxAge: DEVICE_COOKIE_LIFETIME,
  });
}

function bindOrVerifyDevice(user, req, res) {
  const cookieName = deviceCookieName(user.id);
  const existingToken = req.cookies && req.cookies[cookieName];

  if (user.device_token_hash) {
    if (!DEVICE_TOKEN_PATTERN.test(existingToken || '') ||
        !safeHashEquals(hashDeviceToken(existingToken), user.device_token_hash)) {
      return false;
    }
    setDeviceCookie(res, user.id, existingToken);
    return true;
  }

  const deviceToken = DEVICE_TOKEN_PATTERN.test(existingToken || '')
    ? existingToken
    : crypto.randomBytes(32).toString('hex');
  const deviceHash = hashDeviceToken(deviceToken);
  db.prepare('UPDATE users SET device_token_hash = ? WHERE id = ? AND device_token_hash IS NULL')
    .run(deviceHash, user.id);
  const current = db.prepare('SELECT device_token_hash FROM users WHERE id = ?').get(user.id);

  if (!current || !safeHashEquals(deviceHash, current.device_token_hash)) return false;

  user.device_token_hash = deviceHash;
  setDeviceCookie(res, user.id, deviceToken);
  return true;
}

function isBoundDevice(req, userId) {
  const cookieName = deviceCookieName(userId);
  const deviceToken = req.cookies && req.cookies[cookieName];
  if (!DEVICE_TOKEN_PATTERN.test(deviceToken || '')) return false;

  const user = db.prepare('SELECT device_token_hash FROM users WHERE id = ?').get(userId);
  return Boolean(user && safeHashEquals(hashDeviceToken(deviceToken), user.device_token_hash));
}

function requireAuth(req, res, next) {
  const token = getTokenFromRequest(req);
  const payload = token ? verifyToken(token) : null;
  if (!payload || !payload.sub) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  if (payload.role === 'student' && !isBoundDevice(req, payload.sub)) {
    return res.status(403).json({
      error: DEVICE_LOCKED_ERROR,
      code: 'DEVICE_LOCKED',
    });
  }
  req.user = payload;
  return next();
}

function requireAdmin(req, res, next) {
  const token = getTokenFromRequest(req);
  const payload = token ? verifyToken(token) : null;
  if (!payload || payload.role !== 'admin') {
    return res.status(401).json({ error: 'Administrator authentication required.' });
  }
  req.admin = payload;
  return next();
}

module.exports = {
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  DEVICE_LOCKED_ERROR,
  bindOrVerifyDevice,
  isBoundDevice,
  requireAuth,
  requireAdmin,
};
