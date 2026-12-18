const crypto = require('crypto');
const express = require('express');
const { promisify } = require('util');
const { getDb, saveDatabase } = require('./db');

const scrypt = promisify(crypto.scrypt);
const SESSION_COOKIE = 'starTradeSession';
const SESSION_LIFETIME_SECONDS = 8 * 60 * 60;
const MIN_PASSWORD_LENGTH = 12;
const MIN_ADMIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_LENGTH = 128;

function encodeBase64Url(value) {
  return Buffer.from(value)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function decodeBase64Url(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(base64 + '='.repeat((4 - base64.length % 4) % 4), 'base64');
}

function readCookie(request, name) {
  const cookies = String(request.headers.cookie || '').split(';');
  const entry = cookies.find((cookie) => cookie.trim().startsWith(`${name}=`));
  if (!entry) return '';
  try {
    return decodeURIComponent(entry.trim().slice(name.length + 1));
  } catch (error) {
    return '';
  }
}

function isValidEmail(email) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function createAuth({ adminEmail, adminPassword, sessionSecret }) {
  const normalizedAdminEmail = String(adminEmail || '').trim().toLowerCase();
  if (!isValidEmail(normalizedAdminEmail)) {
    throw new Error('ADMIN_EMAIL must be a valid email address.');
  }
  if (!adminPassword || String(adminPassword).length < MIN_ADMIN_PASSWORD_LENGTH) {
    throw new Error(`ADMIN_PASSWORD must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters.`);
  }
  if (!sessionSecret || Buffer.byteLength(sessionSecret) < 32) {
    throw new Error('SESSION_SECRET must contain at least 32 bytes.');
  }

  const secret = Buffer.from(sessionSecret);
  const adminPasswordHash = crypto.scryptSync(String(adminPassword), secret, 64);
  const router = express.Router();
  router.use((request, response, next) => {
    response.setHeader('Cache-Control', 'private, no-store');
    next();
  });

  function queryRow(sql, params) {
    const statement = getDb().prepare(sql);
    statement.bind(params);
    const row = statement.step() ? statement.getAsObject() : null;
    statement.free();
    return row;
  }

  function createToken(email, role) {
    const payload = encodeBase64Url(JSON.stringify({
      email,
      role,
      expiresAt: Date.now() + SESSION_LIFETIME_SECONDS * 1000
    }));
    const signature = encodeBase64Url(crypto.createHmac('sha256', secret).update(payload).digest());
    return `${payload}.${signature}`;
  }

  function getSession(request) {
    const token = readCookie(request, SESSION_COOKIE);
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra) return null;

    const expectedSignature = crypto.createHmac('sha256', secret).update(payload).digest();
    let suppliedSignature;
    try {
      suppliedSignature = decodeBase64Url(signature);
    } catch (error) {
      return null;
    }

    if (suppliedSignature.length !== expectedSignature.length ||
        !crypto.timingSafeEqual(suppliedSignature, expectedSignature)) {
      return null;
    }

    let session;
    try {
      session = JSON.parse(decodeBase64Url(payload).toString('utf8'));
    } catch (error) {
      return null;
    }

    if (!session.email || !['admin', 'user'].includes(session.role) ||
        !Number.isFinite(session.expiresAt) || session.expiresAt <= Date.now()) {
      return null;
    }

    if (session.role === 'admin') {
      return session.email === normalizedAdminEmail
        ? { email: normalizedAdminEmail, role: 'admin' }
        : null;
    }

    const allowed = queryRow(
      'SELECT email FROM allowed_emails WHERE email = ?',
      [session.email]
    );
    const account = queryRow(
      'SELECT email FROM user_accounts WHERE email = ?',
      [session.email]
    );
    return allowed && account
      ? { email: account.email, role: 'user' }
      : null;
  }

  function rejectUnauthenticated(request, response) {
    response.setHeader('Cache-Control', 'private, no-store');
    if (request.originalUrl.startsWith('/api/')) {
      return response.status(401).json({ error: 'Sign in is required.' });
    }

    const next = encodeURIComponent(`${request.originalUrl || '/'}`);
    const signInPath = request.path === '/admin' ||
      request.path === '/admin.html' ||
      request.path === '/accounts.html' ||
      request.path.startsWith('/api/allowed-emails')
      ? '/admin-login.html'
      : '/login.html';
    return response.redirect(`${signInPath}?next=${next}`);
  }

  function requireAuth(request, response, next) {
    response.setHeader('Cache-Control', 'private, no-store');
    const session = getSession(request);
    if (!session) return rejectUnauthenticated(request, response);
    request.auth = session;
    return next();
  }

  function requireAdmin(request, response, next) {
    response.setHeader('Cache-Control', 'private, no-store');
    const session = getSession(request);
    if (!session) return rejectUnauthenticated(request, response);
    if (session.role !== 'admin') {
      if (request.originalUrl.startsWith('/api/')) {
        return response.status(403).json({ error: 'Administrator access is required.' });
      }
      return response.status(403).send('Administrator access is required.');
    }
    request.auth = session;
    return next();
  }

  function setSessionCookie(response, email, role) {
    const token = createToken(email, role);
    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    response.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_LIFETIME_SECONDS}${secure}`
    );
  }

  function clearSessionCookie(response) {
    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    response.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`
    );
  }

  function validateCredentials(request, response) {
    const email = String(request.body?.email || '').trim().toLowerCase();
    const password = request.body?.password;
    if (!isValidEmail(email) || typeof password !== 'string' ||
        password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
      response.status(400).json({
        error: `Enter a valid email and a password between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`
      });
      return null;
    }
    return { email, password };
  }

  router.post('/register', async (request, response, next) => {
    const credentials = validateCredentials(request, response);
    if (!credentials) return;
    if (credentials.email === normalizedAdminEmail) {
      return response.status(403).json({ error: 'This address is reserved for the administrator.' });
    }

    const allowed = queryRow(
      'SELECT email FROM allowed_emails WHERE email = ?',
      [credentials.email]
    );
    if (!allowed) {
      return response.status(403).json({ error: 'This email has not been approved for an account.' });
    }
    if (queryRow('SELECT email FROM user_accounts WHERE email = ?', [credentials.email])) {
      return response.status(409).json({ error: 'An account already exists for this email.' });
    }

    try {
      const salt = crypto.randomBytes(16);
      const passwordHash = await scrypt(credentials.password, salt, 64);
      getDb().run(
        'INSERT INTO user_accounts (email, password_salt, password_hash) VALUES (?, ?, ?)',
        [credentials.email, salt.toString('hex'), Buffer.from(passwordHash).toString('hex')]
      );
      saveDatabase();
      setSessionCookie(response, credentials.email, 'user');
      return response.status(201).json({ email: credentials.email, role: 'user' });
    } catch (error) {
      if (String(error.message).includes('UNIQUE constraint failed: user_accounts.email')) {
        return response.status(409).json({ error: 'An account already exists for this email.' });
      }
      return next(error);
    }
  });

  router.post('/login', async (request, response, next) => {
    const credentials = validateCredentials(request, response);
    if (!credentials) return;

    const account = queryRow(
      'SELECT email, password_salt, password_hash FROM user_accounts WHERE email = ?',
      [credentials.email]
    );
    const allowed = queryRow(
      'SELECT email FROM allowed_emails WHERE email = ?',
      [credentials.email]
    );

    if (!account || !allowed) {
      return response.status(401).json({ error: 'Email or password is incorrect, or the account is not approved.' });
    }

    try {
      const actualHash = await scrypt(credentials.password, Buffer.from(account.password_salt, 'hex'), 64);
      const expectedHash = Buffer.from(account.password_hash, 'hex');
      if (actualHash.length !== expectedHash.length ||
          !crypto.timingSafeEqual(actualHash, expectedHash)) {
        return response.status(401).json({ error: 'Email or password is incorrect.' });
      }
      setSessionCookie(response, account.email, 'user');
      return response.json({ email: account.email, role: 'user' });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/admin/login', async (request, response, next) => {
    const email = String(request.body?.email || '').trim().toLowerCase();
    const password = request.body?.password;
    if (typeof password !== 'string' || password.length > MAX_PASSWORD_LENGTH ||
        email !== normalizedAdminEmail) {
      return response.status(401).json({ error: 'Email or password is incorrect.' });
    }

    try {
      const actualHash = await scrypt(password, secret, 64);
      if (!crypto.timingSafeEqual(actualHash, adminPasswordHash)) {
        return response.status(401).json({ error: 'Email or password is incorrect.' });
      }
      setSessionCookie(response, normalizedAdminEmail, 'admin');
      return response.json({ email: normalizedAdminEmail, role: 'admin' });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/me', requireAuth, (request, response) => {
    response.json(request.auth);
  });

  router.post('/logout', (request, response) => {
    clearSessionCookie(response);
    response.json({ success: true });
  });

  return {
    router,
    requireAuth,
    requireAdmin
  };
}

module.exports = { createAuth };
