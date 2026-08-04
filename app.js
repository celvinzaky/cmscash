/* ==========================================================================
   CMScash — app.js
   Logika UI: Auth, Tab switching, CRUD (Produk/Karyawan/Absensi), Kasir/Cart,
   Chart.js Analytics, Export PDF, Cetak Struk.
   ========================================================================== */

const state = {
  user: null,          // { email, brand }
  products: [],
  sales: [],
  promos: [],
  employees: [],
  attendance: [],
  cart: [],            // [{ productId, name, price, qty, photo }]
  appliedPromo: null,  // { code, type, value }
  lastSale: null,
  chart: null,
  productPhotoData: null,
};

const fmtIDR = (n) => 'Rp ' + Math.round(n || 0).toLocaleString('id-ID');
const uid = () => 'id_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

function toast(msg, type = '') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast' + (type ? ' ' + type : '');
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, 2600);
}

function icons() { if (window.lucide) lucide.createIcons(); }

/* ============================== AUTH ============================== */

async function initAuth() {
  const savedSession = JSON.parse(localStorage.getItem('cmscash_session') || 'null');
  if (savedSession) {
    const account = await CMSDB.get('auth', savedSession.email);
    if (account) {
      state.user = { email: account.email, brand: account.brand };
      return startApp();
    }
  }
  showAuthScreen();
}

function showAuthScreen() {
  document.getElementById('screen-auth').hidden = false;
  document.getElementById('app').hidden = true;
}

document.getElementById('link-to-login').addEventListener('click', (e) => {
  e.preventDefault();
  document.getElementById('form-register').hidden = true;
  document.getElementById('form-login').hidden = false;
});
document.getElementById('link-to-register').addEventListener('click', (e) => {
  e.preventDefault();
  document.getElementById('form-login').hidden = true;
  document.getElementById('form-register').hidden = false;
});

document.getElementById('form-register').addEventListener('submit', async (e) => {
  e.preventDefault();
  const brand = document.getElementById('reg-brand').value.trim();
  const email = document.getElementById('reg-email').value.trim().toLowerCase();
  const password = document.getElementById('reg-password').value;
  const errEl = document.getElementById('reg-error');
  errEl.hidden = true;

  const existing = await CMSDB.get('auth', email);
  if (existing) {
    errEl.textContent = 'Email sudah terdaftar. Silakan masuk.';
    errEl.hidden = false;
    return;
  }
  const account = { id: email, email, brand, password: await hashPassword(password), createdAt: Date.now() };
  await CMSDB.put('auth', account);
  await CMSSync.queue('create', 'auth', account);

  localStorage.setItem('cmscash_session', JSON.stringify({ email }));
  state.user = { email, brand };
  toast('Akun berhasil dibuat. Selamat datang!', 'success');
  startApp();
});

document.getElementById('form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('login-email').value.trim().toLowerCase();
  const password = document.getElementById('login-password').value;
  const errEl = document.getElementById('login-error');
  errEl.hidden = true;

  const account = await CMSDB.get('auth', email);
  const hashed = await hashPassword(password);
  if (!account || account.password !== hashed) {
    errEl.textContent = 'Email atau password salah.';
    errEl.hidden = false;
    return;
  }
  localStorage.setItem('cmscash_session', JSON.stringify({ email }));
  state.user = { email: account.email, brand: account.brand };
  toast('Berhasil masuk. Halo, ' + account.brand + '!', 'success');
  startApp();
});

