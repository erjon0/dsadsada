const CART_STORAGE_KEY = 'starTradeCart';
const ORDERS_STORAGE_KEY = 'starTradeOrders';

function readStorage(key) {
  try {
    const storedValue = window.localStorage.getItem(key);
    return storedValue ? JSON.parse(storedValue) : [];
  } catch (error) {
    return [];
  }
}

function writeStorage(key, value) {
  window.localStorage.setItem(key, JSON.stringify(value));
}

function getCartItems() {
  return readStorage(CART_STORAGE_KEY);
}

function saveCartItems(items) {
  writeStorage(CART_STORAGE_KEY, items);
}

function getOrders() {
  return readStorage(ORDERS_STORAGE_KEY);
}

function saveOrders(orders) {
  writeStorage(ORDERS_STORAGE_KEY, orders);
}

async function submitOrderToApi(orderPayload) {
  const response = await fetch('/api/orders', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(orderPayload)
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'Unable to place order.');
  }

  return response.json();
}

function updateCartBadge() {
  const cartCount = document.querySelector('.cart-count');
  const totalItems = getCartItems().reduce((sum, item) => sum + Number(item.quantity || 0), 0);

  if (cartCount) {
    cartCount.textContent = String(totalItems);
  }
}

function formatMoney(value) {
  return new Intl.NumberFormat('en-IE', {
    style: 'currency',
    currency: 'EUR'
  }).format(Number(value || 0));
}

function extractProductPrice(card) {
  const valueText = card.querySelector('.price-value')?.textContent || '0';
  const fractionText = card.querySelector('.price-fraction')?.textContent || '0';
  const whole = Number.parseFloat(valueText) || 0;
  const fraction = Number.parseFloat(fractionText.replace(/[^\d.]/g, '')) || 0;
  return whole + fraction / 100;
}

function addToCart(productName, productPrice, quantity = 1) {
  const cart = getCartItems();
  const existingProduct = cart.find((item) => item.name === productName);

  if (existingProduct) {
    existingProduct.quantity += quantity;
  } else {
    cart.push({
      name: productName,
      price: Number(productPrice),
      quantity: Number(quantity)
    });
  }

  saveCartItems(cart);
  updateCartBadge();
}

