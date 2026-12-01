import {Router} from 'express';
import {isValidPhoneCI, normalizePhoneCI} from '../app/core/domain/calculations';
import {
  Customer,
  Depot,
  Driver,
  Expense,
  ExpenseCategory,
  Membership,
  PaymentMethod,
  Product,
  Role,
  Supplier,
} from '../app/core/domain/models';
import {hasPermission} from '../app/core/domain/permissions';
import {askAssistantFn, generateAIReportFn} from './ai';
import {
  ApiHttpError,
  AuthenticatedRequest,
  rateLimit,
  requireAuth,
  requirePermission,
  signSessionToken,
  verifySessionToken,
  writeAuditLog,
} from './auth';
import {getDb, invalidateDashboardCache, resetDemoDb, saveDb} from './db';
import {
  createBackupRunFn,
  getBackupRunDownloadPayloadFn,
  getBackupsCenterFn,
  getSystemHealthFn,
  getUsageSummaryFn,
  recordErrorLogFn,
  recordUsageEventsFn,
  resolveErrorLogFn,
  runAllScheduledBackupRunsFn,
  runRestoreTestFn,
} from './observability';
import {
  applySuggestedCreditLimitFn,
  approveAndSendSupplierOrderFn,
  computeCreditScoreFn,
  computeStockForecastFn,
  convertOrderDraftToRestockFn,
  createSupplierOrderDraftFn,
  enrichCustomerWithCreditScore,
  getForecastOverviewFn,
  runNightlyForecastAllDepotsFn,
  sanitizeCreditScoreForRole,
} from './phase9';
import {
  generateCertifiedStatementAiDraftFn,
  issueCertifiedStatementFn,
  listCertifiedStatementsFn,
  previewCertifiedStatementFn,
  revokeCertifiedStatementFn,
  verifyCertifiedStatementPublicFn,
} from './phase10';
import {
  adjustStockFn,
  assignDeliveryFn,
  buildDepotBackupFn,
  cancelSaleFn,
  checkLowStockFn,
  closeCashSessionFn,
  createSaleFn,
  getDashboardStatsFn,
  getReportsSummaryFn,
  openCashSessionFn,
  paySupplierFn,
  receiveRestockFn,
  recordDebtPaymentFn,
  refundDepositFn,
  runInventoryFn,
  runScheduledAlertsAllDepotsFn,
  runWeeklyBackupAllDepotsFn,
  runWeeklyBackupForDepotFn,
  sanitizeProductForRole,
  sanitizeSaleForRole,
  updateDeliveryStatusFn,
} from './services';

export const apiRouter = Router();

// Scheduled checks (low stock every 15 min, nightly forecasts hourly check, weekly owner backup check every 6 h)
let alertSchedulerStarted = false;
export function ensureAlertSchedulerStarted(): void {
  if (alertSchedulerStarted) return;
  alertSchedulerStarted = true;
  try {
    runScheduledAlertsAllDepotsFn();
    runWeeklyBackupAllDepotsFn();
    runAllScheduledBackupRunsFn();
    runNightlyForecastAllDepotsFn();
  } catch {
    // Non-fatal during initial boot
  }
  const stockTimer = setInterval(() => {
    try {
      runScheduledAlertsAllDepotsFn();
    } catch {
      // Ignore transient scheduler error
    }
  }, 15 * 60 * 1000);
  stockTimer.unref?.();

  const forecastTimer = setInterval(() => {
    try {
      runNightlyForecastAllDepotsFn();
    } catch {
      // Ignore transient scheduler error
    }
  }, 60 * 60 * 1000);
  forecastTimer.unref?.();

  const backupTimer = setInterval(() => {
    try {
      runWeeklyBackupAllDepotsFn();
      runAllScheduledBackupRunsFn();
    } catch {
      // Ignore transient scheduler error
    }
  }, 6 * 60 * 60 * 1000);
  backupTimer.unref?.();
}

apiRouter.use((_req, _res, next) => {
  ensureAlertSchedulerStarted();
  next();
});

// Global API rate limit: 200 req / minute
apiRouter.use(rateLimit(200, 60_000));

const authLimiter = rateLimit(30, 60_000);
const aiLimiter = rateLimit(30, 60_000);

apiRouter.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'DepotFlow',
    timestamp: new Date().toISOString(),
  });
});

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// ---------- AUTH & ONBOARDING ----------

apiRouter.post('/auth/login', authLimiter, (req, res, next) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const roleHint = req.body?.role as Role | undefined;
    const db = getDb();

    let membership: Membership | undefined;
    if (email) {
      membership = db.memberships.find(
        (m) => !m.is_deleted && m.is_active && m.user_email.toLowerCase() === email,
      );
    } else if (roleHint) {
      membership = db.memberships.find(
        (m) => !m.is_deleted && m.is_active && m.role === roleHint,
      );
    }

    if (!membership) {
      throw new ApiHttpError(
        401,
        'USER_NOT_FOUND',
        'Aucun compte actif trouvé pour cet e-mail. Utilisez un compte invité ou un profil de démonstration.',
      );
    }

    const depot = db.depots.find((d) => d.id === membership.depot_id && !d.is_deleted);
    if (!depot) {
      throw new ApiHttpError(404, 'DEPOT_NOT_FOUND', 'Dépôt associé introuvable.');
    }

    const {token, expiresAt} = signSessionToken({
      email: membership.user_email,
      depot_id: depot.id,
      role: membership.role,
    });

    res.json({
      token,
      expires_at: expiresAt,
      user: {
        email: membership.user_email,
        full_name: membership.full_name,
        role: membership.role,
        depot_id: depot.id,
      },
      depot,
    });
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const depot = db.depots.find((d) => d.id === req.auth!.depot_id && !d.is_deleted);
  res.json({
    user: {
      email: req.membership!.user_email,
      full_name: req.membership!.full_name,
      role: req.membership!.role,
      depot_id: req.auth!.depot_id,
    },
    depot,
  });
});

apiRouter.get('/auth/depots', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const email = req.auth!.email.toLowerCase();
  const memberships = db.memberships.filter(
    (m) => !m.is_deleted && m.is_active && m.user_email.toLowerCase() === email,
  );
  const items = memberships
    .map((m) => {
      const depot = db.depots.find((d) => d.id === m.depot_id && !d.is_deleted);
      if (!depot) return null;
      return {
        depot,
        role: m.role,
        is_current: depot.id === req.auth!.depot_id,
      };
    })
    .filter((entry): entry is {depot: Depot; role: Role; is_current: boolean} => entry !== null);

  res.json({items});
});

