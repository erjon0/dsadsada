const bcrypt = require('bcrypt');
const express = require('express');
const { getDb, saveDatabase } = require('../db');
const { requireAuth, requireAdmin } = require('./auth');

function queryRows(sql, params = []) {
  const statement = getDb().prepare(sql);
  statement.bind(params);
  const rows = [];
  while (statement.step()) rows.push(statement.getAsObject());
  statement.free();
  return rows;
}

function createAllowedUsersRouter() {
  const router = express.Router();
  router.use(requireAuth, requireAdmin);

  router.get('/', (req, res) => {
    res.json(queryRows('SELECT id, email, added_at FROM allowed_users ORDER BY added_at DESC, id DESC'));
  });

  router.post('/', async (req, res, next) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }
    if (Buffer.byteLength(password, 'utf8') < 8 || Buffer.byteLength(password, 'utf8') > 72) {
      return res.status(400).json({ error: 'Password must be 8 to 72 bytes long.' });
    }
    if (queryRows('SELECT id FROM allowed_users WHERE email = ?', [email]).length) {
      return res.status(409).json({ error: 'That email is already allowed.' });
    }

    try {
      const passwordHash = await bcrypt.hash(password, 12);
      getDb().run(
        'INSERT INTO allowed_users (email, password_hash) VALUES (?, ?)',
        [email, passwordHash]
      );
      const account = queryRows(
        'SELECT id, email, added_at FROM allowed_users WHERE email = ?', [email]
      )[0];
      saveDatabase();
      return res.status(201).json(account);
    } catch (error) {
      return next(error);
    }
  });

  router.delete('/', (req, res) => {
    const id = Number(req.body?.id ?? req.query.id);
    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ error: 'A valid account ID is required.' });
    }

    const account = queryRows('SELECT id, email FROM allowed_users WHERE id = ?', [id])[0];
    if (!account) return res.status(404).json({ error: 'Allowed account not found.' });
    if (account.email.toLowerCase() === req.app.locals.adminEmail.toLowerCase()) {
      return res.status(409).json({ error: 'The administrator account cannot be deleted here.' });
    }

    getDb().run('DELETE FROM allowed_users WHERE id = ?', [id]);
    saveDatabase();
    return res.json({ success: true, id });
  });

  return router;
}

module.exports = createAllowedUsersRouter;