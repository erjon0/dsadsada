const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'star-trade-auth-'));
process.env.DATABASE_PATH = path.join(temporaryDirectory, 'test.sqlite');

const { initializeDatabase } = require('../db');
const { createAuth } = require('../auth');
const { createApp } = require('../server');

const adminEmail = 'admin@example.test';
const adminPassword = 'Test-Only-Admin-Password';
const userEmail = 'er133@dood.com';
const userPassword = 'Test-Only-User-Password';
let server;
let origin;

before(async () => {
  await initializeDatabase({ initialAllowedEmails: [userEmail] });
  const auth = createAuth({
    adminEmail,
    adminPassword,
    sessionSecret: 'test-only-session-secret-that-is-long-enough'
  });
  server = createApp({ auth, sendConfirmation: async () => {} }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
});

async function postJson(route, body, cookie) {
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;
  return fetch(`${origin}${route}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    redirect: 'manual'
  });
}

function getCookie(response) {
  const setCookie = response.headers.get('set-cookie');
  assert.ok(setCookie, 'expected a session cookie');
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  return setCookie.split(';')[0];
}

test('approved accounts and administrators receive separate, enforced access', async () => {
  const loginPage = await fetch(`${origin}/login.html`);
  assert.equal(loginPage.status, 200);
  const adminLoginPage = await fetch(`${origin}/admin-login.html`);
  assert.equal(adminLoginPage.status, 200);
  assert.equal((await fetch(`${origin}/health`)).status, 200);

  const privatePage = await fetch(`${origin}/`, { redirect: 'manual' });
  assert.equal(privatePage.status, 302);
  assert.match(privatePage.headers.get('location'), /^\/login\.html\?/);
  assert.equal((await fetch(`${origin}/api/allowed-emails`)).status, 401);
  assert.equal((await fetch(`${origin}/api/orders`)).status, 401);
  assert.equal((await fetch(`${origin}/orders.sqlite`)).status, 404);
  assert.equal((await fetch(`${origin}/db.js`)).status, 404);
  assert.equal((await fetch(`${origin}/routes/orders.js`)).status, 404);
  assert.equal((await fetch(`${origin}/..%5Corders.sqlite`)).status, 404);

  const deniedRegistration = await postJson('/api/auth/register', {
    email: 'not-approved@example.test',
    password: userPassword
  });
  assert.equal(deniedRegistration.status, 403);

  const registration = await postJson('/api/auth/register', {
    email: userEmail,
    password: userPassword
  });
  assert.equal(registration.status, 201);
  const userCookie = getCookie(registration);
  assert.equal((await postJson('/api/auth/register', {
    email: userEmail,
    password: userPassword
  })).status, 409);

  const userLogin = await postJson('/api/auth/login', {
    email: userEmail,
    password: userPassword
  });
  assert.equal(userLogin.status, 200);
  assert.equal((await postJson('/api/auth/login', {
    email: userEmail,
    password: 'Definitely-Wrong-Password'
  })).status, 401);
  const userSession = await fetch(`${origin}/api/auth/me`, {
    headers: { Cookie: userCookie }
  });
  assert.deepEqual(await userSession.json(), { email: userEmail, role: 'user' });

  assert.equal((await fetch(`${origin}/admin`, {
    headers: { Cookie: userCookie },
    redirect: 'manual'
  })).status, 403);
  assert.equal((await fetch(`${origin}/api/allowed-emails`, {
    headers: { Cookie: userCookie }
  })).status, 403);

  const orderResponse = await postJson('/api/orders', {
    customer_name: 'Approved User',
    email: 'spoofed@example.test',
    phone: '555-0100',
    location: 'Test location',
    total: 25,
    items: [{ name: 'Test product', quantity: 1, price: 25 }]
  }, userCookie);
  assert.equal(orderResponse.status, 201);
  const order = await orderResponse.json();
  assert.equal(order.email, userEmail);

  const adminLogin = await postJson('/api/auth/admin/login', {
    email: adminEmail,
    password: adminPassword
  });
  assert.equal(adminLogin.status, 200);
  const adminCookie = getCookie(adminLogin);
  assert.equal((await fetch(`${origin}/admin`, {
    headers: { Cookie: adminCookie }
  })).status, 200);
  assert.equal((await fetch(`${origin}/accounts.html`, {
    headers: { Cookie: adminCookie }
  })).status, 200);
  assert.equal((await postJson('/api/auth/admin/login', {
    email: adminEmail,
    password: 'Definitely-Wrong-Password'
  })).status, 401);

  const allowedEmails = await fetch(`${origin}/api/allowed-emails`, {
    headers: { Cookie: adminCookie }
  });
  assert.equal(allowedEmails.status, 200);
  const allowedEntries = await allowedEmails.json();
  const approvedEntry = allowedEntries.find((entry) => entry.email === userEmail);
  assert.ok(approvedEntry);

  const secondOrderResponse = await postJson('/api/orders', {
    customer_name: 'Admin Order',
    email: 'another-customer@example.test',
    phone: '555-0101',
    location: 'Another location',
    total: 15,
    items: [{ name: 'Another product', quantity: 1, price: 15 }]
  }, adminCookie);
  assert.equal(secondOrderResponse.status, 201);
  const secondOrder = await secondOrderResponse.json();

  const userOrders = await fetch(`${origin}/api/orders`, {
    headers: { Cookie: userCookie }
  });
  assert.deepEqual((await userOrders.json()).map((entry) => entry.email), [userEmail]);
  assert.equal((await fetch(`${origin}/api/orders/${secondOrder.id}`, {
    headers: { Cookie: userCookie }
  })).status, 404);
  const allOrders = await fetch(`${origin}/api/orders`, {
    headers: { Cookie: adminCookie }
  });
  assert.equal((await allOrders.json()).length, 2);

  const revokeApproval = await fetch(`${origin}/api/allowed-emails/${approvedEntry.id}`, {
    method: 'PATCH',
    headers: {
      Cookie: adminCookie,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ email: 'revoked@example.test' })
  });
  assert.equal(revokeApproval.status, 200);
  assert.equal((await fetch(`${origin}/api/auth/me`, {
    headers: { Cookie: userCookie }
  })).status, 401);

  await initializeDatabase({ initialAllowedEmails: [userEmail] });
  const updatedAllowedEmails = await fetch(`${origin}/api/allowed-emails`, {
    headers: { Cookie: adminCookie }
  });
  assert.ok(!(await updatedAllowedEmails.json()).some((entry) => entry.email === userEmail));
});
