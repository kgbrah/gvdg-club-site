import { publishAdminOrdersBadgeCount } from "./admin-shell-state.js";

// ---- Pro shop inventory, orders, and wallet adjustments ----
export function installShopController({ adminApi, adminMsg, dollarsFromCents, dollarsToCents }) {
  let adminProductInventoryControlsSnapshot = {};
  let adminOrderControlsSnapshot = {};

  function adminProductInventoryControlsState(detail) {
    const source = detail && typeof detail === 'object' ? detail : adminProductInventoryControlsSnapshot;
    const sort = typeof source.sort === 'string' && source.sort ? source.sort : 'newest';
    const status = typeof source.status === 'string' && source.status ? source.status : 'active';
    adminProductInventoryControlsSnapshot = { sort, status, lowStock: source.lowStock === true };
    return adminProductInventoryControlsSnapshot;
  }

  async function adminLoadProducts(detail) {
    const { sort, status, lowStock } = adminProductInventoryControlsState(detail);
    setAdminProductsListState({ status: 'loading', products: [], inventoryStatus: status });
    let products = [];
    const params = new URLSearchParams();
    if (sort) params.set('sort', sort);
    if (status) params.set('status', status);
    try { const r = await adminApi('/admin/shop/products?' + params.toString()); if (r.ok) products = (await r.json()).products || []; } catch (e) {}
    if (lowStock) products = products.filter((product) => Number(product.stock_qty) <= 2);
    setAdminProductsListState({ status: 'ready', products, inventoryStatus: status, lowStock, sort });
  }

  function setAdminProductsListState(state) {
    window.dispatchEvent(new CustomEvent('gvdg:admin-products-list', { detail: state }));
  }

  // Today's "Low on the shelf": a count, not the whole product list with its photos.
  async function adminLoadShelf() {
    let shelf = { count: 0, name: '' };
    try {
      const r = await adminApi('/admin/shop/low-stock');
      if (r.ok) shelf = await r.json();
    } catch (e) {}
    window.dispatchEvent(new CustomEvent('gvdg:admin-shelf', { detail: { count: Number(shelf.count) || 0, name: shelf.name || '' } }));
  }

  async function adminCreateProductFromReact(detail) {
    const body = detail.body || {};
    const requestId = detail.requestId;
    if (!requestId) return;
    if (detail.valid !== true || !body.name || body.price_cents == null) {
      adminMsg('Product name and price are required', false);
      window.dispatchEvent(new CustomEvent('gvdg:admin-product-create-result', { detail: { ok: false, requestId } }));
      return;
    }
    let r;
    try {
      r = await adminApi('/admin/shop/products', { method: 'POST', body });
    } catch (e) {
      adminMsg('Add product failed', false);
      window.dispatchEvent(new CustomEvent('gvdg:admin-product-create-result', { detail: { ok: false, requestId } }));
      return;
    }
    adminMsg(r.ok ? 'Product added' : 'Add product failed (' + r.status + ')', r.ok);
    window.dispatchEvent(new CustomEvent('gvdg:admin-product-create-result', { detail: { ok: r.ok, requestId } }));
    if (r.ok) { adminLoadProducts(); adminLoadShelf(); }
  }

  // ---- Pro shop orders: status, tracking, and the new-order badge ----
  function setOrdersBadge(n) {
    publishAdminOrdersBadgeCount(n);
  }

  function adminOrderControlsState(detail) {
    const source = detail && typeof detail === 'object' ? detail : adminOrderControlsSnapshot;
    const status = typeof source.status === 'string' ? source.status : '';
    adminOrderControlsSnapshot = { status };
    return adminOrderControlsSnapshot;
  }

  async function adminLoadOrders(detail) {
    const { status } = adminOrderControlsState(detail);
    setAdminOrdersListState({ status: 'loading', orders: [], filterStatus: status });
    let orders = [], unfulfilled = 0;
    try {
      const r = await adminApi('/admin/orders' + (status && status !== 'unfulfilled' ? '?status=' + encodeURIComponent(status) : ''));
      if (!r.ok) throw new Error('orders_failed');
      const d = await r.json();
      orders = d.orders || [];
      if (status === 'unfulfilled') orders = orders.filter((order) => order.status === 'submitted' || order.status === 'processing');
      unfulfilled = d.unfulfilled || 0;
    } catch (e) {
      setOrdersBadge(0);
      setAdminOrdersListState({ status: 'error', orders: [], filterStatus: status });
      return;
    }
    setOrdersBadge(unfulfilled);
    setAdminOrdersListState({ status: 'ready', orders, filterStatus: status });
  }

  function setAdminOrdersListState(state) {
    window.dispatchEvent(new CustomEvent('gvdg:admin-orders-list', { detail: state }));
  }

  async function saveOrder(id, body) {
    try {
      const r = await adminApi('/admin/orders/' + id, { method: 'PATCH', body });
      if (r.ok) {
        adminMsg('Order #' + id + ' updated', true);
        adminLoadOrders();
        if (body && body.status === 'cancelled') window.dispatchEvent(new CustomEvent('gvdg:admin-wallet-balances-refresh'));
        return true;
      }
      const d = await r.json().catch(() => ({}));
      const msg = r.status === 409 && d.error === 'already_cancelled'
        ? 'Cancelled orders cannot be reopened'
        : 'Order update failed' + (d.error ? ' (' + d.error + ')' : '');
      adminMsg(msg, false);
      return false;
    } catch {
      adminMsg('Order update failed', false);
      return false;
    }
  }

  async function cancelOrder(id, status) {
    if (status === 'cancelled') return false;
    return saveOrder(id, { status: 'cancelled' });
  }

  async function deleteOrder(id) {
    try {
      const r = await adminApi('/admin/orders/' + id, { method: 'DELETE' });
      if (r.ok) {
        adminMsg('Order #' + id + ' deleted', true);
        adminLoadOrders();
        window.dispatchEvent(new CustomEvent('gvdg:admin-wallet-balances-refresh'));
        return true;
      }
      const d = await r.json().catch(() => ({}));
      adminMsg('Order delete failed' + (d.error ? ' (' + d.error + ')' : ''), false);
      return false;
    } catch {
      adminMsg('Order delete failed', false);
      return false;
    }
  }

  // Keeps the last count while it checks (it used to blink to 0 every minute); a failed check clears it.
  async function refreshOrdersBadge() {
    try {
      const r = await adminApi('/admin/orders');
      if (!r.ok) { setOrdersBadge(0); return; }
      setOrdersBadge((await r.json()).unfulfilled || 0);
    } catch (e) { setOrdersBadge(0); }
  }

  async function adminPostWalletAdjustmentFromReact(detail) {
    const body = detail.body || {};
    const requestId = detail.requestId;
    if (!requestId) return;
    if (detail.valid !== true || !body.member_id || body.amount_cents == null || body.amount_cents === 0) {
      adminMsg('Member and non-zero amount are required', false);
      window.dispatchEvent(new CustomEvent('gvdg:admin-wallet-adjustment-result', { detail: { ok: false, requestId } }));
      return;
    }
    let r;
    try {
      r = await adminApi('/admin/wallets/credit', { method: 'POST', body });
    } catch (e) {
      adminMsg('Wallet update failed', false);
      window.dispatchEvent(new CustomEvent('gvdg:admin-wallet-adjustment-result', { detail: { ok: false, requestId } }));
      return;
    }
    if (r.ok) {
      const d = await r.json().catch(() => ({}));
      adminMsg('Wallet updated. Balance: ' + dollarsFromCents(d.balance_cents || 0), true);
      window.dispatchEvent(new CustomEvent('gvdg:admin-wallet-adjustment-result', { detail: { ok: true, requestId } }));
    } else {
      const d = await r.json().catch(() => ({}));
      const msg = d.error === 'member_not_found' ? 'No member matches that — try their PDGA#, UDisc, or exact name'
        : d.error === 'member_ambiguous' ? 'More than one member has that name — use their PDGA# or UDisc instead'
        : 'Wallet update failed (' + r.status + ')';
      adminMsg(msg, false);
      window.dispatchEvent(new CustomEvent('gvdg:admin-wallet-adjustment-result', { detail: { ok: false, requestId } }));
    }
  }

  window.addEventListener('gvdg:admin-product-save-request', async (event) => {
    const detail = event.detail || {};
    const product = detail.product;
    if (!product || product.id == null) return;
    let ok = false;
    try {
      const parsedStock = parseInt(detail.stockValue, 10);
      const r = await adminApi('/admin/shop/products/' + product.id, { method: 'PATCH', body: { price_cents: dollarsToCents(detail.priceValue), stock_qty: Number.isFinite(parsedStock) ? parsedStock : 0, active: detail.active === true } });
      ok = r.ok;
      adminMsg(r.ok ? 'Product updated' : 'Product update failed', r.ok);
      if (r.ok) { adminLoadProducts(); adminLoadShelf(); }
    } catch (err) {
      adminMsg('Product update failed', false);
    } finally {
      window.dispatchEvent(new CustomEvent('gvdg:admin-product-save-result', { detail: { productId: product.id, ok } }));
    }
  });
  window.addEventListener('gvdg:admin-product-delete-request', async (event) => {
    const product = event.detail && event.detail.product;
    if (!product || product.id == null) return;
    try {
      const r = await adminApi('/admin/shop/products/' + product.id, { method: 'DELETE' });
      adminMsg(r.ok ? 'Product permanently deleted' : 'Delete failed', r.ok);
      if (r.ok) { adminLoadProducts(); adminLoadShelf(); }
    } catch (err) {
      adminMsg('Delete failed', false);
    }
  });
  window.addEventListener('gvdg:admin-product-photo-ready', (event) => {
    const sizeKb = event.detail && Number(event.detail.sizeKb);
    adminMsg('Photo ready (~' + (Number.isFinite(sizeKb) ? sizeKb : '?') + ' KB). Add the product to save it.', true);
  });
  window.addEventListener('gvdg:admin-product-photo-error', () => {
    adminMsg('Could not read that image - try another.', false);
  });
  window.addEventListener('gvdg:admin-product-create-request', async (event) => {
    await adminCreateProductFromReact(event.detail || {});
  });
  window.addEventListener('gvdg:admin-product-read-request', async (event) => {
    const detail = event.detail || {};
    const requestId = detail.requestId;
    if (!requestId || !detail.image) return;
    let fields = null;
    try {
      const r = await adminApi('/admin/shop/read-label', { method: 'POST', body: { image: detail.image } });
      if (r.ok) fields = (await r.json()).fields || null;
    } catch (e) {}
    window.dispatchEvent(new CustomEvent('gvdg:admin-product-read-result', { detail: { requestId, fields } }));
  });
  window.addEventListener('gvdg:admin-order-save-request', async (event) => {
    const detail = event.detail || {};
    const order = detail.order;
    if (!order || order.id == null) return;
    const body = { status: detail.status };
    if ('trackingCarrier' in detail) body.tracking_carrier = String(detail.trackingCarrier || '').trim() || null;
    if ('trackingNumber' in detail) body.tracking_number = String(detail.trackingNumber || '').trim() || null;
    const ok = await saveOrder(order.id, body);
    window.dispatchEvent(new CustomEvent('gvdg:admin-order-action-result', { detail: { requestId: detail.requestId, ok } }));
  });
  window.addEventListener('gvdg:admin-order-cancel-request', async (event) => {
    const detail = event.detail || {};
    const order = detail.order;
    if (!order || order.id == null) return;
    const ok = await cancelOrder(order.id, order.status);
    window.dispatchEvent(new CustomEvent('gvdg:admin-order-action-result', { detail: { requestId: detail.requestId, ok } }));
  });
  window.addEventListener('gvdg:admin-order-delete-request', async (event) => {
    const detail = event.detail || {};
    const order = detail.order;
    if (!order || order.id == null) return;
    const ok = await deleteOrder(order.id);
    window.dispatchEvent(new CustomEvent('gvdg:admin-order-action-result', { detail: { requestId: detail.requestId, ok } }));
  });
  window.addEventListener('gvdg:admin-wallet-adjustment-request', async (event) => {
    await adminPostWalletAdjustmentFromReact(event.detail || {});
  });
  window.addEventListener('gvdg:admin-product-inventory-controls-request', async (event) => {
    await adminLoadProducts(event.detail || {});
  });
  window.addEventListener('gvdg:admin-order-controls-request', async (event) => {
    await adminLoadOrders(event.detail || {});
  });

  return {
    loadProducts: adminLoadProducts,
    getProductInventoryControlsSnapshot: () => adminProductInventoryControlsSnapshot,
    loadShelf: adminLoadShelf,
    loadOrders: adminLoadOrders,
    refreshOrdersBadge,
  };
}
