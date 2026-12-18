const bcrypt = require('bcrypt');
const express = require('express');
const session = require('express-session');
const { rateLimit } = require('express-rate-limit');
const { getDb, saveDatabase } = require('../db');

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Try again later.' }
});

function queryRows(sql, params = []) {
  const statement = getDb().prepare(sql);
  statement.bind(params);
  const rows = [];
  while (statement.step()) rows.push(statement.getAsObject());
  statement.free();
  return rows;
}

class SqlJsSessionStore extends session.Store {
  get(sid, callback) {
    try {
      const row = queryRows('SELECT expires_at, session_data FROM app_sessions WHERE sid = ?', [sid])[0];
      if (!row) return process.nextTick(callback, null, null);
      if (Number(row.expires_at) <= Date.now()) {
        getDb().run('DELETE FROM app_sessions WHERE sid = ?', [sid]);
        saveDatabase();
        return process.nextTick(callback, null, null);
      }
      return process.nextTick(callback, null, JSON.parse(row.session_data));
    } catch (error) {
      return process.nextTick(callback, error);
    }
  }

  set(sid, sessionData, callback = () => {}) {
    try {
      const cookieExpiry = sessionData.cookie?.expires
        ? new Date(sessionData.cookie.expires).getTime()
        : Date.now() + Number(sessionData.cookie?.maxAge || SESSION_TTL_MS);
      getDb().run(
        'INSERT OR REPLACE INTO app_sessions (sid, expires_at, session_data) VALUES (?, ?, ?)',
        [sid, cookieExpiry, JSON.stringify(sessionData)]
      );
      saveDatabase();
      return process.nextTick(callback, null);
    } catch (error) {
      return process.nextTick(callback, error);
    }
  }

  destroy(sid, callback = () => {}) {
    try {
      getDb().run('DELETE FROM app_sessions WHERE sid = ?', [sid]);
      saveDatabase();
      return process.nextTick(callback, null);
    } catch (error) {
      return process.nextTick(callback, error);
    }
  }

  touch(sid, sessionData, callback = () => {}) {
    this.set(sid, sessionData, callback);
  }
}

function createSessionMiddleware(secret) {
  return session({
    name: 'startrade.sid',
    secret,
    store: new SqlJsSessionStore(),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: SESSION_TTL_MS
    }
  });
}

function requireAuth(req, res, next) {
  const account = req.session?.user;
  if (account) {
    const activeAccount = queryRows(
      'SELECT id, email FROM allowed_users WHERE id = ? AND email = ?',
      [account.id, account.email]
    )[0];
    if (activeAccount) {
      req.user = { id: Number(activeAccount.id), email: activeAccount.email };
      return next();
    }
    req.session.destroy(() => {});
  }

  if (!req.path.startsWith('/api/') && req.accepts('html')) {
    return res.redirect('/login.html');
  }
  return res.status(401).json({ error: 'Authentication required.' });
}

function requireAdmin(req, res, next) {
  const adminEmail = req.app.locals.adminEmail;
  if (!req.user || req.user.email.toLowerCase() !== adminEmail.toLowerCase()) {
    return res.status(403).json({ error: 'Administrator access required.' });
  }
  return next();
}

function createAuthRouter({ adminEmail }) {
  const router = express.Router();

  router.post('/login', loginLimiter, async (req, res, next) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
      !password || Buffer.byteLength(password, 'utf8') > 72
    ) {
      return res.status(401).json({ error: 'Email or password is incorrect.' });
    }

    try {
      const account = queryRows(
        'SELECT id, email, password_hash FROM allowed_users WHERE email = ?',
        [email]
      )[0];
      const passwordMatches = account && await bcrypt.compare(password, account.password_hash);
      if (!passwordMatches) return res.status(401).json({ error: 'Email or password is incorrect.' });

      return req.session.regenerate((error) => {
        if (error) return next(error);
        req.session.user = { id: Number(account.id), email: account.email };
        return req.session.save((saveError) => {
          if (saveError) return next(saveError);
          return res.json({
            authenticated: true,
            isAdmin: account.email.toLowerCase() === adminEmail.toLowerCase(),
            redirectTo: account.email.toLowerCase() === adminEmail.toLowerCase() ? '/admin' : '/'
          });
        });
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/logout', (req, res, next) => {
    if (!req.session) return res.json({ success: true });
    req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie('startrade.sid', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' });
      return res.json({ success: true });
    });
  });

  router.get('/session', requireAuth, (req, res) => {
    res.json({ authenticated: true, email: req.user.email, isAdmin: req.user.email.toLowerCase() === adminEmail.toLowerCase() });
  });

  return router;
}

module.exports = { createAuthRouter, createSessionMiddleware, requireAuth, requireAdmin };