async function hashPassword(pw) {
  const enc = new TextEncoder().encode(pw);
  const buf = await crypto.subtle.digest('SHA-256', enc);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

document.getElementById('btn-logout').addEventListener('click', () => {
  localStorage.removeItem('cmscash_session');
  location.reload();
});

/* ============================== APP BOOTSTRAP ============================== */

async function startApp() {
  document.getElementById('screen-auth').hidden = true;
  document.getElementById('app').hidden = false;

  document.getElementById('header-brand-name').textContent = state.user.brand;
  document.getElementById('brand-badge').textContent = (state.user.brand || 'C').charAt(0).toUpperCase();

  await loadAllData();
  renderProducts();
  renderProductTable();
  renderEmployees();
  renderAttendance();
  refreshAnalytics();
  icons();
}

async function loadAllData() {
  const brand = state.user.brand;
  state.products = await CMSDB.getAllByBrand('products', brand);
  state.sales = await CMSDB.getAllByBrand('sales', brand);
  state.promos = await CMSDB.getAllByBrand('promos', brand);
  state.employees = await CMSDB.getAllByBrand('employees', brand);
  state.attendance = await CMSDB.getAllByBrand('attendance', brand);

  // Seed contoh data jika brand baru (agar UI tidak kosong total saat demo)
  if (state.products.length === 0) {
    const seed = [
      { name: 'Es Teh Manis', price: 5000, stock: 40, category: 'Minuman' },
      { name: 'Kopi Hitam', price: 8000, stock: 30, category: 'Minuman' },
      { name: 'Nasi Goreng', price: 18000, stock: 20, category: 'Makanan' },
      { name: 'Ayam Geprek', price: 20000, stock: 15, category: 'Makanan' },
    ];
    for (const p of seed) await createProduct(p, { silent: true });
    state.products = await CMSDB.getAllByBrand('products', brand);
  }
}

/* ============================== SYNC STATUS UI ============================== */

window.addEventListener('cmscash:syncstatus', (e) => {
  const ind = document.getElementById('sync-indicator');
  const txt = document.getElementById('sync-text');
  ind.className = 'sync-indicator';
  if (e.detail.status === 'syncing') { ind.classList.add('syncing'); txt.textContent = 'Menyinkron...'; }
  else if (e.detail.status === 'offline') { ind.classList.add('offline'); txt.textContent = 'Offline'; }
  else if (e.detail.status === 'error') { ind.classList.add('offline'); txt.textContent = 'Sync tertunda'; }
  else { txt.textContent = 'Tersinkron'; }
  icons();
});

/* ============================== BOTTOM NAV / TABS ============================== */

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

function switchTab(tab) {
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.getElementById('tab-kasir').hidden = tab !== 'kasir';
  document.getElementById('tab-inventory').hidden = tab !== 'inventory';
  document.getElementById('tab-hr').hidden = tab !== 'hr';
  if (tab === 'inventory') refreshAnalytics();
}

document.querySelectorAll('.section-tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const parent = btn.closest('.tab-view');
    parent.querySelectorAll('.section-tab-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    parent.querySelectorAll('.subtab-view').forEach((v) => { v.hidden = true; });
    document.getElementById('subtab-' + btn.dataset.subtab).hidden = false;
    if (btn.dataset.subtab === 'analitik') refreshAnalytics();
  });
});

/* ============================== KASIR / POS ============================== */

let currentCategory = 'Semua';

function renderCategoryChips() {
  const cats = ['Semua', ...new Set(state.products.map((p) => p.category).filter(Boolean))];
  const wrap = document.getElementById('pos-category-chips');
  wrap.innerHTML = cats.map((c) =>
    `<button class="chip ${c === currentCategory ? 'active' : ''}" data-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`
  ).join('');
  wrap.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      currentCategory = chip.dataset.cat;
      renderProducts();
    });
  });
}

