const path = require('path');
const express = require('express');
const nodemailer = require('nodemailer');
const twilio = require('twilio');
const createOrdersRouter = require('./routes/orders');
const createAllowedEmailsRouter = require('./routes/allowed-emails');
const { initializeDatabase } = require('./db');
const { createAuth } = require('./auth');

const PORT = process.env.PORT || 3000;

function sendEmailConfirmation(order) {
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;

  if (!smtpUser || !smtpPass) {
    console.log('Email confirmation not sent: SMTP credentials not configured.');
    return Promise.resolve();
  }

  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT || 587) === 465,
    auth: {
      user: smtpUser,
      pass: smtpPass
    }
  });

  const itemSummary = order.items
    .map((item) => `${item.product_name} x ${item.quantity}`)
    .join(', ');

  return transporter.sendMail({
    from: smtpUser,
    to: order.email,
    subject: `Order confirmation #${order.id}`,
    text: `Hello ${order.customer_name},\n\nYour order #${order.id} has been received successfully. Total: €${Number(order.total || 0).toFixed(2)}\nItems: ${itemSummary}\n\nThanks for shopping with STAR TRADE.`
  });
}

function sendWhatsAppConfirmation(order) {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_WHATSAPP_FROM;
  const to = process.env.TWILIO_WHATSAPP_TO || process.env.WHATSAPP_TO;

  if (!accountSid || !authToken || !from || !to) {
    console.log('WhatsApp confirmation not sent: Twilio credentials not configured.');
    return Promise.resolve();
  }

  const client = twilio(accountSid, authToken);
  const itemSummary = order.items
    .map((item) => `${item.product_name} x ${item.quantity}`)
    .join(', ');

  return client.messages.create({
    from: `whatsapp:${from}`,
    to: `whatsapp:${to}`,
    body: `Hello ${order.customer_name}! Your STAR TRADE order #${order.id} is confirmed. Total: €${Number(order.total || 0).toFixed(2)}. Items: ${itemSummary}.`
  });
}

async function sendOrderConfirmation(order) {
  await Promise.allSettled([
    sendEmailConfirmation(order),
    sendWhatsAppConfirmation(order)
  ]);
}

function createApp({ auth = createAuth({
  adminEmail: process.env.ADMIN_EMAIL || 'Ebn@gmail.com',
  adminPassword: process.env.ADMIN_PASSWORD,
  sessionSecret: process.env.SESSION_SECRET
}), sendConfirmation = sendOrderConfirmation } = {}) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api/auth', auth.router);
  app.use('/api/allowed-emails', auth.requireAdmin, createAllowedEmailsRouter());
  app.use('/api/orders', auth.requireAuth, createOrdersRouter({
    sendOrderConfirmation: sendConfirmation,
    requireAdmin: auth.requireAdmin
  }));

  app.get('/login', (req, res) => {
    res.sendFile(path.join(__dirname, 'login.html'));
  });
  app.get('/admin-login', (req, res) => {
    res.sendFile(path.join(__dirname, 'admin-login.html'));
  });

  app.get('/admin', auth.requireAdmin, (req, res) => {
    res.sendFile(path.join(__dirname, 'admin.html'));
  });

  app.use((req, res, next) => {
    let requestPath;
    try {
      requestPath = decodeURIComponent(req.path).replace(/\\/g, '/');
    } catch (error) {
      return res.sendStatus(400);
    }

    const normalizedPath = path.posix.normalize(requestPath).toLowerCase();
    const sensitiveDataFile = /\.(?:sqlite(?:-(?:journal|shm|wal))?|sqlite3?|db|env)$/i.test(normalizedPath);
    const privateFiles = new Set([
      '/auth.js',
      '/db.js',
      '/server.js',
      '/orders.sqlite',
      '/readme.md',
      '/package.json',
      '/package-lock.json'
    ]);
    if (sensitiveDataFile ||
        privateFiles.has(normalizedPath) ||
        normalizedPath.startsWith('/routes/') ||
        normalizedPath.startsWith('/test/') ||
        normalizedPath.startsWith('/node_modules/') ||
        normalizedPath.startsWith('/.git/') ||
        normalizedPath.startsWith('/.venv/')) {
      return res.sendStatus(404);
    }

    if (['/login.html', '/admin-login.html'].includes(normalizedPath)) {
      return next();
    }

    if (['/admin.html', '/accounts.html'].includes(normalizedPath)) {
      return auth.requireAdmin(req, res, next);
    }

    return auth.requireAuth(req, res, next);
  });

  app.use(express.static(path.join(__dirname), { dotfiles: 'ignore' }));
  return app;
}

async function startServer() {
  const app = createApp();
  await initializeDatabase({ initialAllowedEmails: ['er133@dood.com'] });
  return app.listen(PORT, () => {
    console.log(`STAR TRADE server running on http://localhost:${PORT}`);
  });
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error('Server startup failed:', error);
    process.exit(1);
  });
}

module.exports = { createApp, startServer };