function renderCartPage() {
  const cartItemsContainer = document.getElementById('cart-items-container');
  const cartSubtotal = document.getElementById('cart-subtotal');
  const cartTotal = document.getElementById('cart-total');
  const checkoutButton = document.getElementById('checkout-btn');

  if (!cartItemsContainer) {
    return;
  }

  const cart = getCartItems();

  if (!cart.length) {
    cartItemsContainer.innerHTML = `
      <div class="empty-state">
        <h2>Your cart is empty</h2>
        <p>Add a few tools and come back here anytime.</p>
        <a href="index.html" class="empty-cart-link">Go shopping</a>
      </div>
    `;

    if (cartSubtotal) cartSubtotal.textContent = formatMoney(0);
    if (cartTotal) cartTotal.textContent = formatMoney(0);
    if (checkoutButton) checkoutButton.disabled = true;
    return;
  }

  let subtotal = 0;

  const itemRows = cart
    .map((item) => {
      const itemTotal = Number(item.price || 0) * Number(item.quantity || 0);
      subtotal += itemTotal;

      return `
        <div class="cart-item" data-name="${item.name}">
          <div class="cart-item-info">
            <div class="cart-item-thumb"></div>
            <div>
              <h3>${item.name}</h3>
              <p>${formatMoney(item.price)} each</p>
            </div>
          </div>

          <div class="cart-item-controls">
            <div class="cart-qty-box">
              <button type="button" class="mini-qty-btn" data-action="minus" data-name="${item.name}">−</button>
              <span class="mini-qty-value">${item.quantity}</span>
              <button type="button" class="mini-qty-btn" data-action="plus" data-name="${item.name}">+</button>
            </div>
            <button type="button" class="remove-item-btn" data-name="${item.name}">Remove</button>
          </div>

          <strong class="cart-item-total">${formatMoney(itemTotal)}</strong>
        </div>
      `;
    })
    .join('');

  cartItemsContainer.innerHTML = itemRows;

  if (cartSubtotal) cartSubtotal.textContent = formatMoney(subtotal);
  if (cartTotal) cartTotal.textContent = formatMoney(subtotal);
  if (checkoutButton) checkoutButton.disabled = false;

  document.querySelectorAll('.mini-qty-btn').forEach((button) => {
    button.addEventListener('click', () => {
      const productName = button.dataset.name;
      const currentCart = getCartItems();
      const item = currentCart.find((entry) => entry.name === productName);

      if (!item) return;

      const delta = button.dataset.action === 'plus' ? 1 : -1;
      item.quantity += delta;

      if (item.quantity <= 0) {
        const filteredCart = currentCart.filter((entry) => entry.name !== productName);
        saveCartItems(filteredCart);
      } else {
        saveCartItems(currentCart);
      }

      renderCartPage();
      updateCartBadge();
    });
  });

  document.querySelectorAll('.remove-item-btn').forEach((button) => {
    button.addEventListener('click', () => {
      const productName = button.dataset.name;
      saveCartItems(getCartItems().filter((item) => item.name !== productName));
      renderCartPage();
      updateCartBadge();
    });
  });

  const checkoutForm = document.getElementById('checkout-form');
  checkoutForm?.addEventListener('submit', async (event) => {
    event.preventDefault();

    const cart = getCartItems();
    if (!cart.length) {
      window.alert('Your cart is empty.');
      return;
    }

    const formData = new FormData(checkoutForm);
    const customerName = String(formData.get('customer_name') || '').trim();
    const email = String(formData.get('email') || '').trim();
    const phone = String(formData.get('phone') || '').trim();
    const location = String(formData.get('location') || '').trim();
    const paymentMethod = String(formData.get('payment_method') || 'cash').trim().toLowerCase();

    if (!customerName || !email || !phone || !location) {
      window.alert('Please complete your name, email, phone number, and delivery location before placing the order.');
      return;
    }

    if (!['cash', 'card'].includes(paymentMethod)) {
      window.alert('Please choose a valid payment method.');
      return;
    }

    const total = cart.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 0), 0);

    try {
      await submitOrderToApi({
        customer_name: customerName,
        email,
        phone,
        location,
        payment_method: paymentMethod,
        total,
        items: cart
      });

      checkoutForm.reset();
      saveOrders([]);
      saveCartItems([]);
      updateCartBadge();
      renderCartPage();
      window.alert('Your order has been placed successfully. A confirmation will be sent to your email and WhatsApp if configured.');
    } catch (error) {
      window.alert(error.message || 'Unable to place order.');
    }
  });
}

