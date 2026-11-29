'use strict';

const crypto = require('crypto');

const COOKIE_NAME = 'tvapp_auth';
const APP_KEY_HEADER = 'x-tvapp-key';
const DEFAULT_APP_CLIENT_KEY = 'tvapp-android-7f9c4e2b8a1d6053c9e4b2a7d1f83065';
const SESSION_TTL_SECONDS = 90 * 24 * 60 * 60; // 90 days (7776000s)
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const FAIL_DELAY_MS = 300;

const failedAttempts = new Map();

function getConfiguredPassword() {
  return String(process.env.ADMIN_PASSWORD || '067068').trim();
}

function getConfiguredAppKey() {
  return String(process.env.APP_CLIENT_KEY || DEFAULT_APP_CLIENT_KEY).trim();
}

function getSigningKey() {
  const secretSource =
    process.env.SESSION_SECRET ||
    `${getConfiguredPassword()}:${process.env.GITHUB_TOKEN || 'local'}:${process.env.GIST_ID || 'local'}`;
  return crypto.createHmac('sha256', 'tvapp-session-key-v1').update(secretSource).digest();
}

function sha256(str) {
  return crypto.createHash('sha256').update(String(str)).digest();
}

function verifyPassword(input) {
  const actualHash = sha256(getConfiguredPassword());
  const inputHash = sha256(String(input || ''));
  return crypto.timingSafeEqual(actualHash, inputHash);
}

function verifyAppKey(input) {
  const expected = getConfiguredAppKey();
  if (!expected || !input || typeof input !== 'string') return false;
  const actualHash = sha256(expected);
  const inputHash = sha256(input.trim());
  return crypto.timingSafeEqual(actualHash, inputHash);
}

function isAppKeyAuthenticated(req) {
  const raw = req && req.headers ? req.headers[APP_KEY_HEADER] : '';
  const headerVal = Array.isArray(raw) ? raw[0] : raw;
  return verifyAppKey(headerVal);
}

function createSessionToken() {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const nonce = crypto.randomBytes(8).toString('hex');
  const payload = `${exp}.${nonce}`;
  const sig = crypto.createHmac('sha256', getSigningKey()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [expStr, nonce, sig] = parts;
  if (!expStr || !nonce || !sig) return false;

  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) {
    return false;
  }

  const payload = `${expStr}.${nonce}`;
  const expectedSig = crypto.createHmac('sha256', getSigningKey()).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expectedBuf);
}

function parseCookies(req) {
  const header = req && req.headers ? req.headers.cookie : '';
  const map = {};
  if (!header || typeof header !== 'string') return map;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        map[key] = decodeURIComponent(val);
      } catch {
        map[key] = val;
      }
    }
  }
  return map;
}

function isAuthenticated(req) {
  if (isAppKeyAuthenticated(req)) {
    return true;
  }
  const cookies = parseCookies(req);
  return verifySessionToken(cookies[COOKIE_NAME]);
}

function isHttpsRequest(req) {
  const xfProto = req && req.headers ? req.headers['x-forwarded-proto'] : '';
  if (typeof xfProto === 'string' && xfProto.toLowerCase().startsWith('https')) {
    return true;
  }
  if (req && req.socket && req.socket.encrypted) {
    return true;
  }
  return Boolean(process.env.VERCEL);
}

function buildSessionCookie(req, token) {
  const secure = isHttpsRequest(req) ? '; Secure' : '';
  return `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_SECONDS}${secure}`;
}

function buildClearCookie(req) {
  const secure = isHttpsRequest(req) ? '; Secure' : '';
  return `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`;
}

function sanitizeNextPath(nextParam) {
  if (!nextParam || typeof nextParam !== 'string') return '/';
  const trimmed = nextParam.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || /[\r\n]/.test(trimmed)) {
    return '/';
  }
  return trimmed;
}

function getClientIp(req) {
  const xff = req && req.headers ? req.headers['x-forwarded-for'] : '';
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  const xRealIp = req && req.headers ? req.headers['x-real-ip'] : '';
  if (typeof xRealIp === 'string' && xRealIp.trim()) {
    return xRealIp.trim();
  }
  return (req && req.socket && req.socket.remoteAddress) || 'unknown';
}

function pruneExpiredAttempts(now) {
  if (failedAttempts.size <= 500) return;
  for (const [ip, entry] of failedAttempts.entries()) {
    const expiredLock = entry.lockedUntil && entry.lockedUntil <= now;
    const expiredWindow = !entry.lockedUntil && now - entry.firstFailAt > LOCKOUT_WINDOW_MS;
    if (expiredLock || expiredWindow) {
      failedAttempts.delete(ip);
    }
  }
}

function checkRateLimit(req) {
  const ip = getClientIp(req);
  const now = Date.now();
  const entry = failedAttempts.get(ip);
  if (!entry) return { allowed: true };

  if (entry.lockedUntil) {
    if (entry.lockedUntil > now) {
      return {
        allowed: false,
        retryAfterSec: Math.ceil((entry.lockedUntil - now) / 1000),
      };
    }
    failedAttempts.delete(ip);
    return { allowed: true };
  }

  if (now - entry.firstFailAt > LOCKOUT_WINDOW_MS) {
    failedAttempts.delete(ip);
  }
  return { allowed: true };
}

function recordFailedAttempt(req) {
  const ip = getClientIp(req);
  const now = Date.now();
  pruneExpiredAttempts(now);

  let entry = failedAttempts.get(ip);
  if (!entry || now - entry.firstFailAt > LOCKOUT_WINDOW_MS) {
    entry = { count: 0, firstFailAt: now, lockedUntil: 0 };
  }

  entry.count += 1;
  if (entry.count >= MAX_FAILED_ATTEMPTS) {
    entry.lockedUntil = now + LOCKOUT_WINDOW_MS;
    failedAttempts.set(ip, entry);
    return {
      locked: true,
      remainingAttempts: 0,
      retryAfterSec: Math.ceil(LOCKOUT_WINDOW_MS / 1000),
    };
  }

  failedAttempts.set(ip, entry);
  return {
    locked: false,
    remainingAttempts: MAX_FAILED_ATTEMPTS - entry.count,
    retryAfterSec: 0,
  };
}

function clearFailedAttempts(req) {
  const ip = getClientIp(req);
  failedAttempts.delete(ip);
}

module.exports = {
  COOKIE_NAME,
  APP_KEY_HEADER,
  SESSION_TTL_SECONDS,
  MAX_FAILED_ATTEMPTS,
  LOCKOUT_WINDOW_MS,
  FAIL_DELAY_MS,
  getConfiguredPassword,
  getConfiguredAppKey,
  getSigningKey,
  verifyPassword,
  verifyAppKey,
  isAppKeyAuthenticated,
  createSessionToken,
  verifySessionToken,
  parseCookies,
  isAuthenticated,
  isHttpsRequest,
  buildSessionCookie,
  buildClearCookie,
  sanitizeNextPath,
  getClientIp,
  checkRateLimit,
  recordFailedAttempt,
  clearFailedAttempts,
};