function renderProducts() {
  renderCategoryChips();
  const search = (document.getElementById('pos-search').value || '').toLowerCase();
  const grid = document.getElementById('pos-product-grid');

  let list = state.products;
  if (currentCategory !== 'Semua') list = list.filter((p) => p.category === currentCategory);
  if (search) list = list.filter((p) => p.name.toLowerCase().includes(search));

  if (!list.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><i data-lucide="search-x"></i><p>Produk tidak ditemukan.</p></div>`;
    icons();
    return;
  }

  grid.innerHTML = list.map((p) => `
    <div class="product-card">
      <div class="product-card-img">
        ${p.photo ? `<img src="${p.photo}" alt="${escapeHtml(p.name)}">` : `<i data-lucide="image"></i>`}
      </div>
      <div class="product-card-body">
        <p class="product-card-name">${escapeHtml(p.name)}</p>
        <span class="product-card-cat">${escapeHtml(p.category || '-')}</span>
        <div class="product-card-footer">
          <div>
            <div class="product-card-price">${fmtIDR(p.price)}</div>
            <div class="product-card-stock ${p.stock <= 3 ? 'low' : ''}">Stok: ${p.stock}</div>
          </div>
          <button class="btn-add-to-cart" data-id="${p.id}" ${p.stock <= 0 ? 'disabled' : ''}>
            <i data-lucide="plus"></i>
          </button>
        </div>
      </div>
    </div>
  `).join('');

  grid.querySelectorAll('.btn-add-to-cart').forEach((btn) => {
    btn.addEventListener('click', () => addToCart(btn.dataset.id));
  });
  icons();
}

document.getElementById('pos-search').addEventListener('input', renderProducts);

function addToCart(productId) {
  const product = state.products.find((p) => p.id === productId);
  if (!product || product.stock <= 0) return;
  const inCart = state.cart.find((c) => c.productId === productId);
  const currentQty = inCart ? inCart.qty : 0;
  if (currentQty >= product.stock) { toast('Stok tidak mencukupi', 'error'); return; }

  if (inCart) inCart.qty++;
  else state.cart.push({ productId, name: product.name, price: product.price, qty: 1, photo: product.photo });

  renderCart();
  toast(product.name + ' ditambahkan');
}

function changeQty(productId, delta) {
  const item = state.cart.find((c) => c.productId === productId);
  if (!item) return;
  const product = state.products.find((p) => p.id === productId);
  const newQty = item.qty + delta;
  if (newQty <= 0) {
    state.cart = state.cart.filter((c) => c.productId !== productId);
  } else if (product && newQty > product.stock) {
    toast('Stok tidak mencukupi', 'error');
    return;
  } else {
    item.qty = newQty;
  }
  renderCart();
}

function cartSubtotal() {
  return state.cart.reduce((sum, i) => sum + i.price * i.qty, 0);
}
function cartDiscount() {
  if (!state.appliedPromo) return 0;
  const sub = cartSubtotal();
  if (state.appliedPromo.type === 'percent') return Math.min(sub, sub * (state.appliedPromo.value / 100));
  return Math.min(sub, state.appliedPromo.value);
}
function cartTotal() {
  return Math.max(0, cartSubtotal() - cartDiscount());
}

function renderCart() {
  const wrap = document.getElementById('cart-items');
  const empty = document.getElementById('cart-empty');
  const fabCount = document.getElementById('cart-fab-count');
  const totalQty = state.cart.reduce((s, i) => s + i.qty, 0);
  fabCount.textContent = totalQty;

  if (!state.cart.length) {
    wrap.innerHTML = '';
    empty.hidden = false;
  } else {
    empty.hidden = true;
    wrap.innerHTML = state.cart.map((i) => `
      <div class="cart-item">
        ${i.photo ? `<img class="cart-item-thumb" src="${i.photo}">` : `<div class="cart-item-thumb"></div>`}
        <div class="cart-item-info">
          <strong>${escapeHtml(i.name)}</strong>
          <span>${fmtIDR(i.price)}</span>
        </div>
        <div class="qty-control">
          <button data-id="${i.productId}" data-delta="-1"><i data-lucide="minus" class="icon-sm"></i></button>
          <span>${i.qty}</span>
          <button data-id="${i.productId}" data-delta="1"><i data-lucide="plus" class="icon-sm"></i></button>
        </div>
      </div>
    `).join('');
    wrap.querySelectorAll('.qty-control button').forEach((btn) => {
      btn.addEventListener('click', () => changeQty(btn.dataset.id, Number(btn.dataset.delta)));
    });
  }

  document.getElementById('cart-subtotal').textContent = fmtIDR(cartSubtotal());
  const discRow = document.getElementById('cart-discount-row');
  if (state.appliedPromo) {
    discRow.hidden = false;
    document.getElementById('cart-discount').textContent = '- ' + fmtIDR(cartDiscount());
  } else {
    discRow.hidden = true;
  }
  document.getElementById('cart-total').textContent = fmtIDR(cartTotal());
  document.getElementById('btn-checkout').disabled = state.cart.length === 0;
  icons();
}

/* Cart drawer open/close */
const cartDrawer = document.getElementById('cart-drawer');
const cartOverlay = document.getElementById('cart-overlay');
function openCart() { cartOverlay.hidden = false; requestAnimationFrame(() => { cartOverlay.classList.add('show'); cartDrawer.classList.add('show'); }); }
function closeCart() { cartOverlay.classList.remove('show'); cartDrawer.classList.remove('show'); setTimeout(() => { cartOverlay.hidden = true; }, 250); }
document.getElementById('btn-open-cart').addEventListener('click', openCart);
document.getElementById('btn-close-cart').addEventListener('click', closeCart);
cartOverlay.addEventListener('click', closeCart);

/* Promo */
document.getElementById('btn-apply-promo').addEventListener('click', () => {
  const codeInput = document.getElementById('promo-input');
  const code = codeInput.value.trim().toUpperCase();
  if (!code) return;
  const promo = state.promos.find((p) => p.code.toUpperCase() === code);
  if (!promo) { toast('Kode promo tidak ditemukan', 'error'); return; }
  state.appliedPromo = promo;
  document.getElementById('promo-applied').hidden = false;
  document.getElementById('promo-applied-text').textContent =
    `${promo.code} — ${promo.type === 'percent' ? promo.value + '%' : fmtIDR(promo.value)} diterapkan`;
  codeInput.value = '';
  renderCart();
});
document.getElementById('btn-remove-promo').addEventListener('click', () => {
  state.appliedPromo = null;
  document.getElementById('promo-applied').hidden = true;
  renderCart();
});

/* Checkout -> Payment modal */
document.getElementById('btn-checkout').addEventListener('click', () => {
  document.getElementById('payment-total-value').textContent = fmtIDR(cartTotal());
  openModal('modal-payment');
});

document.getElementById('btn-confirm-payment').addEventListener('click', async () => {
  const method = document.querySelector('input[name="payment-method"]:checked').value;
  await finalizeSale(method);
  closeModal('modal-payment');
  closeCart();
  openReceiptModal();
});

async function finalizeSale(method) {
  const sale = {
    id: uid(),
    brand: state.user.brand,
    date: new Date().toISOString(),
    items: state.cart.map((i) => ({ name: i.name, price: i.price, qty: i.qty })),
    subtotal: cartSubtotal(),
    discount: cartDiscount(),
    total: cartTotal(),
    promoCode: state.appliedPromo ? state.appliedPromo.code : null,
    method,
  };

  // Kurangi stok
  for (const item of state.cart) {
    const product = state.products.find((p) => p.id === item.productId);
    if (product) {
      product.stock = Math.max(0, product.stock - item.qty);
      await CMSDB.put('products', product);
      await CMSSync.queue('update', 'products', product);
    }
  }

  await CMSDB.put('sales', sale);
  await CMSSync.queue('create', 'sales', sale);

  state.sales.push(sale);
  state.lastSale = sale;
  state.cart = [];
  state.appliedPromo = null;
  document.getElementById('promo-applied').hidden = true;

  renderCart();
  renderProducts();
  renderProductTable();
  refreshAnalytics();
}

/* ============================== RECEIPT ============================== */

function openReceiptModal() {
  const sale = state.lastSale;
  if (!sale) return;
  const dt = new Date(sale.date);
  const html = `
    <div class="receipt-header">
      <strong>${escapeHtml(state.user.brand)}</strong>
      <span>${dt.toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' })} · ${dt.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
    </div>
    <hr>
    ${sale.items.map((i) => `
      <div class="receipt-line">
        <span class="receipt-item-name">${escapeHtml(i.name)} x${i.qty}</span>
        <span>${fmtIDR(i.price * i.qty)}</span>
      </div>
    `).join('')}
    <hr>
    <div class="receipt-line"><span>Subtotal</span><span>${fmtIDR(sale.subtotal)}</span></div>
    ${sale.discount ? `<div class="receipt-line"><span>Diskon ${sale.promoCode ? '(' + sale.promoCode + ')' : ''}</span><span>- ${fmtIDR(sale.discount)}</span></div>` : ''}
    <div class="receipt-line receipt-total"><span>TOTAL</span><span>${fmtIDR(sale.total)}</span></div>
    <div class="receipt-line"><span>Metode Bayar</span><span>${sale.method}</span></div>
    <hr>
    <div class="receipt-footer">Terima kasih atas kunjungan Anda 🙏</div>
  `;
  document.getElementById('receipt-content').innerHTML = html;
  openModal('modal-receipt');
}

document.getElementById('btn-new-transaction').addEventListener('click', () => closeModal('modal-receipt'));

document.getElementById('btn-print-receipt').addEventListener('click', () => {
  const content = document.getElementById('receipt-content').innerHTML;
  const win = window.open('', '_blank', 'width=380,height=600');
  win.document.write(`
    <html><head><title>Struk - ${escapeHtml(state.user.brand)}</title>
    <style>
      body{font-family:'Courier New',monospace;font-size:12.5px;padding:16px;color:#1F2937;}
      hr{border:none;border-top:1px dashed #ccc;margin:10px 0;}
      .receipt-header{text-align:center;margin-bottom:12px;}
      .receipt-header strong{font-size:15px;display:block;}
      .receipt-header span{font-size:11px;color:#666;}
      .receipt-line{display:flex;justify-content:space-between;margin-bottom:4px;}
      .receipt-total{font-weight:800;font-size:14px;}
      .receipt-footer{text-align:center;margin-top:14px;color:#666;font-size:11px;}
    </style></head><body>${content}</body></html>
  `);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 300);
});

document.getElementById('btn-download-receipt').addEventListener('click', async () => {
  const receiptEl = document.getElementById('receipt-content');
  const { jsPDF } = window.jspdf;
  const canvas = await html2canvas(receiptEl, { scale: 2, backgroundColor: '#ffffff' });
  const imgData = canvas.toDataURL('image/png');
  const pdfWidth = 80; // mm, ukuran struk thermal
  const pdfHeight = (canvas.height * pdfWidth) / canvas.width;
  const pdf = new jsPDF({ unit: 'mm', format: [pdfWidth, pdfHeight] });
  pdf.addImage(imgData, 'PNG', 0, 0, pdfWidth, pdfHeight);
  pdf.save(`Struk-${state.user.brand}-${Date.now()}.pdf`);
});

/* ============================== PRODUK CRUD ============================== */

document.getElementById('btn-add-product').addEventListener('click', () => openProductModal());

function openProductModal(product = null) {
  document.getElementById('product-modal-title').textContent = product ? 'Edit Produk' : 'Produk Baru';
  document.getElementById('product-id').value = product ? product.id : '';
  document.getElementById('product-name').value = product ? product.name : '';
  document.getElementById('product-price').value = product ? product.price : '';
  document.getElementById('product-stock').value = product ? product.stock : '';
  document.getElementById('product-category').value = product ? product.category : '';
  state.productPhotoData = product ? (product.photo || null) : null;
  const preview = document.getElementById('product-photo-preview');
  preview.innerHTML = state.productPhotoData
    ? `<img src="${state.productPhotoData}">`
    : `<i data-lucide="image-plus"></i>`;
  icons();
  openModal('modal-product');
}

document.getElementById('product-photo-input').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    state.productPhotoData = reader.result;
    document.getElementById('product-photo-preview').innerHTML = `<img src="${reader.result}">`;
  };
  reader.readAsDataURL(file);
});

document.getElementById('form-product').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('product-id').value;
  const data = {
    name: document.getElementById('product-name').value.trim(),
    price: Number(document.getElementById('product-price').value),
    stock: Number(document.getElementById('product-stock').value),
    category: document.getElementById('product-category').value.trim(),
    photo: state.productPhotoData || null,
  };
  if (id) {
    const existing = state.products.find((p) => p.id === id);
    Object.assign(existing, data);
    await CMSDB.put('products', existing);
    await CMSSync.queue('update', 'products', existing);
    toast('Produk diperbarui', 'success');
  } else {
    await createProduct(data);
    toast('Produk ditambahkan', 'success');
  }
  closeModal('modal-product');
  renderProducts();
  renderProductTable();
});

async function createProduct(data, opts = {}) {
  const product = { id: uid(), brand: state.user.brand, ...data };
  await CMSDB.put('products', product);
  await CMSSync.queue('create', 'products', product);
  if (!opts.silent) state.products.push(product);
  return product;
}

function renderProductTable() {
  const body = document.getElementById('product-table-body');
  const empty = document.getElementById('product-empty');
  if (!state.products.length) {
    body.innerHTML = '';
    empty.hidden = false;
    return;
  }
  empty.hidden = true;
  body.innerHTML = state.products.map((p) => `
    <tr>
      <td>${p.photo ? `<img class="table-thumb" src="${p.photo}">` : `<div class="table-thumb"></div>`}</td>
      <td>${escapeHtml(p.name)}</td>
      <td>${escapeHtml(p.category || '-')}</td>
      <td>${fmtIDR(p.price)}</td>
      <td><span class="stock-badge ${p.stock <= 3 ? 'low' : ''}">${p.stock}</span></td>
      <td>
        <div class="table-actions">
          <button data-edit="${p.id}"><i data-lucide="pencil" class="icon-sm"></i></button>
          <button data-delete="${p.id}" class="danger"><i data-lucide="trash-2" class="icon-sm"></i></button>
        </div>
      </td>
    </tr>
  `).join('');

  body.querySelectorAll('[data-edit]').forEach((btn) => {
    btn.addEventListener('click', () => openProductModal(state.products.find((p) => p.id === btn.dataset.edit)));
  });
  body.querySelectorAll('[data-delete]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Hapus produk ini?')) return;
      await CMSDB.delete('products', btn.dataset.delete);
      await CMSSync.queue('delete', 'products', { id: btn.dataset.delete });
      state.products = state.products.filter((p) => p.id !== btn.dataset.delete);
      renderProductTable();
      renderProducts();
      toast('Produk dihapus');
    });
  });
  icons();
}

/* ============================== ANALYTICS ============================== */

let currentRange = 'day';
document.querySelectorAll('.filter-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('.filter-chip').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    currentRange = chip.dataset.range;
    refreshAnalytics();
  });
});

function groupSales(range) {
  const buckets = {};
  const now = new Date();
  state.sales.forEach((s) => {
    const d = new Date(s.date);
    let key;
    if (range === 'day') {
      // 7 hari terakhir
      key = d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
    } else if (range === 'month') {
      key = d.toLocaleDateString('id-ID', { month: 'short', year: 'numeric' });
    } else {
      key = String(d.getFullYear());
    }
    buckets[key] = (buckets[key] || 0) + s.total;
  });
  return buckets;
}

function refreshAnalytics() {
  const buckets = groupSales(currentRange);
  const labels = Object.keys(buckets);
  const values = Object.values(buckets);

  const totalSales = state.sales.reduce((s, x) => s + x.total, 0);
  const totalTrx = state.sales.length;
  const avg = totalTrx ? totalSales / totalTrx : 0;

  document.getElementById('stat-total-sales').textContent = fmtIDR(totalSales);
  document.getElementById('stat-total-trx').textContent = totalTrx;
  document.getElementById('stat-avg-trx').textContent = fmtIDR(avg);

  const ctx = document.getElementById('sales-chart').getContext('2d');
  if (state.chart) state.chart.destroy();
  state.chart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: labels.length ? labels : ['Belum ada data'],
      datasets: [{
        label: 'Penjualan',
        data: values.length ? values : [0],
        backgroundColor: '#EAB308',
        borderRadius: 6,
        maxBarThickness: 36,
      }],
    },
    options: {
      responsive: true,
      plugins: { legend: { display: false } },
      scales: {
        y: { ticks: { callback: (v) => 'Rp ' + (v / 1000) + 'k' }, grid: { color: '#F0F0F0' } },
        x: { grid: { display: false } },
      },
    },
  });
}

document.getElementById('btn-export-report').addEventListener('click', async () => {
  const area = document.getElementById('report-chart-area');
  const { jsPDF } = window.jspdf;
  const canvas = await html2canvas(area, { scale: 2, backgroundColor: '#ffffff' });
  const imgData = canvas.toDataURL('image/png');
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();

  pdf.setFontSize(16);
  pdf.setTextColor(10, 25, 47);
  pdf.text(state.user.brand, 14, 18);
  pdf.setFontSize(10);
  pdf.setTextColor(100);
  pdf.text('Laporan Penjualan — ' + new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' }), 14, 25);

  const totalSales = state.sales.reduce((s, x) => s + x.total, 0);
  pdf.setTextColor(31, 41, 55);
  pdf.setFontSize(11);
  pdf.text(`Total Penjualan: ${fmtIDR(totalSales)}`, 14, 35);
  pdf.text(`Jumlah Transaksi: ${state.sales.length}`, 14, 41);

  const imgWidth = pageWidth - 28;
  const imgHeight = (canvas.height * imgWidth) / canvas.width;
  pdf.addImage(imgData, 'PNG', 14, 48, imgWidth, imgHeight);

  pdf.save(`Laporan-Penjualan-${state.user.brand}-${Date.now()}.pdf`);
  toast('Laporan berhasil diunduh', 'success');
});

/* ============================== HR: KARYAWAN ============================== */

document.getElementById('btn-add-employee').addEventListener('click', () => openEmployeeModal());

function openEmployeeModal(emp = null) {
  document.getElementById('employee-modal-title').textContent = emp ? 'Edit Karyawan' : 'Karyawan Baru';
  document.getElementById('employee-id').value = emp ? emp.id : '';
  document.getElementById('employee-name').value = emp ? emp.name : '';
  document.getElementById('employee-age').value = emp ? emp.age : '';
  document.getElementById('employee-dob').value = emp ? emp.dob : '';
  document.getElementById('employee-education').value = emp ? emp.education : '';
  document.getElementById('employee-address').value = emp ? emp.address : '';
  document.getElementById('employee-role').value = emp ? emp.role : '';
  openModal('modal-employee');
}

document.getElementById('form-employee').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('employee-id').value;
  const data = {
    name: document.getElementById('employee-name').value.trim(),
    age: Number(document.getElementById('employee-age').value),
    dob: document.getElementById('employee-dob').value,
    education: document.getElementById('employee-education').value,
    address: document.getElementById('employee-address').value.trim(),
    role: document.getElementById('employee-role').value,
  };
  if (id) {
    const existing = state.employees.find((emp) => emp.id === id);
    Object.assign(existing, data);
    await CMSDB.put('employees', existing);
    await CMSSync.queue('update', 'employees', existing);
    toast('Data karyawan diperbarui', 'success');
  } else {
    const emp = { id: uid(), brand: state.user.brand, ...data };
    await CMSDB.put('employees', emp);
    await CMSSync.queue('create', 'employees', emp);
    state.employees.push(emp);
    toast('Karyawan ditambahkan', 'success');
  }
  closeModal('modal-employee');
  renderEmployees();
  renderAttendance();
});

function renderEmployees() {
  const list = document.getElementById('employee-list');
  const empty = document.getElementById('employee-empty');
  if (!state.employees.length) {
    list.innerHTML = '';
    empty.hidden = false;
    return;
  }
  empty.hidden = true;
  list.innerHTML = state.employees.map((emp) => `
    <div class="employee-card">
      <div class="employee-avatar">${escapeHtml(emp.name.charAt(0).toUpperCase())}</div>
      <div class="employee-details">
        <strong>${escapeHtml(emp.name)}</strong>
        <div class="employee-meta">${emp.age} th · ${escapeHtml(emp.education)}</div>
        <span class="role-tag">${escapeHtml(emp.role)}</span>
      </div>
      <div class="table-actions">
        <button data-edit="${emp.id}"><i data-lucide="pencil" class="icon-sm"></i></button>
        <button data-delete="${emp.id}" class="danger"><i data-lucide="trash-2" class="icon-sm"></i></button>
      </div>
    </div>
  `).join('');

  list.querySelectorAll('[data-edit]').forEach((btn) => {
    btn.addEventListener('click', () => openEmployeeModal(state.employees.find((emp) => emp.id === btn.dataset.edit)));
  });
  list.querySelectorAll('[data-delete]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Hapus data karyawan ini?')) return;
      await CMSDB.delete('employees', btn.dataset.delete);
      await CMSSync.queue('delete', 'employees', { id: btn.dataset.delete });
      state.employees = state.employees.filter((emp) => emp.id !== btn.dataset.delete);
      renderEmployees();
      renderAttendance();
      toast('Karyawan dihapus');
    });
  });
  icons();
}

/* ============================== HR: ABSENSI ============================== */

const monthInput = document.getElementById('attendance-month');
monthInput.value = new Date().toISOString().slice(0, 7);
monthInput.addEventListener('change', renderAttendance);

function getAttendanceRecord(employeeId, monthKey) {
  return state.attendance.find((a) => a.employeeId === employeeId && a.month === monthKey);
}

async function ensureAttendanceRecord(employeeId, monthKey) {
  let rec = getAttendanceRecord(employeeId, monthKey);
  if (!rec) {
    rec = { id: uid(), brand: state.user.brand, employeeId, month: monthKey, days: [] };
    // days: [{ date: 'YYYY-MM-DD', in: 'HH:MM', out: 'HH:MM' }]
    await CMSDB.put('attendance', rec);
    state.attendance.push(rec);
  }
  return rec;
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function renderAttendance() {
  const monthKey = monthInput.value || new Date().toISOString().slice(0, 7);
  const list = document.getElementById('attendance-list');
  const empty = document.getElementById('attendance-empty');

  if (!state.employees.length) {
    list.innerHTML = '';
    empty.hidden = false;
    return;
  }
  empty.hidden = true;

  list.innerHTML = state.employees.map((emp) => {
    const rec = getAttendanceRecord(emp.id, monthKey);
    const days = rec ? rec.days : [];
    const totalHariKerja = days.filter((d) => d.in).length;
    const today = todayKey();
    const todayEntry = days.find((d) => d.date === today);
    const canCheckIn = !todayEntry || !todayEntry.in;
    const canCheckOut = todayEntry && todayEntry.in && !todayEntry.out;

    return `
      <div class="attendance-card">
        <div class="attendance-card-head">
          <strong>${escapeHtml(emp.name)}</strong>
          <span class="attendance-days">${totalHariKerja} hari kerja</span>
        </div>
        <div class="attendance-buttons">
          <button class="btn btn-outline btn-sm" data-checkin="${emp.id}" ${canCheckIn ? '' : 'disabled'}>
            <i data-lucide="log-in" class="icon-sm"></i> Absen Masuk
          </button>
          <button class="btn btn-outline btn-sm" data-checkout="${emp.id}" ${canCheckOut ? '' : 'disabled'}>
            <i data-lucide="log-out" class="icon-sm"></i> Absen Keluar
          </button>
        </div>
        ${todayEntry ? `<div class="attendance-status">Hari ini: Masuk ${todayEntry.in || '-'} · Keluar ${todayEntry.out || '-'}</div>` : ''}
      </div>
    `;
  }).join('');

  list.querySelectorAll('[data-checkin]').forEach((btn) => {
    btn.addEventListener('click', () => recordAttendance(btn.dataset.checkin, 'in'));
  });
  list.querySelectorAll('[data-checkout]').forEach((btn) => {
    btn.addEventListener('click', () => recordAttendance(btn.dataset.checkout, 'out'));
  });
  icons();
}

async function recordAttendance(employeeId, type) {
  const monthKey = monthInput.value || new Date().toISOString().slice(0, 7);
  const rec = await ensureAttendanceRecord(employeeId, monthKey);
  const today = todayKey();
  const time = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  let entry = rec.days.find((d) => d.date === today);
  if (!entry) { entry = { date: today }; rec.days.push(entry); }
  entry[type] = time;

  await CMSDB.put('attendance', rec);
  await CMSSync.queue('update', 'attendance', rec);
  renderAttendance();
  toast(type === 'in' ? 'Absen masuk tercatat' : 'Absen keluar tercatat', 'success');
}

/* ============================== MODAL HELPERS ============================== */

function openModal(id) { document.getElementById(id).hidden = false; icons(); }
function closeModal(id) { document.getElementById(id).hidden = true; }
document.querySelectorAll('[data-close-modal]').forEach((btn) => {
  btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
});
document.querySelectorAll('.modal-overlay').forEach((overlay) => {
  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(overlay.id); });
});

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (m) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[m]));
}

/* ============================== PWA: Service Worker ============================== */

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((err) => console.warn('SW registration failed', err));
  });
}

/* ============================== INIT ============================== */

initAuth();