async function renderOrdersPage() {
  const container = document.getElementById('orders-container');
  if (!container) return;

  try {
    const response = await fetch('/api/orders');
    if (!response.ok) {
      throw new Error('Unable to fetch orders');
    }

    const orders = await response.json();

    if (!orders.length) {
      container.innerHTML = `
        <div class="empty-state">
          <h2>No orders yet</h2>
          <p>Your order history will appear here after checkout.</p>
          <a href="index.html" class="empty-cart-link">Shop tools</a>
        </div>
      `;
      return;
    }

    container.innerHTML = orders
      .map((order) => {
        const itemsMarkup = (order.items || [])
          .map((item) => `
            <div class="order-line">
              <span>${item.product_name || item.name} x ${item.quantity}</span>
              <strong>${formatMoney(Number(item.price || 0) * Number(item.quantity || 0))}</strong>
            </div>
          `)
          .join('');

        const orderDate = new Date(order.created_at || order.date).toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'short',
          year: 'numeric'
        });

        return `
          <article class="order-card">
            <div class="order-card-header">
              <div>
                <span class="order-label">Order #${order.id}</span>
                <h3>${orderDate}</h3>
              </div>
              <strong>${formatMoney(order.total)}</strong>
            </div>
            <div class="order-items">${itemsMarkup}</div>
          </article>
        `;
      })
      .join('');
  } catch (error) {
    container.innerHTML = `
      <div class="empty-state">
        <h2>No orders yet</h2>
        <p>Your order history will appear here after checkout.</p>
        <a href="index.html" class="empty-cart-link">Shop tools</a>
      </div>
    `;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('a[href="#"]').forEach((link) => {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      link.setAttribute('aria-disabled', 'true');
    });
  });

  updateCartBadge();

  document.querySelectorAll('.product-card').forEach((card) => {
    if (card.querySelector('.product-actions')) {
      return;
    }

    const actions = document.createElement('div');
    actions.className = 'product-actions';

    const qtyWrap = document.createElement('div');
    qtyWrap.className = 'quantity-picker';

    const minusBtn = document.createElement('button');
    minusBtn.type = 'button';
    minusBtn.className = 'qty-btn';
    minusBtn.textContent = '−';

    const qtyInput = document.createElement('input');
    qtyInput.type = 'number';
    qtyInput.min = '1';
    qtyInput.value = '1';
    qtyInput.className = 'qty-input';
    qtyInput.setAttribute('aria-label', 'Quantity');

    const plusBtn = document.createElement('button');
    plusBtn.type = 'button';
    plusBtn.className = 'qty-btn';
    plusBtn.textContent = '+';

    const buyBtn = document.createElement('button');
    buyBtn.type = 'button';
    buyBtn.className = 'buy-btn';
    buyBtn.textContent = 'Buy';

    const stepQuantity = (delta) => {
      const nextValue = Number.parseInt(qtyInput.value || '1', 10) + delta;
      qtyInput.value = String(Math.max(1, nextValue));
    };

    minusBtn.addEventListener('click', () => stepQuantity(-1));
    plusBtn.addEventListener('click', () => stepQuantity(1));

    buyBtn.addEventListener('click', () => {
      const quantity = Number.parseInt(qtyInput.value || '1', 10) || 1;
      const title = card.querySelector('.product-title')?.textContent?.trim() || 'Product';
      const itemPrice = extractProductPrice(card);
      addToCart(title, itemPrice, quantity);

      buyBtn.textContent = 'Added';
      buyBtn.disabled = true;
      window.setTimeout(() => {
        buyBtn.textContent = 'Buy';
        buyBtn.disabled = false;
      }, 900);
    });

    qtyWrap.append(minusBtn, qtyInput, plusBtn);
    actions.append(qtyWrap, buyBtn);
    card.appendChild(actions);
  });

  document.querySelectorAll('.add-cart-btn').forEach((button) => {
    button.addEventListener('click', () => {
      const card = button.closest('.product-card');
      const productName = card?.querySelector('.product-title')?.textContent?.trim() || 'Product';
      const productPrice = card ? extractProductPrice(card) : 0;
      addToCart(productName, productPrice, 1);

      const originalText = button.textContent;
      button.textContent = 'Added';
      button.disabled = true;

      window.setTimeout(() => {
        button.textContent = originalText;
        button.disabled = false;
      }, 900);
    });
  });

  const searchInput = document.querySelector('.search-input');
  const searchButton = document.querySelector('.search-btn');
  const searchCategory = document.querySelector('.search-category');

  const normalizeForSearch = (value = '') => value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const productRoutes = [
    {
      page: 'power-tools.html',
      keywords: [
        'heavy duty cordless combo kit',
        'brushless hammer drill with battery',
        'circular saw with laser guide',
        'impact driver set',
        'drill',
        'saw',
        'driver',
        'impact',
        'grinder',
        'combo kit',
        'power tools'
      ]
    },
    {
      page: 'hand-tools.html',
      keywords: [
        'mechanic tool set 160 pieces',
        'mechanic tool set',
        'precision screwdriver kit',
        'adjustable wrench and pliers combo',
        'ratchet spanner set 20 pieces',
        'ratchet spanner set',
        'wrench',
        'pliers',
        'screwdriver',
        'spanner',
        'tool set',
        'hand tools'
      ]
    },
    {
      page: 'safety.html',
      keywords: [
        'impact resistant safety helmet',
        'cut resistant work gloves',
        'protective goggles with anti fog lens',
        'ear protection noise reducers',
        'helmet',
        'gloves',
        'goggles',
        'ear protection',
        'safety',
        'safety gear'
      ]
    },
    {
      page: 'epica-star.html',
      keywords: [
        'heavy duty bolt cutter s',
        'heavy duty bolt cutter m',
        'heavy duty bolt cutter l',
        'heavy duty bolt cutter xl',
        'heavy duty bolt cutter 2xl',
        'heavy duty bolt cutter 3xl',
        'heavy duty bolt cutter',
        'bolt cutter',
        'bolt',
        'epica',
        'epica star'
      ]
    }
  ];

  const redirectToRelevantPage = (searchValue, selectedCategory) => {
    if (!searchValue) {
      return;
    }

    const normalizedSearch = normalizeForSearch(searchValue);
    const route = productRoutes.find(({ keywords }) =>
      keywords.some((keyword) => normalizedSearch.includes(normalizeForSearch(keyword)))
    );

    if (!route) {
      return;
    }

    const currentPage = window.location.pathname.split('/').pop() || 'index.html';
    if (currentPage === route.page) {
      return;
    }

    const targetUrl = new URL(route.page, window.location.href);
    targetUrl.searchParams.set('q', searchValue);
    if (selectedCategory && selectedCategory !== 'all' && selectedCategory !== 'all departments') {
      targetUrl.searchParams.set('category', selectedCategory);
    }

    window.location.href = targetUrl.toString();
  };

  const filterProducts = () => {
    const searchValue = (searchInput?.value || '').trim();
    const normalizedSearchValue = normalizeForSearch(searchValue);
    const selectedCategory = (searchCategory?.value || 'All').toLowerCase();
    const cards = document.querySelectorAll('.product-card');
    let matchedCards = 0;

    cards.forEach((card) => {
      const title = normalizeForSearch(card.querySelector('.product-title')?.textContent || '');
      const brand = normalizeForSearch(card.querySelector('.product-brand')?.textContent || '');
      const productText = `${title} ${brand}`;

      let shouldShow = true;

      if (normalizedSearchValue) {
        shouldShow = productText.includes(normalizedSearchValue);
      }

      if (selectedCategory !== 'all' && selectedCategory !== 'all departments') {
        const categoryTerms = {
          'power tools': ['drill', 'saw', 'driver', 'grinder', 'impact', 'tool'],
          'hand tools': ['wrench', 'pliers', 'spanner', 'screwdriver', 'tool set'],
          'safety gear': ['helmet', 'gloves', 'goggles', 'safety', 'ear', 'protection'],
          'epica star': ['epica star', 'epica', 'bolt cutter', 'heavy duty']
        };

        const validTerms = categoryTerms[selectedCategory] || [];
        const matchesCategory = validTerms.length ? validTerms.some((term) => normalizeForSearch(productText).includes(normalizeForSearch(term))) : true;
        shouldShow = shouldShow && matchesCategory;
      }

      const isVisible = shouldShow ? '' : 'none';
      card.style.display = isVisible;
      if (shouldShow) {
        matchedCards += 1;
      }
    });

    if (searchValue && matchedCards === 0) {
      redirectToRelevantPage(searchValue, selectedCategory);
    }
  };

  searchButton?.addEventListener('click', filterProducts);
  searchInput?.addEventListener('input', filterProducts);
  searchInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      filterProducts();
    }
  });

  searchCategory?.addEventListener('change', filterProducts);

  const initialQuery = new URLSearchParams(window.location.search).get('q');
  if (initialQuery && searchInput) {
    searchInput.value = initialQuery;
    filterProducts();
  }

  const contactForm = document.querySelector('.contact-form');

  contactForm?.addEventListener('submit', (event) => {
    event.preventDefault();

    const fields = contactForm.querySelectorAll('input, textarea');
    const emptyField = Array.from(fields).some((field) => !field.value.trim());

    if (emptyField) {
      window.alert('Please fill in all the fields before sending your message.');
      return;
    }

    const emailField = contactForm.querySelector('input[type="email"]');
    const emailValue = emailField?.value || '';

    if (!emailValue.includes('@')) {
      window.alert('Please enter a valid email address.');
      return;
    }

    window.alert('Thank you! Your message has been sent successfully.');
    contactForm.reset();
  });

  const whatsappLink = document.querySelector('.whatsapp-float');

  if (whatsappLink) {
    whatsappLink.href = 'https://wa.me/38349123456?text=' + encodeURIComponent('Hello STAR TRADE, I need help with a product.');
  }

  if (document.body.dataset.page === 'cart') {
    renderCartPage();
  }

  if (document.body.dataset.page === 'orders') {
    renderOrdersPage();
  }
});
