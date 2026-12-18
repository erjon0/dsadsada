# STAR TRADE Order System

This project includes a Node.js + Express backend with SQLite for saving orders and private, allowlist-controlled storefront access.

## Features

- Save orders to SQLite
- View all orders in an admin page
- Send a confirmation email after checkout
- Keep the static storefront front-end
- Require an approved account to access storefront pages and APIs
- Manage approved email addresses through the administrator account

## Install

```bash
npm install
```

## Run

Generate a session signing key once, keep it private, and reuse it across server restarts. In PowerShell, configure the administrator email/password and paste that stable key:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
$env:ADMIN_EMAIL = 'Ebn@gmail.com'
$env:ADMIN_PASSWORD = '<the administrator password you chose>'
$env:SESSION_SECRET = '<the stable 64-character key generated above>'
npm start
```

Keep `ADMIN_PASSWORD` and `SESSION_SECRET` in the hosting environment; do not commit them to source control. The server requires at least 10 characters for the administrator password and 32 bytes for the session secret. Keep the chosen admin password unchanged when setting `ADMIN_PASSWORD`.

Then open:

- http://localhost:3000/login.html for regular account sign-in or registration
- http://localhost:3000/admin-login.html for administrator sign-in

Only emails already present in the administrator-managed Allowed Accounts list can register. The email `er133@dood.com` is approved initially. An approved user chooses a password during registration. The administrator email defaults to `Ebn@gmail.com`; the administrator password must be configured as described above.

The storefront and account-management data are enforced by the server, not just hidden in the browser. The administrator can manage approved email addresses at `/accounts.html` and orders at `/admin`.

Run the focused access-control tests with:

```powershell
npm test
```

## Database

This version uses SQL.js, which is a pure JavaScript SQLite-compatible engine. It stores data in a local `orders.sqlite` file, so it works without native C++ build tools on Windows.
User password hashes and approved emails are stored in that database. Set `DATABASE_PATH` to use a different database file.

## Email confirmation

To send real emails, set these environment variables before starting the app:

```bash
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-app-password
```

If these are not set, the app will log the order details instead of sending an email.

## Order flow

1. Customer adds products to cart.
2. Customer clicks checkout.
3. The signed-in account supplies the order email; the customer enters their name, phone, and delivery location.
4. The order is sent to the Express API.
5. The server saves the order and items to SQLite.
6. The customer receives a confirmation message.
7. The company can view all orders at `/admin`.
