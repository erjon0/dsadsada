async function addSessionControls() {
  const response = await fetch('/api/auth/me');
  if (response.status === 401) {
    window.location.replace('/login.html');
    return;
  }
  if (!response.ok) {
    throw new Error('Unable to verify your sign-in. Please refresh the page.');
  }

  const session = await response.json();
  const emailInput = document.querySelector('#checkout-form input[name="email"]');
  if (emailInput && session.role === 'user') {
    emailInput.value = session.email;
    emailInput.readOnly = true;
  }

  const accountBox = document.querySelector('.account-box');
  if (accountBox) {
    const strong = accountBox.querySelector('strong');
    const span = accountBox.querySelector('span');
    if (strong) strong.textContent = 'Signed in';
    if (span) span.textContent = session.email;
  }

  const controls = document.createElement('div');
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'Account session');
  controls.style.cssText = [
    'position:fixed',
    'left:12px',
    'bottom:12px',
    'z-index:1000',
    'display:flex',
    'align-items:center',
    'gap:10px',
    'padding:9px 12px',
    'border:1px solid #d1d5db',
    'border-radius:8px',
    'background:#fff',
    'color:#111827',
    'box-shadow:0 4px 14px rgba(17,24,39,.15)',
    'font:13px Arial,sans-serif'
  ].join(';');

  const identity = document.createElement('span');
  identity.textContent = `${session.role === 'admin' ? 'Administrator' : 'Signed in'}: ${session.email}`;
  const signOut = document.createElement('button');
  signOut.type = 'button';
  signOut.textContent = 'Sign out';
  signOut.style.cssText = 'padding:7px 10px;border:0;border-radius:5px;background:#0f172a;color:#fff;font-weight:700;cursor:pointer';
  signOut.addEventListener('click', async () => {
    signOut.disabled = true;
    try {
      const logoutResponse = await fetch('/api/auth/logout', { method: 'POST' });
      if (!logoutResponse.ok) throw new Error('Unable to sign out. Please try again.');
      window.location.replace(session.role === 'admin' ? '/admin-login.html' : '/login.html');
    } catch (error) {
      signOut.disabled = false;
      window.alert(error.message);
    }
  });

  controls.append(identity, signOut);
  document.body.append(controls);
}

addSessionControls().catch((error) => {
  const notice = document.createElement('p');
  notice.setAttribute('role', 'alert');
  notice.textContent = error.message || 'Unable to verify your sign-in.';
  notice.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:1000;padding:10px 12px;border:1px solid #991b1b;border-radius:8px;background:#fff;color:#991b1b;font:14px Arial,sans-serif';
  document.body.append(notice);
});
