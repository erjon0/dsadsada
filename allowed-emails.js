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

const router = express.Router();
router.use(requireAuth, requireAdmin);

router.get('/', (req, res) => {
  res.json(queryRows('SELECT id, email, role, added_at FROM allowed_emails ORDER BY added_at DESC, id DESC'));
});

router.post('/', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const role = String(req.body?.role || 'user').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }
  if (!['admin', 'user'].includes(role)) {
    return res.status(400).json({ error: 'Role must be admin or user.' });
  }

  const existing = queryRows('SELECT id FROM allowed_emails WHERE email = ?', [email])[0];
  if (existing) return res.status(409).json({ error: 'That email is already approved.' });

  getDb().run('INSERT INTO allowed_emails (email, role) VALUES (?, ?)', [email, role]);
  saveDatabase();
  return res.status(201).json(queryRows(
    'SELECT id, email, role, added_at FROM allowed_emails WHERE email = ?', [email]
  )[0]);
});

router.delete('/', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!email) return res.status(400).json({ error: 'Email is required.' });

  const target = queryRows('SELECT id, email, role FROM allowed_emails WHERE email = ?', [email])[0];
  if (!target) return res.status(404).json({ error: 'Approved email not found.' });

  if (target.role === 'admin') {
    const admins = Number(queryRows("SELECT COUNT(*) AS count FROM allowed_emails WHERE role = 'admin'")[0].count);
    if (admins <= 1) return res.status(409).json({ error: 'The last administrator cannot be removed.' });
  }

  getDb().run('DELETE FROM auth_sessions WHERE email = ?', [email]);
  getDb().run('DELETE FROM allowed_emails WHERE id = ?', [target.id]);
  saveDatabase();
  return res.json({ success: true, email });
});

module.exports = router;