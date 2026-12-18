const express = require('express');
const { getDb, saveDatabase } = require('../db');

function createOrdersRouter({ sendOrderConfirmation, requireAdmin }) {
  const router = express.Router();

  function queryRows(sql, params = []) {
    const db = getDb();
    const stmt = db.prepare(sql);
    stmt.bind(params);

    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }

    stmt.free();
    return rows;
  }

  function getOrderWithItems(orderRow) {
    const items = queryRows(
      'SELECT product_name, quantity, price FROM order_items WHERE order_id = ? ORDER BY id ASC',
      [orderRow.id]
    );

    return {
      ...orderRow,
      payment_method: orderRow.payment_method || 'cash',
      location: orderRow.location || 'Not provided',
      items: items.map((item) => ({
        product_name: item.product_name,
        quantity: Number(item.quantity),
        price: Number(item.price)
      }))
    };
  }

  router.get('/', (req, res) => {
    const orders = req.auth.role === 'admin'
      ? queryRows('SELECT * FROM orders ORDER BY id DESC')
      : queryRows('SELECT * FROM orders WHERE email = ? COLLATE NOCASE ORDER BY id DESC', [req.auth.email]);
    res.json(orders.map(getOrderWithItems));
  });

  router.get('/:id', (req, res) => {
    const order = queryRows('SELECT * FROM orders WHERE id = ?', [req.params.id])[0];

    if (!order || (req.auth.role !== 'admin' &&
        order.email.toLowerCase() !== req.auth.email.toLowerCase())) {
      return res.status(404).json({ error: 'Order not found' });
    }

    return res.json(getOrderWithItems(order));
  });

  router.post('/', (req, res) => {
    const { customer_name, email, phone, total, payment_method, location, items } = req.body || {};

    if (!customer_name || !email || !phone || !Array.isArray(items) || !items.length) {
      return res.status(400).json({
        error: 'customer_name, email, phone, and items are required.'
      });
    }

    const validPayments = ['cash', 'card'];
    const normalizedPayment = String(payment_method || 'cash').toLowerCase();

    if (!validPayments.includes(normalizedPayment)) {
      return res.status(400).json({ error: 'payment_method must be cash or card.' });
    }

    const db = getDb();
    const orderTotal = Number(total || 0);

    try {
      db.run(
        `INSERT INTO orders (customer_name, email, phone, total, status, payment_method, location, created_at)
         VALUES (?, ?, ?, ?, 'pending', ?, ?, datetime('now'))`,
        [
          String(customer_name).trim(),
          req.auth.role === 'admin' ? String(email).trim() : req.auth.email,
          String(phone).trim(),
          orderTotal,
          normalizedPayment,
          String(location || '').trim()
        ]
      );

      const orderResult = db.exec('SELECT last_insert_rowid() AS id');
      const orderId = Number(orderResult[0]?.values?.[0]?.[0] || 0);

      const itemStatement = db.prepare(`
        INSERT INTO order_items (order_id, product_name, quantity, price)
        VALUES (?, ?, ?, ?)
      `);

      items.forEach((item) => {
        itemStatement.bind([
          orderId,
          String(item.name || item.product_name || 'Product').trim(),
          Number(item.quantity || 0),
          Number(item.price || 0)
        ]);
        itemStatement.step();
        itemStatement.reset();
      });

      itemStatement.free();
      saveDatabase();

      const newOrder = queryRows('SELECT * FROM orders WHERE id = ?', [orderId])[0];
      const orderWithItems = getOrderWithItems(newOrder);

      if (typeof sendOrderConfirmation === 'function') {
        sendOrderConfirmation(orderWithItems).catch((error) => {
          console.error('Could not send confirmation:', error);
        });
      }

      return res.status(201).json(orderWithItems);
    } catch (error) {
      console.error('Order creation failed:', error);
      return res.status(500).json({ error: 'Unable to create order.' });
    }
  });

  router.patch('/:id/status', requireAdmin, (req, res) => {
    const { status } = req.body || {};
    const validStatuses = ['pending', 'paid', 'processing', 'shipped', 'completed', 'cancelled'];

    if (!validStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid status.' });
    }

    const db = getDb();
    const result = db.run('UPDATE orders SET status = ? WHERE id = ?', [status, req.params.id]);

    if (!result.changes) {
      return res.status(404).json({ error: 'Order not found.' });
    }

    const updatedOrder = queryRows('SELECT * FROM orders WHERE id = ?', [req.params.id])[0];
    saveDatabase();
    return res.json(updatedOrder);
  });

  router.delete('/:id', requireAdmin, (req, res) => {
    const db = getDb();
    const orderCheck = queryRows('SELECT id FROM orders WHERE id = ?', [req.params.id]);

    if (!orderCheck.length) {
      return res.status(404).json({ error: 'Order not found.' });
    }

    db.run('DELETE FROM order_items WHERE order_id = ?', [req.params.id]);
    const result = db.run('DELETE FROM orders WHERE id = ?', [req.params.id]);

    if (!result.changes) {
      return res.status(404).json({ error: 'Order not found.' });
    }

    saveDatabase();
    return res.json({ success: true, id: Number(req.params.id) });
  });

  return router;
}

module.exports = createOrdersRouter;