apiRouter.post('/auth/switch-depot', requireAuth, (req: AuthenticatedRequest, res, next) => {
  try {
    const targetDepotId = String(req.body?.depot_id || '').trim();
    if (!targetDepotId) {
      throw new ApiHttpError(400, 'INVALID_DEPOT', 'Identifiant du dépôt requis.');
    }
    const db = getDb();
    const email = req.auth!.email.toLowerCase();
    const membership = db.memberships.find(
      (m) =>
        m.depot_id === targetDepotId &&
        m.user_email.toLowerCase() === email &&
        m.is_active &&
        !m.is_deleted,
    );
    if (!membership) {
      throw new ApiHttpError(403, 'DEPOT_ACCESS_DENIED', 'Vous n\'avez pas accès à ce dépôt.');
    }
    const depot = db.depots.find((d) => d.id === targetDepotId && !d.is_deleted);
    if (!depot) {
      throw new ApiHttpError(404, 'DEPOT_NOT_FOUND', 'Dépôt introuvable.');
    }

    const {token, expiresAt} = signSessionToken({
      email: membership.user_email,
      depot_id: depot.id,
      role: membership.role,
    });

    writeAuditLog({
      depot_id: depot.id,
      user_email: membership.user_email,
      action: 'SWITCH_DEPOT',
      entity: 'Depot',
      entity_id: depot.id,
      before: {depot_id: req.auth!.depot_id},
      after: {depot_id: depot.id, role: membership.role},
    });
    saveDb();

    res.json({
      token,
      expires_at: expiresAt,
      user: {
        email: membership.user_email,
        full_name: membership.full_name,
        role: membership.role,
        depot_id: depot.id,
      },
      depot,
    });
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/onboarding', authLimiter, (req, res, next) => {
  try {
    const depotName = String(req.body?.depot_name || '').trim();
    const city = String(req.body?.city || 'Abengourou').trim();
    const address = String(req.body?.address || '').trim();
    const phone = String(req.body?.phone || '').trim();
    const ownerEmail = String(req.body?.owner_email || '').trim().toLowerCase();
    const ownerName = String(req.body?.owner_name || 'Propriétaire').trim();
    const initialProducts = Array.isArray(req.body?.products) ? req.body.products : [];

    if (depotName.length < 2 || !ownerEmail.includes('@')) {
      throw new ApiHttpError(
        400,
        'INVALID_ONBOARDING',
        'Nom du dépôt et e-mail propriétaire valides requis.',
      );
    }

    const db = getDb();
    const now = new Date().toISOString();
    const depotId = makeId('depot');
    const depot: Depot = {
      id: depotId,
      name: depotName,
      city,
      address,
      phone,
      logo: null,
      currency: 'XOF',
      low_stock_default: 5,
      cash_variance_threshold: 2000,
      debt_overdue_days: 14,
      deposit_overdue_days: 30,
      owner_email: ownerEmail,
      language: 'fr',
      is_deleted: false,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    };
    db.depots.push(depot);

    const membership: Membership = {
      id: makeId('mem'),
      depot_id: depotId,
      user_email: ownerEmail,
      full_name: ownerName,
      role: 'owner',
      is_active: true,
      preferred_language: 'fr',
      is_deleted: false,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    };
    db.memberships.push(membership);
    db.saleCounters[depotId] = 0;

    for (const p of initialProducts) {
      const prodId = makeId('prod');
      const qtyFull = Math.max(0, Math.round(Number(p.qty_full) || 0));
      const qtyEmpty = Math.max(0, Math.round(Number(p.qty_empty) || 0));
      const costPrice = Math.max(0, Math.round(Number(p.cost_price) || 0));
      const prod: Product = {
        id: prodId,
        depot_id: depotId,
        name: String(p.name || 'Produit').trim(),
        category: p.category === 'water' || p.category === 'accessory' ? p.category : 'gas',
        brand: String(p.brand || '').trim(),
        size: String(p.size || '').trim(),
        sale_price: Math.max(0, Math.round(Number(p.sale_price) || 0)),
        cost_price: costPrice,
        deposit_amount: Math.max(0, Math.round(Number(p.deposit_amount) || 0)),
        is_returnable: Boolean(p.is_returnable),
        qty_full: qtyFull,
        qty_empty: qtyEmpty,
        low_stock_threshold: Math.max(1, Math.round(Number(p.low_stock_threshold) || 5)),
        is_favorite: true,
        is_active: true,
        image: null,
        is_deleted: false,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      };
      db.products.push(prod);

      if (qtyFull > 0) {
        db.stockMovements.unshift({
          id: makeId('sm'),
          depot_id: depotId,
          product_id: prodId,
          product_name: prod.name,
          type: 'purchase_in',
          state: 'full',
          quantity: qtyFull,
          unit_cost: costPrice,
          reference_type: 'Onboarding',
          reference_id: depotId,
          reason: 'Stock initial',
          performed_by: ownerEmail,
          date: now,
          is_deleted: false,
          deleted_at: null,
          created_at: now,
          updated_at: now,
        });
      }
    }

    const {token, expiresAt} = signSessionToken({
      email: ownerEmail,
      depot_id: depotId,
      role: 'owner',
    });

    writeAuditLog({
      depot_id: depotId,
      user_email: ownerEmail,
      action: 'ONBOARD_DEPOT',
      entity: 'Depot',
      entity_id: depotId,
      before: null,
      after: {name: depot.name, products_count: initialProducts.length},
    });
    saveDb();

    res.status(201).json({
      token,
      expires_at: expiresAt,
      user: {
        email: ownerEmail,
        full_name: ownerName,
        role: 'owner',
        depot_id: depotId,
      },
      depot,
    });
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/demo/reset', requireAuth, requirePermission('reset_demo'), (req: AuthenticatedRequest, res) => {
  const fresh = resetDemoDb();
  const depot = fresh.depots[0];
  const {token, expiresAt} = signSessionToken({
    email: 'owner@depotflow.ci',
    depot_id: depot.id,
    role: 'owner',
  });
  res.json({
    message: 'Données de démonstration réinitialisées avec succès.',
    session: {
      token,
      expires_at: expiresAt,
      user: {
        email: 'owner@depotflow.ci',
        full_name: 'Kouamé Yao',
        role: 'owner',
        depot_id: depot.id,
      },
      depot,
    },
  });
});

// ---------- DASHBOARD & ALERTS ----------

apiRouter.get('/dashboard', requireAuth, requirePermission('view_dashboard'), (req: AuthenticatedRequest, res) => {
  const days = req.query['days'] === '30' ? 30 : 7;
  const stats = getDashboardStatsFn(req.auth!.depot_id, req.auth!.email, req.auth!.role, days);
  res.json(stats);
});

apiRouter.post('/alerts/check-low-stock', requireAuth, requirePermission('view_dashboard'), (req: AuthenticatedRequest, res) => {
  const created = checkLowStockFn(req.auth!.depot_id);
  res.json({created_count: created.length, items: created});
});

// ---------- PRODUCTS & STOCK ----------

apiRouter.get('/products', requireAuth, requirePermission('view_dashboard'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const includeInactive = req.query['include_inactive'] === 'true';
  const list = db.products
    .filter(
      (p) =>
        p.depot_id === req.auth!.depot_id &&
        !p.is_deleted &&
        (includeInactive || p.is_active),
    )
    .sort((a, b) => Number(b.is_favorite) - Number(a.is_favorite) || a.name.localeCompare(b.name))
    .map((p) => sanitizeProductForRole(p, req.auth!.role));
  res.json({items: list});
});

apiRouter.post('/products', requireAuth, requirePermission('manage_products'), (req: AuthenticatedRequest, res, next) => {
  try {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    if (name.length < 2) {
      throw new ApiHttpError(400, 'INVALID_PRODUCT', 'Le nom du produit est obligatoire.');
    }
    const db = getDb();
    const now = new Date().toISOString();
    const qtyFull = Math.max(0, Math.round(Number(b.qty_full) || 0));
    const qtyEmpty = Math.max(0, Math.round(Number(b.qty_empty) || 0));
    const costPrice = Math.max(0, Math.round(Number(b.cost_price) || 0));
    const product: Product = {
      id: makeId('prod'),
      depot_id: req.auth!.depot_id,
      name,
      category: b.category === 'water' || b.category === 'accessory' ? b.category : 'gas',
      brand: String(b.brand || '').trim(),
      size: String(b.size || '').trim(),
      sale_price: Math.max(0, Math.round(Number(b.sale_price) || 0)),
      cost_price: costPrice,
      deposit_amount: Math.max(0, Math.round(Number(b.deposit_amount) || 0)),
      is_returnable: Boolean(b.is_returnable),
      qty_full: qtyFull,
      qty_empty: qtyEmpty,
      low_stock_threshold: Math.max(1, Math.round(Number(b.low_stock_threshold) || 5)),
      is_favorite: Boolean(b.is_favorite),
      is_active: true,
      image: null,
      is_deleted: false,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    };
    db.products.push(product);

    if (qtyFull > 0) {
      db.stockMovements.unshift({
        id: makeId('sm'),
        depot_id: req.auth!.depot_id,
        product_id: product.id,
        product_name: product.name,
        type: 'purchase_in',
        state: 'full',
        quantity: qtyFull,
        unit_cost: costPrice,
        reference_type: 'ProductCreate',
        reference_id: product.id,
        reason: 'Stock initial produit',
        performed_by: req.auth!.email,
        date: now,
        is_deleted: false,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      });
    }

    writeAuditLog({
      depot_id: req.auth!.depot_id,
      user_email: req.auth!.email,
      action: 'CREATE_PRODUCT',
      entity: 'Product',
      entity_id: product.id,
      before: null,
      after: product,
    });
    checkLowStockFn(req.auth!.depot_id);
    invalidateDashboardCache(req.auth!.depot_id);
    saveDb();
    res.status(201).json(product);
  } catch (err) {
    next(err);
  }
});

apiRouter.patch('/products/:id', requireAuth, requirePermission('manage_products'), (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const prod = db.products.find(
      (p) => p.id === req.params['id'] && p.depot_id === req.auth!.depot_id && !p.is_deleted,
    );
    if (!prod) throw new ApiHttpError(404, 'PRODUCT_NOT_FOUND', 'Produit introuvable.');
    const before = {...prod};
    const b = req.body || {};
    if (b.name !== undefined) prod.name = String(b.name).trim();
    if (b.category === 'gas' || b.category === 'water' || b.category === 'accessory') {
      prod.category = b.category;
    }
    if (b.brand !== undefined) prod.brand = String(b.brand).trim();
    if (b.size !== undefined) prod.size = String(b.size).trim();
    if (b.sale_price !== undefined) prod.sale_price = Math.max(0, Math.round(Number(b.sale_price)));
    if (b.cost_price !== undefined) prod.cost_price = Math.max(0, Math.round(Number(b.cost_price)));
    if (b.deposit_amount !== undefined) prod.deposit_amount = Math.max(0, Math.round(Number(b.deposit_amount)));
    if (b.low_stock_threshold !== undefined) prod.low_stock_threshold = Math.max(0, Math.round(Number(b.low_stock_threshold)));
    if (b.is_favorite !== undefined) prod.is_favorite = Boolean(b.is_favorite);
    if (b.is_active !== undefined) prod.is_active = Boolean(b.is_active);
    if (b.is_returnable !== undefined) prod.is_returnable = Boolean(b.is_returnable);
    prod.updated_at = new Date().toISOString();

    writeAuditLog({
      depot_id: req.auth!.depot_id,
      user_email: req.auth!.email,
      action: 'UPDATE_PRODUCT',
      entity: 'Product',
      entity_id: prod.id,
      before,
      after: prod,
    });
    checkLowStockFn(req.auth!.depot_id);
    invalidateDashboardCache(req.auth!.depot_id);
    saveDb();
    res.json(prod);
  } catch (err) {
    next(err);
  }
});

apiRouter.delete('/products/:id', requireAuth, requirePermission('manage_products'), (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const prod = db.products.find(
      (p) => p.id === req.params['id'] && p.depot_id === req.auth!.depot_id && !p.is_deleted,
    );
    if (!prod) throw new ApiHttpError(404, 'PRODUCT_NOT_FOUND', 'Produit introuvable.');
    const now = new Date().toISOString();
    prod.is_deleted = true;
    prod.is_active = false;
    prod.deleted_at = now;
    prod.updated_at = now;

    writeAuditLog({
      depot_id: req.auth!.depot_id,
      user_email: req.auth!.email,
      action: 'ARCHIVE_PRODUCT',
      entity: 'Product',
      entity_id: prod.id,
      before: {name: prod.name, is_active: true},
      after: {is_deleted: true},
    });
    invalidateDashboardCache(req.auth!.depot_id);
    saveDb();
    res.json({success: true});
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/stock/movements', requireAuth, requirePermission('view_dashboard'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const productId = String(req.query['product_id'] || '');
  const type = String(req.query['type'] || '');
  const state = String(req.query['state'] || '');
  const q = String(req.query['q'] || '').trim().toLowerCase();
  const limit = Math.min(200, Math.max(10, Number(req.query['limit']) || 80));
  const movements = db.stockMovements
    .filter((sm) => {
      if (sm.depot_id !== req.auth!.depot_id || sm.is_deleted) return false;
      if (productId && sm.product_id !== productId) return false;
      if (type && sm.type !== type) return false;
      if (state && sm.state !== state) return false;
      if (q) {
        const hay = `${sm.product_name} ${sm.reason} ${sm.performed_by}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .slice(0, limit)
    .map((sm) => (hasPermission(req.auth!.role, 'view_costs_profits') ? sm : {...sm, unit_cost: 0}));
  res.json({items: movements});
});

apiRouter.post('/stock/adjust', requireAuth, requirePermission('adjust_stock'), (req: AuthenticatedRequest, res, next) => {
  try {
    const prod = adjustStockFn(req.auth!.depot_id, req.auth!.email, req.body || {});
    res.json(prod);
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/stock/inventory', requireAuth, requirePermission('adjust_stock'), (req: AuthenticatedRequest, res, next) => {
  try {
    const counts = Array.isArray(req.body?.counts) ? req.body.counts : [];
    const result = runInventoryFn(req.auth!.depot_id, req.auth!.email, counts);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// ---------- SALES ----------

apiRouter.get('/sales', requireAuth, requirePermission('create_sale'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const page = Math.max(1, Number(req.query['page']) || 1);
  const pageSize = Math.min(50, Math.max(10, Number(req.query['page_size']) || 20));
  const q = String(req.query['q'] || '').trim().toLowerCase();
  const status = String(req.query['status'] || '');
  const paymentStatus = String(req.query['payment_status'] || '');
  const channel = String(req.query['channel'] || '');
  const customerId = String(req.query['customer_id'] || '');
  const dateFrom = String(req.query['date_from'] || '');
  const dateTo = String(req.query['date_to'] || '');

  const filtered = db.sales
    .filter((s) => {
      if (s.depot_id !== req.auth!.depot_id || s.is_deleted) return false;
      if (status && s.status !== status) return false;
      if (paymentStatus && s.payment_status !== paymentStatus) return false;
      if (channel && s.channel !== channel) return false;
      if (customerId && s.customer_id !== customerId) return false;
      if (dateFrom && s.date.slice(0, 10) < dateFrom) return false;
      if (dateTo && s.date.slice(0, 10) > dateTo) return false;
      if (q) {
        const hay = `${s.number} ${s.customer_name ?? ''} ${s.cashier_email}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const total = filtered.length;
  const start = (page - 1) * pageSize;
  const slice = filtered.slice(start, start + pageSize).map((s) => {
    const items = db.saleItems.filter((si) => si.sale_id === s.id && !si.is_deleted);
    return sanitizeSaleForRole({...s, items}, req.auth!.role);
  });

  res.json({
    items: slice,
    total,
    page,
    page_size: pageSize,
    total_pages: Math.max(1, Math.ceil(total / pageSize)),
  });
});

apiRouter.get('/sales/:id', requireAuth, requirePermission('create_sale'), (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const sale = db.sales.find(
      (s) => s.id === req.params['id'] && s.depot_id === req.auth!.depot_id && !s.is_deleted,
    );
    if (!sale) throw new ApiHttpError(404, 'SALE_NOT_FOUND', 'Vente introuvable.');
    const items = db.saleItems.filter((si) => si.sale_id === sale.id && !si.is_deleted);
    const payments = db.payments.filter((p) => p.sale_id === sale.id && !p.is_deleted);
    res.json({
      sale: sanitizeSaleForRole({...sale, items}, req.auth!.role),
      payments,
    });
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/sales', requireAuth, requirePermission('create_sale'), (req: AuthenticatedRequest, res, next) => {
  try {
    const result = createSaleFn(
      req.auth!.depot_id,
      req.auth!.email,
      req.auth!.role,
      req.body || {},
    );
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

// ---------- CERTIFIED REVENUE STATEMENTS & PUBLIC VERIFICATION (SECTION 20) ----------

const publicVerifyLimiter = rateLimit(30, 60_000);

apiRouter.get('/certified-statements/preview', requireAuth, requirePermission('manage_certified_statements'), (req: AuthenticatedRequest, res, next) => {
  try {
    const months = Number(req.query['months']) === 12 ? 12 : 6;
    res.json(previewCertifiedStatementFn(req.auth!.depot_id, months));
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/certified-statements/ai-draft', aiLimiter, requireAuth, requirePermission('manage_certified_statements'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const months = Number(req.body?.period_months) === 12 ? 12 : 6;
    const draft = await generateCertifiedStatementAiDraftFn(
      req.auth!.depot_id,
      req.auth!.email,
      months,
    );
    res.json(draft);
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/certified-statements', requireAuth, requirePermission('manage_certified_statements'), (req: AuthenticatedRequest, res) => {
  res.json({items: listCertifiedStatementsFn(req.auth!.depot_id)});
});

apiRouter.post('/certified-statements', requireAuth, requirePermission('manage_certified_statements'), (req: AuthenticatedRequest, res, next) => {
  try {
    const stmt = issueCertifiedStatementFn(req.auth!.depot_id, req.auth!.email, {
      period_months: Number(req.body?.period_months),
      ai_summary: String(req.body?.ai_summary || ''),
      reviewed_confirmed: Boolean(req.body?.reviewed_confirmed),
    });
    res.status(201).json(stmt);
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/certified-statements/:id/revoke', requireAuth, requirePermission('manage_certified_statements'), (req: AuthenticatedRequest, res, next) => {
  try {
    const stmt = revokeCertifiedStatementFn(
      req.auth!.depot_id,
      req.auth!.email,
      String(req.params['id']),
      String(req.body?.reason || ''),
    );
    res.json(stmt);
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/public/verify/:code', publicVerifyLimiter, (req, res, next) => {
  try {
    const hash = typeof req.query['h'] === 'string' ? req.query['h'] : undefined;
    res.json(verifyCertifiedStatementPublicFn(String(req.params['code'] || ''), {hash}));
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/public/verify/:code/check', publicVerifyLimiter, (req, res, next) => {
  try {
    const b = req.body || {};
    res.json(
      verifyCertifiedStatementPublicFn(String(req.params['code'] || ''), {
        hash: typeof b.hash === 'string' ? b.hash : undefined,
        reported_totals: b.reported_totals && typeof b.reported_totals === 'object' ? b.reported_totals : undefined,
        pdf_base64: typeof b.pdf_base64 === 'string' ? b.pdf_base64 : undefined,
      }),
    );
  } catch (err) {
    next(err);
  }
});


apiRouter.post('/sales/:id/cancel', requireAuth, requirePermission('cancel_sale'), (req: AuthenticatedRequest, res, next) => {
  try {
    const sale = cancelSaleFn(
      req.auth!.depot_id,
      req.auth!.email,
      req.auth!.role,
      String(req.params['id']),
      String(req.body?.reason || ''),
    );
    res.json({sale});
  } catch (err) {
    next(err);
  }
});

// ---------- CUSTOMERS, DEBTS & DEPOSITS ----------

apiRouter.get('/customers', requireAuth, requirePermission('manage_customers'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const q = String(req.query['q'] || '').trim().toLowerCase();
  const debtorsOnly = req.query['debtors_only'] === 'true';

  const list = db.customers
    .filter((c) => {
      if (c.depot_id !== req.auth!.depot_id || c.is_deleted) return false;
      if (debtorsOnly && c.balance_due <= 0) return false;
      if (q) {
        const hay = `${c.name} ${c.phone} ${c.neighborhood}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => b.balance_due - a.balance_due || a.name.localeCompare(b.name))
    .map((c) => enrichCustomerWithCreditScore(req.auth!.depot_id, c, req.auth!.role));

  res.json({items: list});
});

apiRouter.post('/customers', requireAuth, requirePermission('manage_customers'), (req: AuthenticatedRequest, res, next) => {
  try {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const phone = String(b.phone || '').trim();
    if (name.length < 2) {
      throw new ApiHttpError(400, 'INVALID_NAME', 'Le nom du client est obligatoire.');
    }
    if (!isValidPhoneCI(phone)) {
      throw new ApiHttpError(
        400,
        'INVALID_PHONE',
        'Numéro ivoirien invalide (10 chiffres attendus, ex. 07 12 34 56 78).',
      );
    }
    const db = getDb();
    const now = new Date().toISOString();
    const localDigits = normalizePhoneCI(phone);
    const formattedPhone = `+225 ${localDigits.slice(0, 2)} ${localDigits.slice(2, 4)} ${localDigits.slice(4, 6)} ${localDigits.slice(6, 8)} ${localDigits.slice(8, 10)}`;

    const customer: Customer = {
      id: makeId('cust'),
      depot_id: req.auth!.depot_id,
      name,
      phone: formattedPhone,
      type: b.type === 'restaurant' || b.type === 'business' ? b.type : 'individual',
      address: String(b.address || '').trim(),
      neighborhood: String(b.neighborhood || '').trim(),
      credit_limit: Math.max(0, Math.round(Number(b.credit_limit) || 25000)),
      balance_due: 0,
      deposits_held: 0,
      is_blocked: Boolean(b.is_blocked),
      notes: String(b.notes || '').trim(),
      is_deleted: false,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    };
    db.customers.unshift(customer);

    writeAuditLog({
      depot_id: req.auth!.depot_id,
      user_email: req.auth!.email,
      action: 'CREATE_CUSTOMER',
      entity: 'Customer',
      entity_id: customer.id,
      before: null,
      after: {name: customer.name, phone: customer.phone},
    });
    saveDb();
    res.status(201).json(enrichCustomerWithCreditScore(req.auth!.depot_id, customer, req.auth!.role));
  } catch (err) {
    next(err);
  }
});

apiRouter.patch('/customers/:id', requireAuth, requirePermission('manage_customers'), (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const cust = db.customers.find(
      (c) => c.id === req.params['id'] && c.depot_id === req.auth!.depot_id && !c.is_deleted,
    );
    if (!cust) throw new ApiHttpError(404, 'CUSTOMER_NOT_FOUND', 'Client introuvable.');
    const before = {...cust};
    const b = req.body || {};
    if (b.name !== undefined) cust.name = String(b.name).trim();
    if (b.phone !== undefined) {
      if (!isValidPhoneCI(String(b.phone))) {
        throw new ApiHttpError(400, 'INVALID_PHONE', 'Numéro à 10 chiffres requis.');
      }
      const d = normalizePhoneCI(String(b.phone));
      cust.phone = `+225 ${d.slice(0, 2)} ${d.slice(2, 4)} ${d.slice(4, 6)} ${d.slice(6, 8)} ${d.slice(8, 10)}`;
    }
    if (b.type !== undefined) cust.type = b.type;
    if (b.address !== undefined) cust.address = String(b.address).trim();
    if (b.neighborhood !== undefined) cust.neighborhood = String(b.neighborhood).trim();
    if (b.credit_limit !== undefined) cust.credit_limit = Math.max(0, Math.round(Number(b.credit_limit)));
    if (b.is_blocked !== undefined) cust.is_blocked = Boolean(b.is_blocked);
    if (b.notes !== undefined) cust.notes = String(b.notes).trim();
    cust.updated_at = new Date().toISOString();

    writeAuditLog({
      depot_id: req.auth!.depot_id,
      user_email: req.auth!.email,
      action: 'UPDATE_CUSTOMER',
      entity: 'Customer',
      entity_id: cust.id,
      before,
      after: cust,
    });
    invalidateDashboardCache(req.auth!.depot_id);
    saveDb();
    res.json(enrichCustomerWithCreditScore(req.auth!.depot_id, cust, req.auth!.role));
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/customers/:id/history', requireAuth, requirePermission('manage_customers'), (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const cust = db.customers.find(
      (c) => c.id === req.params['id'] && c.depot_id === req.auth!.depot_id && !c.is_deleted,
    );
    if (!cust) throw new ApiHttpError(404, 'CUSTOMER_NOT_FOUND', 'Client introuvable.');
    const sales = db.sales
      .filter((s) => s.depot_id === req.auth!.depot_id && !s.is_deleted && s.customer_id === cust.id)
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .map((s) => sanitizeSaleForRole(s, req.auth!.role));
    const payments = db.payments
      .filter((p) => p.depot_id === req.auth!.depot_id && !p.is_deleted && p.customer_id === cust.id)
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    const deposits = db.depositRecords
      .filter((d) => d.depot_id === req.auth!.depot_id && !d.is_deleted && d.customer_id === cust.id)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    res.json({
      customer: enrichCustomerWithCreditScore(req.auth!.depot_id, cust, req.auth!.role),
      sales,
      payments,
      deposits,
    });
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/customers/:id/credit-score', requireAuth, requirePermission('manage_customers'), (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const cust = db.customers.find(
      (c) => c.id === req.params['id'] && c.depot_id === req.auth!.depot_id && !c.is_deleted,
    );
    if (!cust) throw new ApiHttpError(404, 'CUSTOMER_NOT_FOUND', 'Client introuvable.');
    const full = computeCreditScoreFn(req.auth!.depot_id, cust);
    res.json(sanitizeCreditScoreForRole(full, req.auth!.role));
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/customers/:id/apply-credit-limit', requireAuth, requirePermission('view_credit_details'), (req: AuthenticatedRequest, res, next) => {
  try {
    const explicit =
      req.body?.credit_limit !== undefined ? Number(req.body.credit_limit) : undefined;
    const updated = applySuggestedCreditLimitFn(
      req.auth!.depot_id,
      String(req.params['id']),
      req.auth!.email,
      req.auth!.role,
      explicit,
    );
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/customers/:id/payments', requireAuth, requirePermission('collect_debt'), (req: AuthenticatedRequest, res, next) => {
  try {
    const b = req.body || {};
    const result = recordDebtPaymentFn(
      req.auth!.depot_id,
      req.auth!.email,
      String(req.params['id']),
      Number(b.amount),
      b.method || 'cash',
      b.mobile_provider || null,
      String(b.reference || ''),
    );
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/deposits', requireAuth, requirePermission('manage_deposits'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const status = String(req.query['status'] || '');
  const q = String(req.query['q'] || '').trim().toLowerCase();
  const items = db.depositRecords
    .filter((d) => {
      if (d.depot_id !== req.auth!.depot_id || d.is_deleted) return false;
      if (status && d.status !== status) return false;
      if (q) {
        const hay = `${d.customer_name ?? ''} ${d.product_name ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  res.json({items});
});

apiRouter.post('/deposits/:id/refund', requireAuth, requirePermission('manage_deposits'), (req: AuthenticatedRequest, res, next) => {
  try {
    const mode = req.body?.mode === 'return_only' || req.body?.mode === 'deduct_debt'
      ? req.body.mode
      : 'refund_cash';
    const dep = refundDepositFn(
      req.auth!.depot_id,
      req.auth!.email,
      String(req.params['id']),
      mode,
    );
    res.json(dep);
  } catch (err) {
    next(err);
  }
});

// ---------- DELIVERIES & DRIVERS ----------

apiRouter.get('/deliveries', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  let list = db.deliveries.filter(
    (d) => d.depot_id === req.auth!.depot_id && !d.is_deleted,
  );
  if (req.auth!.role === 'driver') {
    const myDriver = db.drivers.find(
      (dr) =>
        dr.depot_id === req.auth!.depot_id &&
        !dr.is_deleted &&
        dr.user_email.toLowerCase() === req.auth!.email.toLowerCase(),
    );
    list = myDriver ? list.filter((d) => d.driver_id === myDriver.id) : [];
  }
  list.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  res.json({items: list});
});

apiRouter.post('/deliveries/:id/assign', requireAuth, requirePermission('assign_deliveries'), (req: AuthenticatedRequest, res, next) => {
  try {
    const delivery = assignDeliveryFn(
      req.auth!.depot_id,
      req.auth!.email,
      String(req.params['id']),
      String(req.body?.driver_id || ''),
    );
    res.json(delivery);
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/deliveries/:id/status', requireAuth, requirePermission('update_own_delivery'), (req: AuthenticatedRequest, res, next) => {
  try {
    const delivery = updateDeliveryStatusFn(
      req.auth!.depot_id,
      req.auth!.email,
      req.auth!.role,
      String(req.params['id']),
      req.body || {},
    );
    res.json(delivery);
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/drivers', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const email = req.auth!.email.toLowerCase();
  const drivers = db.drivers
    .filter((d) => {
      if (d.depot_id !== req.auth!.depot_id || d.is_deleted) return false;
      if (req.auth!.role === 'driver') {
        return d.user_email.toLowerCase() === email;
      }
      return true;
    })
    .map((dr) => {
      const myDeliveries = db.deliveries.filter(
        (del) => del.depot_id === req.auth!.depot_id && !del.is_deleted && del.driver_id === dr.id,
      );
      const deliveredCount = myDeliveries.filter((d) => d.status === 'delivered').length;
      const totalCommission = myDeliveries.reduce((acc, d) => acc + d.driver_commission, 0);
      const cashCollected = myDeliveries.reduce((acc, d) => acc + d.cash_collected, 0);
      return {
        ...dr,
        stats: {
          total_assigned: myDeliveries.length,
          delivered_count: deliveredCount,
          total_commission: totalCommission,
          cash_collected: cashCollected,
        },
      };
    });
  res.json({items: drivers});
});

apiRouter.post('/drivers', requireAuth, requirePermission('manage_drivers'), (req: AuthenticatedRequest, res, next) => {
  try {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const phone = String(b.phone || '').trim();
    if (name.length < 2 || !isValidPhoneCI(phone)) {
      throw new ApiHttpError(400, 'INVALID_DRIVER', 'Nom et téléphone à 10 chiffres requis.');
    }
    const db = getDb();
    const now = new Date().toISOString();
    const localDigits = normalizePhoneCI(phone);
    const formattedPhone = `+225 ${localDigits.slice(0, 2)} ${localDigits.slice(2, 4)} ${localDigits.slice(4, 6)} ${localDigits.slice(6, 8)} ${localDigits.slice(8, 10)}`;
    const driver: Driver = {
      id: makeId('drv'),
      depot_id: req.auth!.depot_id,
      name,
      phone: formattedPhone,
      vehicle: String(b.vehicle || 'Moto Cargo').trim(),
      commission_type: b.commission_type === 'percent' ? 'percent' : 'fixed',
      commission_value: Math.max(0, Math.round(Number(b.commission_value) || 500)),
      user_email: String(b.user_email || '').trim().toLowerCase(),
      is_active: true,
      is_deleted: false,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    };
    db.drivers.push(driver);
    writeAuditLog({
      depot_id: req.auth!.depot_id,
      user_email: req.auth!.email,
      action: 'CREATE_DRIVER',
      entity: 'Driver',
      entity_id: driver.id,
      before: null,
      after: {name: driver.name, vehicle: driver.vehicle},
    });
    saveDb();
    res.status(201).json(driver);
  } catch (err) {
    next(err);
  }
});

apiRouter.patch('/drivers/:id', requireAuth, requirePermission('manage_drivers'), (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const driver = db.drivers.find(
      (d) => d.id === req.params['id'] && d.depot_id === req.auth!.depot_id && !d.is_deleted,
    );
    if (!driver) throw new ApiHttpError(404, 'DRIVER_NOT_FOUND', 'Livreur introuvable.');
    const before = {...driver};
    const b = req.body || {};
    if (b.name !== undefined && String(b.name).trim().length >= 2) {
      driver.name = String(b.name).trim();
    }
    if (b.phone !== undefined) {
      if (!isValidPhoneCI(String(b.phone))) {
        throw new ApiHttpError(400, 'INVALID_PHONE', 'Numéro à 10 chiffres requis.');
      }
      const d = normalizePhoneCI(String(b.phone));
      driver.phone = `+225 ${d.slice(0, 2)} ${d.slice(2, 4)} ${d.slice(4, 6)} ${d.slice(6, 8)} ${d.slice(8, 10)}`;
    }
    if (b.vehicle !== undefined) driver.vehicle = String(b.vehicle).trim();
    if (b.user_email !== undefined) driver.user_email = String(b.user_email).trim().toLowerCase();
    if (b.commission_type === 'fixed' || b.commission_type === 'percent') {
      driver.commission_type = b.commission_type;
    }
    if (b.commission_value !== undefined) {
      driver.commission_value = Math.max(0, Math.round(Number(b.commission_value) || 0));
    }
    if (b.is_active !== undefined) {
      driver.is_active = Boolean(b.is_active);
    }
    driver.updated_at = new Date().toISOString();

    writeAuditLog({
      depot_id: req.auth!.depot_id,
      user_email: req.auth!.email,
      action: 'UPDATE_DRIVER',
      entity: 'Driver',
      entity_id: driver.id,
      before,
      after: driver,
    });
    saveDb();
    res.json(driver);
  } catch (err) {
    next(err);
  }
});

// ---------- RESTOCKS & SUPPLIERS ----------

apiRouter.get('/suppliers', requireAuth, requirePermission('manage_restocks'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const items = db.suppliers.filter((s) => s.depot_id === req.auth!.depot_id && !s.is_deleted);
  res.json({items});
});

apiRouter.post('/suppliers', requireAuth, requirePermission('manage_restocks'), (req: AuthenticatedRequest, res, next) => {
  try {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    if (name.length < 2) {
      throw new ApiHttpError(400, 'INVALID_SUPPLIER', 'Nom du fournisseur requis.');
    }
    const db = getDb();
    const now = new Date().toISOString();
    const supplier: Supplier = {
      id: makeId('sup'),
      depot_id: req.auth!.depot_id,
      name,
      phone: String(b.phone || '').trim(),
      balance_owed: 0,
      is_deleted: false,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    };
    db.suppliers.push(supplier);
    saveDb();
    res.status(201).json(supplier);
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/suppliers/:id/payments', requireAuth, requirePermission('manage_restocks'), (req: AuthenticatedRequest, res, next) => {
  try {
    const supplier = paySupplierFn(
      req.auth!.depot_id,
      req.auth!.email,
      String(req.params['id']),
      Number(req.body?.amount),
    );
    res.json(supplier);
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/restocks', requireAuth, requirePermission('manage_restocks'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const items = db.restocks
    .filter((r) => r.depot_id === req.auth!.depot_id && !r.is_deleted)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  res.json({items});
});

apiRouter.post('/restocks', requireAuth, requirePermission('manage_restocks'), (req: AuthenticatedRequest, res, next) => {
  try {
    const restock = receiveRestockFn(req.auth!.depot_id, req.auth!.email, req.body || {});
    res.status(201).json(restock);
  } catch (err) {
    next(err);
  }
});

// ---------- EXPENSES ----------

apiRouter.get('/expenses', requireAuth, requirePermission('manage_expenses'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const items = db.expenses
    .filter((e) => e.depot_id === req.auth!.depot_id && !e.is_deleted)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  res.json({items});
});

const ALLOWED_EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'loyer',
  'transport',
  'salaire',
  'électricité',
  'carburant',
  'entretien',
  'autre',
];
const ALLOWED_PAYMENT_METHODS: PaymentMethod[] = ['cash', 'mobile_money', 'bank', 'other'];

apiRouter.post('/expenses', requireAuth, requirePermission('manage_expenses'), (req: AuthenticatedRequest, res, next) => {
  try {
    const b = req.body || {};
    const amount = Math.round(Number(b.amount) || 0);
    if (amount <= 0) {
      throw new ApiHttpError(400, 'INVALID_AMOUNT', 'Le montant de la dépense doit être supérieur à 0.');
    }
    const category: ExpenseCategory = ALLOWED_EXPENSE_CATEGORIES.includes(b.category)
      ? b.category
      : 'autre';
    const method: PaymentMethod = ALLOWED_PAYMENT_METHODS.includes(b.method)
      ? b.method
      : 'cash';
    const db = getDb();
    const now = new Date().toISOString();
    const expense: Expense = {
      id: makeId('exp'),
      depot_id: req.auth!.depot_id,
      category,
      amount,
      date: b.date || now,
      method,
      note: String(b.note || '').trim(),
      receipt_url: null,
      recorded_by: req.auth!.email,
      is_deleted: false,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    };
    db.expenses.unshift(expense);

    const openSession = db.cashSessions.find(
      (cs) => cs.depot_id === req.auth!.depot_id && !cs.is_deleted && cs.status === 'open',
    );
    if (openSession && expense.method === 'cash') {
      openSession.expected_cash = Math.max(0, openSession.expected_cash - amount);
      openSession.updated_at = now;
    }

    writeAuditLog({
      depot_id: req.auth!.depot_id,
      user_email: req.auth!.email,
      action: 'CREATE_EXPENSE',
      entity: 'Expense',
      entity_id: expense.id,
      before: null,
      after: {category: expense.category, amount: expense.amount, note: expense.note},
    });
    invalidateDashboardCache(req.auth!.depot_id);
    saveDb();
    res.status(201).json(expense);
  } catch (err) {
    next(err);
  }
});

apiRouter.delete('/expenses/:id', requireAuth, requirePermission('manage_expenses'), (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const exp = db.expenses.find(
      (e) => e.id === req.params['id'] && e.depot_id === req.auth!.depot_id && !e.is_deleted,
    );
    if (!exp) throw new ApiHttpError(404, 'EXPENSE_NOT_FOUND', 'Dépense introuvable.');
    // Logical delete only — financial records are never physically deleted
    const now = new Date().toISOString();
    exp.is_deleted = true;
    exp.deleted_at = now;
    exp.updated_at = now;

    if (exp.method === 'cash') {
      const openSession = db.cashSessions.find(
        (cs) => cs.depot_id === req.auth!.depot_id && !cs.is_deleted && cs.status === 'open',
      );
      if (openSession && new Date(exp.date).getTime() >= new Date(openSession.opened_at).getTime()) {
        openSession.expected_cash += exp.amount;
        openSession.updated_at = now;
      }
    }

    writeAuditLog({
      depot_id: req.auth!.depot_id,
      user_email: req.auth!.email,
      action: 'SOFT_DELETE_EXPENSE',
      entity: 'Expense',
      entity_id: exp.id,
      before: {amount: exp.amount, category: exp.category},
      after: {is_deleted: true},
    });
    invalidateDashboardCache(req.auth!.depot_id);
    saveDb();
    res.json({success: true});
  } catch (err) {
    next(err);
  }
});

// ---------- CASH SESSIONS ----------

apiRouter.get('/cash-sessions', requireAuth, requirePermission('manage_cash'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const items = db.cashSessions
    .filter((cs) => cs.depot_id === req.auth!.depot_id && !cs.is_deleted)
    .sort((a, b) => new Date(b.opened_at).getTime() - new Date(a.opened_at).getTime());
  res.json({items});
});

apiRouter.post('/cash-sessions/open', requireAuth, requirePermission('manage_cash'), (req: AuthenticatedRequest, res, next) => {
  try {
    const session = openCashSessionFn(
      req.auth!.depot_id,
      req.auth!.email,
      Number(req.body?.opening_float || 0),
      String(req.body?.note || ''),
    );
    res.status(201).json(session);
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/cash-sessions/:id/close', requireAuth, requirePermission('manage_cash'), (req: AuthenticatedRequest, res, next) => {
  try {
    const session = closeCashSessionFn(
      req.auth!.depot_id,
      req.auth!.email,
      String(req.params['id']),
      Number(req.body?.counted_cash ?? 0),
      String(req.body?.note || ''),
    );
    res.json(session);
  } catch (err) {
    next(err);
  }
});

// ---------- REPORTS & IMPORT ----------

apiRouter.get('/reports/summary', requireAuth, requirePermission('view_reports'), (req: AuthenticatedRequest, res) => {
  const period =
    req.query['period'] === 'daily' || req.query['period'] === 'monthly'
      ? req.query['period']
      : 'weekly';
  res.json(getReportsSummaryFn(req.auth!.depot_id, period));
});

apiRouter.post('/import', requireAuth, requirePermission('import_data'), (req: AuthenticatedRequest, res, next) => {
  try {
    const entity = req.body?.entity === 'customers' ? 'customers' : 'products';
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (rows.length === 0) {
      throw new ApiHttpError(400, 'EMPTY_IMPORT', 'Aucune ligne valide à importer.');
    }
    if (rows.length > 500) {
      throw new ApiHttpError(
        400,
        'IMPORT_TOO_LARGE',
        'Maximum 500 lignes par import. Découpez votre fichier.',
      );
    }
    const db = getDb();
    const now = new Date().toISOString();
    let imported = 0;
    let skipped = 0;
    const errors: string[] = [];

    if (entity === 'products') {
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i] || {};
        const rowNum = i + 2;
        const name = String(r.name ?? r.nom ?? '').trim();
        if (name.length < 2) {
          skipped += 1;
          errors.push(`Ligne ${rowNum} : nom du produit manquant.`);
          continue;
        }
        const rawCat = String(r.category ?? r.categorie ?? 'gas').trim().toLowerCase();
        const category =
          rawCat === 'water' || rawCat === 'eau'
            ? 'water'
            : rawCat === 'accessory' || rawCat === 'accessoire'
              ? 'accessory'
              : 'gas';
        const qtyFull = Math.max(0, Math.round(Number(r.qty_full ?? r.stock_plein ?? 0) || 0));
        const qtyEmpty = Math.max(0, Math.round(Number(r.qty_empty ?? r.stock_vide ?? 0) || 0));
        const costPrice = Math.max(0, Math.round(Number(r.cost_price ?? r.prix_achat ?? 0) || 0));
        const depositAmount = Math.max(0, Math.round(Number(r.deposit_amount ?? r.consigne ?? 0) || 0));
        const rawRet = r.is_returnable ?? r.retournable;
        const isReturnable =
          rawRet !== undefined
            ? rawRet === true || String(rawRet).toLowerCase() === 'true' || String(rawRet).toLowerCase() === 'oui' || Number(rawRet) === 1
            : depositAmount > 0;

        const productId = makeId('prod');
        db.products.push({
          id: productId,
          depot_id: req.auth!.depot_id,
          name,
          category,
          brand: String(r.brand ?? r.marque ?? '').trim(),
          size: String(r.size ?? r.format ?? '').trim(),
          sale_price: Math.max(0, Math.round(Number(r.sale_price ?? r.prix_vente ?? 0) || 0)),
          cost_price: costPrice,
          deposit_amount: depositAmount,
          is_returnable: isReturnable,
          qty_full: qtyFull,
          qty_empty: qtyEmpty,
          low_stock_threshold: Math.max(1, Math.round(Number(r.low_stock_threshold ?? r.seuil ?? 5) || 5)),
          is_favorite: false,
          is_active: true,
          image: null,
          is_deleted: false,
          deleted_at: null,
          created_at: now,
          updated_at: now,
        });
        if (qtyFull > 0) {
          db.stockMovements.unshift({
            id: makeId('sm'),
            depot_id: req.auth!.depot_id,
            product_id: productId,
            product_name: name,
            type: 'purchase_in',
            state: 'full',
            quantity: qtyFull,
            unit_cost: costPrice,
            reference_type: 'Import',
            reference_id: productId,
            reason: 'Import catalogue (stock initial plein)',
            performed_by: req.auth!.email,
            date: now,
            is_deleted: false,
            deleted_at: null,
            created_at: now,
            updated_at: now,
          });
        }
        if (qtyEmpty > 0) {
          db.stockMovements.unshift({
            id: makeId('sm'),
            depot_id: req.auth!.depot_id,
            product_id: productId,
            product_name: name,
            type: 'empty_in',
            state: 'empty',
            quantity: qtyEmpty,
            unit_cost: 0,
            reference_type: 'Import',
            reference_id: productId,
            reason: 'Import catalogue (stock initial vide)',
            performed_by: req.auth!.email,
            date: now,
            is_deleted: false,
            deleted_at: null,
            created_at: now,
            updated_at: now,
          });
        }
        imported += 1;
      }
      checkLowStockFn(req.auth!.depot_id);
    } else {
      const existingPhones = new Set(
        db.customers
          .filter((c) => c.depot_id === req.auth!.depot_id && !c.is_deleted)
          .map((c) => normalizePhoneCI(c.phone)),
      );
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i] || {};
        const rowNum = i + 2;
        const name = String(r.name ?? r.nom ?? '').trim();
        const phone = String(r.phone ?? r.telephone ?? '').trim();
        if (name.length < 2) {
          skipped += 1;
          errors.push(`Ligne ${rowNum} : nom du client manquant.`);
          continue;
        }
        if (!isValidPhoneCI(phone)) {
          skipped += 1;
          errors.push(`Ligne ${rowNum} (${name}) : numéro CI à 10 chiffres requis.`);
          continue;
        }
        const d = normalizePhoneCI(phone);
        if (existingPhones.has(d)) {
          skipped += 1;
          errors.push(`Ligne ${rowNum} (${name}) : téléphone déjà enregistré.`);
          continue;
        }
        existingPhones.add(d);
        const rawType = String(r.type ?? 'individual').trim().toLowerCase();
        const custType =
          rawType === 'restaurant' || rawType === 'business' || rawType === 'entreprise'
            ? rawType === 'entreprise'
              ? 'business'
              : rawType
            : 'individual';

        db.customers.push({
          id: makeId('cust'),
          depot_id: req.auth!.depot_id,
          name,
          phone: `+225 ${d.slice(0, 2)} ${d.slice(2, 4)} ${d.slice(4, 6)} ${d.slice(6, 8)} ${d.slice(8, 10)}`,
          type: custType,
          address: String(r.address ?? r.adresse ?? '').trim(),
          neighborhood: String(r.neighborhood ?? r.quartier ?? '').trim(),
          credit_limit: Math.max(0, Math.round(Number(r.credit_limit ?? r.plafond ?? 25000) || 25000)),
          balance_due: 0,
          deposits_held: 0,
          is_blocked: false,
          notes: String(r.notes ?? '').trim(),
          is_deleted: false,
          deleted_at: null,
          created_at: now,
          updated_at: now,
        });
        imported += 1;
      }
    }

    writeAuditLog({
      depot_id: req.auth!.depot_id,
      user_email: req.auth!.email,
      action: 'IMPORT_DATA',
      entity,
      entity_id: req.auth!.depot_id,
      before: null,
      after: {imported_count: imported, skipped_count: skipped},
    });
    invalidateDashboardCache(req.auth!.depot_id);
    saveDb();
    res.json({imported_count: imported, skipped_count: skipped, errors: errors.slice(0, 20)});
  } catch (err) {
    next(err);
  }
});

// ---------- AI ASSISTANT (OWNER & MANAGER ONLY) ----------

apiRouter.get('/ai/reports', requireAuth, requirePermission('use_ai_assistant'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const items = db.aiReports.filter((r) => r.depot_id === req.auth!.depot_id && !r.is_deleted);
  res.json({items});
});

apiRouter.post('/ai/report', aiLimiter, requireAuth, requirePermission('use_ai_assistant'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const report = await generateAIReportFn(req.auth!.depot_id, req.auth!.email);
    res.status(201).json(report);
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/ai/ask', aiLimiter, requireAuth, requirePermission('use_ai_assistant'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const answer = await askAssistantFn(
      req.auth!.depot_id,
      req.auth!.email,
      String(req.body?.question || ''),
    );
    res.json(answer);
  } catch (err) {
    next(err);
  }
});

// ---------- NOTIFICATIONS ----------

apiRouter.get('/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const items = db.notifications
    .filter(
      (n) =>
        n.depot_id === req.auth!.depot_id &&
        !n.is_deleted &&
        (n.user_email === req.auth!.email || req.auth!.role === 'owner'),
    )
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  res.json({items});
});

apiRouter.patch('/notifications/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const notif = db.notifications.find(
    (n) => n.id === req.params['id'] && n.depot_id === req.auth!.depot_id && !n.is_deleted,
  );
  if (notif) {
    notif.is_read = true;
    notif.updated_at = new Date().toISOString();
    invalidateDashboardCache(req.auth!.depot_id);
    saveDb();
  }
  res.json({success: true});
});

apiRouter.post('/notifications/read-all', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const now = new Date().toISOString();
  for (const n of db.notifications) {
    if (
      n.depot_id === req.auth!.depot_id &&
      !n.is_deleted &&
      (n.user_email === req.auth!.email || req.auth!.role === 'owner')
    ) {
      n.is_read = true;
      n.updated_at = now;
    }
  }
  invalidateDashboardCache(req.auth!.depot_id);
  saveDb();
  res.json({success: true});
});

// ---------- SETTINGS, MEMBERS & AUDIT LOG ----------

apiRouter.patch('/depot', requireAuth, requirePermission('manage_settings'), (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const depot = db.depots.find((d) => d.id === req.auth!.depot_id && !d.is_deleted);
    if (!depot) throw new ApiHttpError(404, 'DEPOT_NOT_FOUND', 'Dépôt introuvable.');
    const before = {...depot};
    const b = req.body || {};
    if (b.name !== undefined) {
      const cleanName = String(b.name).trim();
      if (cleanName.length < 2) {
        throw new ApiHttpError(400, 'INVALID_DEPOT_NAME', 'Le nom du dépôt doit contenir au moins 2 caractères.');
      }
      depot.name = cleanName;
    }
    if (b.city !== undefined) depot.city = String(b.city).trim();
    if (b.address !== undefined) depot.address = String(b.address).trim();
    if (b.phone !== undefined) depot.phone = String(b.phone).trim();
    if (b.low_stock_default !== undefined) depot.low_stock_default = Math.max(1, Math.round(Number(b.low_stock_default) || 1));
    if (b.cash_variance_threshold !== undefined) depot.cash_variance_threshold = Math.max(0, Math.round(Number(b.cash_variance_threshold) || 0));
    depot.updated_at = new Date().toISOString();

    writeAuditLog({
      depot_id: depot.id,
      user_email: req.auth!.email,
      action: 'UPDATE_DEPOT_SETTINGS',
      entity: 'Depot',
      entity_id: depot.id,
      before,
      after: depot,
    });
    invalidateDashboardCache(depot.id);
    saveDb();
    res.json(depot);
  } catch (err) {
    next(err);
  }
});

// ---------- BACKUPS (OWNER ONLY) ----------

apiRouter.get('/backup/export', requireAuth, requirePermission('manage_settings'), (req: AuthenticatedRequest, res, next) => {
  try {
    const payload = buildDepotBackupFn(req.auth!.depot_id, req.auth!.email);
    res.json(payload);
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/backup/history', requireAuth, requirePermission('manage_settings'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const items = db.backupRecords.filter((b) => b.depot_id === req.auth!.depot_id && !b.is_deleted);
  res.json({items});
});

apiRouter.post('/backup/run-weekly', requireAuth, requirePermission('manage_settings'), (req: AuthenticatedRequest, res, next) => {
  try {
    const record = runWeeklyBackupForDepotFn(req.auth!.depot_id, 'manual', req.auth!.email);
    res.status(201).json(record);
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/members', requireAuth, requirePermission('manage_roles'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const items = db.memberships.filter((m) => m.depot_id === req.auth!.depot_id && !m.is_deleted);
  res.json({items});
});

apiRouter.post('/members/invite', requireAuth, requirePermission('manage_roles'), (req: AuthenticatedRequest, res, next) => {
  try {
    const b = req.body || {};
    const email = String(b.user_email || '').trim().toLowerCase();
    const fullName = String(b.full_name || '').trim();
    const role: Role =
      b.role === 'manager' || b.role === 'cashier' || b.role === 'driver' ? b.role : 'cashier';
    if (!email.includes('@') || fullName.length < 2) {
      throw new ApiHttpError(400, 'INVALID_INVITE', 'Nom complet et adresse e-mail valide requis.');
    }
    const db = getDb();
    const exists = db.memberships.some(
      (m) => m.depot_id === req.auth!.depot_id && !m.is_deleted && m.user_email.toLowerCase() === email,
    );
    if (exists) {
      throw new ApiHttpError(409, 'MEMBER_EXISTS', 'Ce membre fait déjà partie du dépôt.');
    }
    const now = new Date().toISOString();
    const member: Membership = {
      id: makeId('mem'),
      depot_id: req.auth!.depot_id,
      user_email: email,
      full_name: fullName,
      role,
      is_active: true,
      preferred_language: 'fr',
      is_deleted: false,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    };
    db.memberships.push(member);

    writeAuditLog({
      depot_id: req.auth!.depot_id,
      user_email: req.auth!.email,
      action: 'INVITE_MEMBER',
      entity: 'Membership',
      entity_id: member.id,
      before: null,
      after: {email, role},
    });
    saveDb();
    res.status(201).json(member);
  } catch (err) {
    next(err);
  }
});

apiRouter.patch('/members/:id', requireAuth, requirePermission('manage_roles'), (req: AuthenticatedRequest, res, next) => {
  try {
    const db = getDb();
    const member = db.memberships.find(
      (m) => m.id === req.params['id'] && m.depot_id === req.auth!.depot_id && !m.is_deleted,
    );
    if (!member) throw new ApiHttpError(404, 'MEMBER_NOT_FOUND', 'Membre introuvable.');
    if (member.user_email === req.auth!.email && req.body?.is_active === false) {
      throw new ApiHttpError(400, 'CANNOT_DEACTIVATE_SELF', 'Vous ne pouvez pas désactiver votre propre compte.');
    }
    const before = {role: member.role, is_active: member.is_active};
    if (req.body?.role && ['owner', 'manager', 'cashier', 'driver'].includes(req.body.role)) {
      member.role = req.body.role;
    }
    if (req.body?.is_active !== undefined) {
      member.is_active = Boolean(req.body.is_active);
    }
    member.updated_at = new Date().toISOString();

    writeAuditLog({
      depot_id: req.auth!.depot_id,
      user_email: req.auth!.email,
      action: 'UPDATE_MEMBER_ROLE',
      entity: 'Membership',
      entity_id: member.id,
      before,
      after: {role: member.role, is_active: member.is_active},
    });
    saveDb();
    res.json(member);
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/audit-logs', requireAuth, requirePermission('view_audit_log'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const limit = Math.min(500, Math.max(20, Number(req.query['limit']) || 150));
  const entityFilter = String(req.query['entity'] || '').trim();
  const userFilter = String(req.query['user_email'] || '').trim().toLowerCase();
  const q = String(req.query['q'] || '').trim().toLowerCase();

  const filtered = db.auditLogs.filter((a) => {
    if (a.depot_id !== req.auth!.depot_id || a.is_deleted) return false;
    if (entityFilter && a.entity !== entityFilter) return false;
    if (userFilter && a.user_email.toLowerCase() !== userFilter) return false;
    if (q) {
      const hay = `${a.action} ${a.entity} ${a.entity_id} ${a.user_email} ${JSON.stringify(a.after ?? '')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  res.json({items: filtered.slice(0, limit), total: filtered.length});
});

// ---------- OBSERVABILITY, BACKUPS & ANONYMIZED USAGE (SECTION 21) ----------

const telemetryLimiter = rateLimit(120, 60_000);

apiRouter.post('/observability/errors', telemetryLimiter, (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    const session =
      authHeader && authHeader.startsWith('Bearer ')
        ? verifySessionToken(authHeader.slice(7).trim())
        : null;
    const b = req.body || {};
    const severity =
      b.severity === 'fatal' || b.severity === 'warning' ? b.severity : 'error';
    const source = b.source === 'backend' ? 'backend' : 'frontend';
    const entry = recordErrorLogFn({
      depot_id: session?.depot_id,
      source,
      severity,
      error_code: String(b.error_code || 'CLIENT_ERROR'),
      message: String(b.message || 'Erreur applicative'),
      stack: String(b.stack || ''),
      route: String(b.route || '/'),
      actor_email: session?.email ?? null,
      role: session?.role ?? 'anonymous',
      user_agent: String(req.headers['user-agent'] || ''),
    });
    res.status(201).json({
      id: entry.id,
      pii_scrubbed: entry.pii_scrubbed,
      scrubbed_fields_count: entry.scrubbed_fields_count,
      external_tracker_status: entry.external_tracker_status,
      external_event_id: entry.external_event_id,
    });
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/observability/usage', telemetryLimiter, requireAuth, (req: AuthenticatedRequest, res, next) => {
  try {
    const events = Array.isArray(req.body?.events) ? req.body.events : [req.body || {}];
    const result = recordUsageEventsFn(req.auth!.depot_id, req.auth!.role, events);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/observability/health', requireAuth, requirePermission('view_observability'), (req: AuthenticatedRequest, res) => {
  res.json(getSystemHealthFn(req.auth!.depot_id));
});

apiRouter.post('/observability/errors/simulate', requireAuth, requirePermission('view_observability'), (req: AuthenticatedRequest, res, next) => {
  try {
    const rawMsg =
      typeof req.body?.message === 'string' && req.body.message.trim().length > 0
        ? req.body.message.trim()
        : `Erreur de test provoquée par client: ${req.auth!.email}, tél +225 07 12 34 56 78, jeton Bearer sk-test-9876543210abcdef`;
    const severity = req.body?.severity === 'fatal' || req.body?.severity === 'warning' ? req.body.severity : 'error';
    const source = req.body?.source === 'backend' ? 'backend' : 'frontend';
    const entry = recordErrorLogFn({
      depot_id: req.auth!.depot_id,
      source,
      severity,
      error_code: String(req.body?.error_code || 'INTENTIONAL_TEST_ERROR'),
      message: rawMsg,
      stack: `SimulatedError at /system-health (${req.auth!.email} / +225 05 44 19 82 33)`,
      route: '/system-health?token=demo_secret_token',
      actor_email: req.auth!.email,
      role: req.auth!.role,
      user_agent: String(req.headers['user-agent'] || ''),
    });
    res.status(201).json(entry);
  } catch (err) {
    next(err);
  }
});

apiRouter.patch('/observability/errors/:id/resolve', requireAuth, requirePermission('view_observability'), (req: AuthenticatedRequest, res, next) => {
  try {
    const resolved = req.body?.resolved !== false;
    const updated = resolveErrorLogFn(
      req.auth!.depot_id,
      req.auth!.email,
      String(req.params['id']),
      resolved,
    );
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/observability/backups', requireAuth, requirePermission('view_observability'), (req: AuthenticatedRequest, res) => {
  res.json(getBackupsCenterFn(req.auth!.depot_id));
});

apiRouter.post('/observability/backups/run', requireAuth, requirePermission('view_observability'), (req: AuthenticatedRequest, res, next) => {
  try {
    const cadence =
      req.body?.cadence === 'daily' || req.body?.cadence === 'monthly'
        ? req.body.cadence
        : 'weekly';
    const run = createBackupRunFn(req.auth!.depot_id, cadence, 'manual', req.auth!.email);
    res.status(201).json(run);
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/observability/backups/:id/test-restore', requireAuth, requirePermission('view_observability'), (req: AuthenticatedRequest, res, next) => {
  try {
    const simulateFailure = Boolean(req.body?.simulate_failure);
    const updated = runRestoreTestFn(
      req.auth!.depot_id,
      String(req.params['id']),
      simulateFailure,
      req.auth!.email,
    );
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/observability/backups/:id/download', requireAuth, requirePermission('view_observability'), (req: AuthenticatedRequest, res, next) => {
  try {
    const payload = getBackupRunDownloadPayloadFn(req.auth!.depot_id, String(req.params['id']));
    res.json(payload);
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/observability/usage', requireAuth, requirePermission('view_observability'), (req: AuthenticatedRequest, res) => {
  const days = req.query['days'] === '30' ? 30 : 7;
  res.json(getUsageSummaryFn(req.auth!.depot_id, days));
});

// ---------- FORECASTS & SUGGESTED SUPPLIER ORDERS (SECTION 19) ----------

apiRouter.get('/forecasts', requireAuth, requirePermission('manage_restocks'), (req: AuthenticatedRequest, res) => {
  res.json(getForecastOverviewFn(req.auth!.depot_id));
});

apiRouter.post('/forecasts/recompute', requireAuth, requirePermission('manage_restocks'), (req: AuthenticatedRequest, res, next) => {
  try {
    res.json(computeStockForecastFn(req.auth!.depot_id, 'manual', req.auth!.email));
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/forecasts/orders', requireAuth, requirePermission('manage_restocks'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const items = db.supplierOrderDrafts
    .filter((o) => o.depot_id === req.auth!.depot_id && !o.is_deleted)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  res.json({items});
});

apiRouter.post('/forecasts/orders/generate', aiLimiter, requireAuth, requirePermission('manage_restocks'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const draft = await createSupplierOrderDraftFn(
      req.auth!.depot_id,
      req.auth!.email,
      {
        supplier_id: String(req.body?.supplier_id || ''),
        items: Array.isArray(req.body?.items) ? req.body.items : [],
      },
    );
    res.status(201).json(draft);
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/forecasts/orders/:id/send', requireAuth, requirePermission('manage_restocks'), (req: AuthenticatedRequest, res, next) => {
  try {
    const updated = approveAndSendSupplierOrderFn(
      req.auth!.depot_id,
      String(req.params['id']),
      req.auth!.email,
      {
        ai_message: req.body?.ai_message,
        sent_channel: req.body?.sent_channel,
      },
    );
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/forecasts/orders/:id/convert-restock', requireAuth, requirePermission('manage_restocks'), (req: AuthenticatedRequest, res, next) => {
  try {
    const paidAmount =
      req.body?.paid_amount !== undefined ? Number(req.body.paid_amount) : undefined;
    const result = convertOrderDraftToRestockFn(
      req.auth!.depot_id,
      String(req.params['id']),
      req.auth!.email,
      paidAmount,
    );
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});
