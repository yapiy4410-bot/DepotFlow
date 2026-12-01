import {
  computeDriverCommission,
  computeExpectedCash,
  computeNetProfit,
  computePaymentStatus,
  computeSaleTotals,
  computeWeightedAverageCost,
} from '../app/core/domain/calculations';
import {formatFCFA, getAbidjanDateKey} from '../app/core/domain/format';
import {
  AppNotification,
  BackupRecord,
  CashSession,
  Customer,
  DashboardStats,
  Delivery,
  DeliveryStatus,
  DepositRecord,
  ExpenseCategory,
  MobileProvider,
  Payment,
  PaymentMethod,
  Product,
  Restock,
  Role,
  Sale,
  SaleChannel,
  SaleItem,
  StockMovementType,
  StockState,
} from '../app/core/domain/models';
import {hasPermission} from '../app/core/domain/permissions';
import {ApiHttpError, writeAuditLog} from './auth';
import {
  getCachedDashboard,
  getDb,
  invalidateDashboardCache,
  saveDb,
  setCachedDashboard,
} from './db';

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function sanitizeProductForRole(product: Product, role: Role): Product {
  if (hasPermission(role, 'view_costs_profits')) {
    return product;
  }
  return {
    ...product,
    cost_price: 0,
  };
}

export function sanitizeSaleForRole(sale: Sale, role: Role): Sale {
  if (hasPermission(role, 'view_costs_profits')) {
    return sale;
  }
  return {
    ...sale,
    cogs: 0,
    gross_margin: 0,
    items: sale.items?.map((i) => ({...i, unit_cost: 0})),
  };
}

export function checkLowStockFn(depotId: string): AppNotification[] {
  const db = getDb();
  const depot = db.depots.find((d) => d.id === depotId && !d.is_deleted);
  if (!depot) return [];

  const activeProducts = db.products.filter(
    (p) => p.depot_id === depotId && !p.is_deleted && p.is_active,
  );
  const managers = db.memberships.filter(
    (m) =>
      m.depot_id === depotId &&
      !m.is_deleted &&
      m.is_active &&
      (m.role === 'owner' || m.role === 'manager'),
  );

  const created: AppNotification[] = [];
  const now = new Date().toISOString();
  const todayKey = getAbidjanDateKey();

  for (const prod of activeProducts) {
    const threshold = prod.low_stock_threshold ?? depot.low_stock_default;
    if (prod.qty_full <= threshold) {
      const notifType = prod.qty_full === 0 ? 'out_of_stock' : 'low_stock';
      const title =
        prod.qty_full === 0
          ? `Rupture de stock : ${prod.name}`
          : `Stock faible : ${prod.name}`;

      for (const m of managers) {
        const alreadyToday = db.notifications.some(
          (n) =>
            !n.is_deleted &&
            n.depot_id === depotId &&
            n.user_email === m.user_email &&
            n.type === notifType &&
            n.title === title &&
            getAbidjanDateKey(n.created_at) === todayKey,
        );
        if (!alreadyToday) {
          const notif: AppNotification = {
            id: makeId('notif'),
            depot_id: depotId,
            user_email: m.user_email,
            type: notifType,
            title,
            message:
              prod.qty_full === 0
                ? `Stock à 0 pour ${prod.name}. Commande fournisseur urgente recommandée.`
                : `Il reste ${prod.qty_full} unité(s) pleine(s) (seuil : ${threshold}).`,
            link: '/stock',
            is_read: false,
            is_deleted: false,
            deleted_at: null,
            created_at: now,
            updated_at: now,
          };
          db.notifications.unshift(notif);
          created.push(notif);
        }
      }
    }
  }

  if (created.length > 0) {
    saveDb();
  }
  return created;
}

export function runScheduledAlertsAllDepotsFn(): {depots_checked: number; alerts_created: number} {
  const db = getDb();
  let depotsChecked = 0;
  let alertsCreated = 0;
  for (const depot of db.depots) {
    if (depot.is_deleted) continue;
    depotsChecked += 1;
    const created = checkLowStockFn(depot.id);
    alertsCreated += created.length;
  }
  return {depots_checked: depotsChecked, alerts_created: alertsCreated};
}

export interface CreateSalePayload {
  client_uuid: string;
  customer_id?: string | null;
  channel: SaleChannel;
  items: {product_id: string; quantity: number; empties_returned: number}[];
  discount: number;
  paid_amount: number;
  payment_method: PaymentMethod;
  mobile_provider?: MobileProvider | null;
  payment_reference?: string;
  delivery_address?: string;
  delivery_fee?: number;
  driver_id?: string | null;
  delivery_notes?: string;
}

export function createSaleFn(
  depotId: string,
  userEmail: string,
  userRole: Role,
  payload: CreateSalePayload,
): {sale: Sale; warning?: string} {
  const db = getDb();
  const now = new Date().toISOString();

  if (!payload.client_uuid || typeof payload.client_uuid !== 'string') {
    throw new ApiHttpError(400, 'INVALID_CLIENT_UUID', 'Identifiant unique de vente manquant.');
  }

  // Idempotency check (anti-double clic / offline sync duplicate protection)
  const existing = db.sales.find(
    (s) => s.depot_id === depotId && !s.is_deleted && s.client_uuid === payload.client_uuid,
  );
  if (existing) {
    const items = db.saleItems.filter((si) => si.sale_id === existing.id && !si.is_deleted);
    return {sale: sanitizeSaleForRole({...existing, items}, userRole)};
  }

  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    throw new ApiHttpError(400, 'EMPTY_BASKET', 'Ajoutez au moins un produit avant de valider.');
  }

  const depotProducts = new Map(
    db.products
      .filter((p) => p.depot_id === depotId && !p.is_deleted && p.is_active)
      .map((p) => [p.id, p]),
  );

  // Merge duplicate product lines safely
  const mergedMap = new Map<string, {product_id: string; quantity: number; empties_returned: number}>();
  for (const item of payload.items) {
    const qty = Math.round(Number(item.quantity) || 0);
    const emp = Math.round(Number(item.empties_returned) || 0);
    if (qty <= 0) {
      throw new ApiHttpError(400, 'INVALID_QUANTITY', 'Chaque quantité doit être supérieure à 0.');
    }
    if (emp < 0) {
      throw new ApiHttpError(400, 'INVALID_EMPTIES', 'Le nombre de vides rendues ne peut pas être négatif.');
    }
    const prev = mergedMap.get(item.product_id);
    if (prev) {
      prev.quantity += qty;
      prev.empties_returned += emp;
    } else {
      mergedMap.set(item.product_id, {
        product_id: item.product_id,
        quantity: qty,
        empties_returned: emp,
      });
    }
  }
  const mergedItems = Array.from(mergedMap.values());

  // Validate stock >= 0 and empties_returned <= quantity before any mutation (all-or-nothing)
  for (const item of mergedItems) {
    const prod = depotProducts.get(item.product_id);
    if (!prod) {
      throw new ApiHttpError(404, 'PRODUCT_NOT_FOUND', 'Un produit sélectionné est introuvable.');
    }
    if (prod.is_returnable && item.empties_returned > item.quantity) {
      throw new ApiHttpError(
        400,
        'INVALID_EMPTIES',
        `Les vides rendues pour ${prod.name} (${item.empties_returned}) ne peuvent pas dépasser la quantité vendue (${item.quantity}).`,
      );
    }
    if (prod.qty_full < item.quantity) {
      throw new ApiHttpError(
        409,
        'INSUFFICIENT_STOCK',
        `Stock insuffisant pour ${prod.name} (disponible : ${prod.qty_full}, demandé : ${item.quantity}).`,
      );
    }
  }

  let totals;
  try {
    totals = computeSaleTotals(mergedItems, payload.discount || 0, depotProducts);
  } catch (err) {
    throw new ApiHttpError(
      400,
      'CALCULATION_ERROR',
      err instanceof Error ? err.message : 'Erreur de calcul de la vente.',
    );
  }

  // Discount > 10% requires manager or owner
  if (totals.discount_percent > 10 && !hasPermission(userRole, 'apply_high_discount')) {
    throw new ApiHttpError(
      403,
      'DISCOUNT_LIMIT_EXCEEDED',
      'Une remise supérieure à 10 % nécessite l\'autorisation du gérant ou du propriétaire.',
    );
  }

  const paidAmount = Math.min(totals.total_due, Math.max(0, Math.round(Number(payload.paid_amount) || 0)));
  const paymentStatus = computePaymentStatus(paidAmount, totals.total_due);
  const debtToAdd = Math.max(0, totals.total_due - paidAmount);

  let customer: Customer | undefined;
  if (payload.customer_id) {
    customer = db.customers.find(
      (c) => c.id === payload.customer_id && c.depot_id === depotId && !c.is_deleted,
    );
    if (!customer) {
      throw new ApiHttpError(404, 'CUSTOMER_NOT_FOUND', 'Client introuvable.');
    }
  }

  if ((paymentStatus === 'partial' || paymentStatus === 'unpaid') && !customer) {
    throw new ApiHttpError(
      400,
      'CUSTOMER_REQUIRED_FOR_CREDIT',
      'Un client identifié est obligatoire pour toute vente partielle ou à crédit.',
    );
  }

  let warning: string | undefined;
  if (customer) {
    if (debtToAdd > 0 && customer.is_blocked) {
      throw new ApiHttpError(
        403,
        'CUSTOMER_BLOCKED',
        `Le crédit est bloqué pour ${customer.name}. Encaissez la totalité ou régularisez son compte.`,
      );
    }
    if (debtToAdd > 0 && customer.credit_limit > 0 && customer.balance_due + debtToAdd > customer.credit_limit) {
      warning = `Attention : le solde de ${customer.name} (${formatFCFA(customer.balance_due + debtToAdd)}) dépasse son plafond de crédit (${formatFCFA(customer.credit_limit)}).`;
    }
  }

  // Sequential sale number
  const currentCounter = (db.saleCounters[depotId] ?? 0) + 1;
  db.saleCounters[depotId] = currentCounter;
  const year = new Date().getFullYear();
  const saleNumber = `V-${year}-${String(currentCounter).padStart(5, '0')}`;
  const saleId = makeId('sale');
  const openSession = db.cashSessions.find(
    (cs) => cs.depot_id === depotId && !cs.is_deleted && cs.status === 'open',
  );

  // Commit atomic mutations
  const sale: Sale = {
    id: saleId,
    depot_id: depotId,
    number: saleNumber,
    client_uuid: payload.client_uuid,
    date: now,
    customer_id: customer?.id ?? null,
    customer_name: customer?.name ?? 'Client comptoir',
    channel: payload.channel || 'counter',
    subtotal: totals.subtotal,
    discount: totals.discount,
    deposit_total: totals.deposit_total,
    total_due: totals.total_due,
    paid_amount: paidAmount,
    payment_status: paymentStatus,
    cogs: totals.cogs,
    gross_margin: totals.gross_margin,
    status: 'completed',
    cancel_reason: null,
    cashier_email: userEmail,
    cash_session_id: openSession?.id ?? null,
    is_deleted: false,
    deleted_at: null,
    created_at: now,
    updated_at: now,
  };
  db.sales.unshift(sale);

  const createdItems: SaleItem[] = [];
  for (const item of totals.items) {
    const prod = depotProducts.get(item.product_id)!;
    // Update stock from movement
    prod.qty_full -= item.quantity;
    if (prod.is_returnable && item.empties_returned > 0) {
      prod.qty_empty += item.empties_returned;
    }
    prod.updated_at = now;

    db.stockMovements.unshift({
      id: makeId('sm'),
      depot_id: depotId,
      product_id: prod.id,
      product_name: prod.name,
      type: 'sale_out',
      state: 'full',
      quantity: -item.quantity,
      unit_cost: prod.cost_price,
      reference_type: 'Sale',
      reference_id: saleId,
      reason: `Vente ${saleNumber}`,
      performed_by: userEmail,
      date: now,
      is_deleted: false,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    });

    if (prod.is_returnable && item.empties_returned > 0) {
      db.stockMovements.unshift({
        id: makeId('sm'),
        depot_id: depotId,
        product_id: prod.id,
        product_name: prod.name,
        type: 'empty_in',
        state: 'empty',
        quantity: item.empties_returned,
        unit_cost: 0,
        reference_type: 'Sale',
        reference_id: saleId,
        reason: `Retour vide vente ${saleNumber}`,
        performed_by: userEmail,
        date: now,
        is_deleted: false,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      });
    }

    const si: SaleItem = {
      id: makeId('si'),
      depot_id: depotId,
      sale_id: saleId,
      product_id: item.product_id,
      product_name: item.product_name,
      quantity: item.quantity,
      unit_price: item.unit_price,
      unit_cost: item.unit_cost,
      empties_returned: item.empties_returned,
      deposits_charged: item.deposits_charged,
      line_total: item.line_total,
      is_deleted: false,
      deleted_at: null,
    };
    db.saleItems.push(si);
    createdItems.push(si);

    if (item.deposits_charged > 0) {
      const unreturnedQty = item.quantity - item.empties_returned;
      const dep: DepositRecord = {
        id: makeId('dep'),
        depot_id: depotId,
        customer_id: customer?.id ?? null,
        customer_name: customer?.name ?? 'Client comptoir',
        product_id: prod.id,
        product_name: prod.name,
        quantity: unreturnedQty,
        amount: item.deposits_charged,
        status: 'held',
        sale_id: saleId,
        returned_at: null,
        is_deleted: false,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      };
      db.depositRecords.unshift(dep);
    }
  }

  if (customer) {
    customer.balance_due += debtToAdd;
    customer.deposits_held += totals.deposit_total;
    customer.updated_at = now;

    if (customer.credit_limit > 0 && customer.balance_due > customer.credit_limit) {
      const managers = db.memberships.filter(
        (m) => m.depot_id === depotId && !m.is_deleted && m.is_active && (m.role === 'owner' || m.role === 'manager'),
      );
      for (const m of managers) {
        db.notifications.unshift({
          id: makeId('notif'),
          depot_id: depotId,
          user_email: m.user_email,
          type: 'debt_limit',
          title: `Plafond dépassé : ${customer.name}`,
          message: `Solde dû : ${formatFCFA(customer.balance_due)} (plafond : ${formatFCFA(customer.credit_limit)}).`,
          link: '/customers',
          is_read: false,
          is_deleted: false,
          deleted_at: null,
          created_at: now,
          updated_at: now,
        });
      }
    }
  }

  if (paidAmount > 0) {
    const payment: Payment = {
      id: makeId('pay'),
      depot_id: depotId,
      sale_id: saleId,
      customer_id: customer?.id ?? null,
      amount: paidAmount,
      method: payload.payment_method || 'cash',
      mobile_provider:
        payload.payment_method === 'mobile_money' ? (payload.mobile_provider ?? 'orange') : null,
      reference: payload.payment_reference?.trim() ?? '',
      type: 'sale_payment',
      received_by: userEmail,
      date: now,
      is_deleted: false,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    };
    db.payments.unshift(payment);

    if (openSession && payment.method === 'cash') {
      openSession.expected_cash += paidAmount;
      openSession.updated_at = now;
    }
  }

  if (payload.channel === 'delivery') {
    const driver = payload.driver_id
      ? db.drivers.find((d) => d.id === payload.driver_id && d.depot_id === depotId && !d.is_deleted)
      : undefined;
    const fee = Math.max(0, Math.round(Number(payload.delivery_fee) || 500));
    const delivery: Delivery = {
      id: makeId('del'),
      depot_id: depotId,
      sale_id: saleId,
      sale_number: saleNumber,
      sale_total: totals.total_due,
      sale_paid: paidAmount,
      customer_id: customer?.id ?? null,
      customer_name: customer?.name ?? 'Client livraison',
      customer_phone: customer?.phone ?? '',
      driver_id: driver?.id ?? null,
      driver_name: driver?.name,
      address:
        payload.delivery_address?.trim() ||
        (customer ? `${customer.address}, ${customer.neighborhood}` : 'Abengourou'),
      status: driver ? 'assigned' : 'pending',
      fee,
      driver_commission: 0,
      assigned_at: driver ? now : null,
      delivered_at: null,
      failure_reason: null,
      cash_collected: 0,
      notes: payload.delivery_notes?.trim() ?? '',
      is_deleted: false,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    };
    db.deliveries.unshift(delivery);
  }

  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'CREATE_SALE',
    entity: 'Sale',
    entity_id: saleId,
    before: null,
    after: {
      number: saleNumber,
      total_due: totals.total_due,
      paid_amount: paidAmount,
      discount: totals.discount,
      channel: sale.channel,
    },
  });

  checkLowStockFn(depotId);
  invalidateDashboardCache(depotId);
  saveDb();

  return {
    sale: sanitizeSaleForRole({...sale, items: createdItems}, userRole),
    warning,
  };
}

export function cancelSaleFn(
  depotId: string,
  userEmail: string,
  userRole: Role,
  saleId: string,
  reason: string,
): Sale {
  if (!hasPermission(userRole, 'cancel_sale')) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Seul le gérant ou le propriétaire peut annuler une vente.',
    );
  }
  const cleanReason = (reason || '').trim();
  if (cleanReason.length < 3) {
    throw new ApiHttpError(
      400,
      'CANCEL_REASON_REQUIRED',
      'Un motif d\'annulation explicite est obligatoire.',
    );
  }

  const db = getDb();
  const sale = db.sales.find((s) => s.id === saleId && s.depot_id === depotId && !s.is_deleted);
  if (!sale) {
    throw new ApiHttpError(404, 'SALE_NOT_FOUND', 'Vente introuvable.');
  }
  if (sale.status === 'cancelled') {
    throw new ApiHttpError(409, 'ALREADY_CANCELLED', 'Cette vente est déjà annulée.');
  }

  const now = new Date().toISOString();
  const items = db.saleItems.filter((si) => si.sale_id === sale.id && !si.is_deleted);

  // Reverse stock movements
  for (const item of items) {
    const prod = db.products.find((p) => p.id === item.product_id && p.depot_id === depotId);
    if (prod) {
      prod.qty_full += item.quantity;
      if (prod.is_returnable && item.empties_returned > 0) {
        prod.qty_empty = Math.max(0, prod.qty_empty - item.empties_returned);
      }
      prod.updated_at = now;

      db.stockMovements.unshift({
        id: makeId('sm'),
        depot_id: depotId,
        product_id: prod.id,
        product_name: prod.name,
        type: 'cancel_reversal',
        state: 'full',
        quantity: item.quantity,
        unit_cost: item.unit_cost,
        reference_type: 'Sale',
        reference_id: sale.id,
        reason: `Annulation ${sale.number} : ${cleanReason}`,
        performed_by: userEmail,
        date: now,
        is_deleted: false,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      });

      if (prod.is_returnable && item.empties_returned > 0) {
        db.stockMovements.unshift({
          id: makeId('sm'),
          depot_id: depotId,
          product_id: prod.id,
          product_name: prod.name,
          type: 'empty_out',
          state: 'empty',
          quantity: -item.empties_returned,
          unit_cost: 0,
          reference_type: 'Sale',
          reference_id: sale.id,
          reason: `Annulation retour vide ${sale.number}`,
          performed_by: userEmail,
          date: now,
          is_deleted: false,
          deleted_at: null,
          created_at: now,
          updated_at: now,
        });
      }
    }
  }

  // Mark held deposit records from this sale as refunded/cancelled and calculate held portion
  let heldDepositAmount = 0;
  for (const dep of db.depositRecords) {
    if (dep.sale_id === sale.id && !dep.is_deleted && dep.status === 'held') {
      heldDepositAmount += dep.amount;
      dep.status = 'refunded';
      dep.returned_at = now;
      dep.updated_at = now;
    }
  }

  // Reverse customer debt & only still-held deposits
  const unpaidPortion = Math.max(0, sale.total_due - sale.paid_amount);
  if (sale.customer_id) {
    const cust = db.customers.find((c) => c.id === sale.customer_id && c.depot_id === depotId);
    if (cust) {
      cust.balance_due = Math.max(0, cust.balance_due - unpaidPortion);
      cust.deposits_held = Math.max(0, cust.deposits_held - heldDepositAmount);
      cust.updated_at = now;
    }
  }

  // Cancel linked delivery if not yet delivered
  const delivery = db.deliveries.find((d) => d.sale_id === sale.id && !d.is_deleted);
  if (delivery && delivery.status !== 'delivered') {
    delivery.status = 'cancelled';
    delivery.updated_at = now;
  }

  // Soft-delete sale payments and adjust open cash session if cash was received in that session
  let cashPaid = 0;
  for (const p of db.payments) {
    if (p.sale_id === sale.id && p.type === 'sale_payment' && !p.is_deleted) {
      if (p.method === 'cash') {
        cashPaid += p.amount;
      }
      p.is_deleted = true;
      p.deleted_at = now;
      p.updated_at = now;
    }
  }
  const openSession = db.cashSessions.find(
    (cs) => cs.depot_id === depotId && !cs.is_deleted && cs.status === 'open',
  );
  if (openSession && sale.cash_session_id === openSession.id && cashPaid > 0) {
    openSession.expected_cash = Math.max(0, openSession.expected_cash - cashPaid);
    openSession.updated_at = now;
  }

  const beforeState = {status: sale.status, total_due: sale.total_due};
  sale.status = 'cancelled';
  sale.cancel_reason = cleanReason;
  sale.updated_at = now;

  // Notify owner
  const depot = db.depots.find((d) => d.id === depotId);
  if (depot) {
    db.notifications.unshift({
      id: makeId('notif'),
      depot_id: depotId,
      user_email: depot.owner_email,
      type: 'sale_cancelled',
      title: `Vente annulée : ${sale.number}`,
      message: `${sale.number} (${formatFCFA(sale.total_due)}) annulée par ${userEmail}. Motif : ${cleanReason}`,
      link: '/sales',
      is_read: false,
      is_deleted: false,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    });
  }

  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'CANCEL_SALE',
    entity: 'Sale',
    entity_id: sale.id,
    before: beforeState,
    after: {status: 'cancelled', cancel_reason: cleanReason},
  });

  invalidateDashboardCache(depotId);
  saveDb();
  return sanitizeSaleForRole({...sale, items}, userRole);
}

export function recordDebtPaymentFn(
  depotId: string,
  userEmail: string,
  customerId: string,
  amountInput: number,
  method: PaymentMethod,
  mobileProvider: MobileProvider | null,
  reference: string,
): {customer: Customer; payment: Payment; settled_sales: string[]} {
  const db = getDb();
  const customer = db.customers.find(
    (c) => c.id === customerId && c.depot_id === depotId && !c.is_deleted,
  );
  if (!customer) {
    throw new ApiHttpError(404, 'CUSTOMER_NOT_FOUND', 'Client introuvable.');
  }
  const amount = Math.round(Number(amountInput) || 0);
  if (amount <= 0) {
    throw new ApiHttpError(400, 'INVALID_AMOUNT', 'Le montant encaissé doit être positif.');
  }
  if (customer.balance_due <= 0) {
    throw new ApiHttpError(409, 'NO_DEBT', 'Ce client n\'a aucune dette en cours.');
  }

  const effectiveAmount = Math.min(amount, customer.balance_due);
  const now = new Date().toISOString();

  // Settle oldest unpaid/partial sales in chronological order
  const openSales = db.sales
    .filter(
      (s) =>
        s.depot_id === depotId &&
        !s.is_deleted &&
        s.status === 'completed' &&
        s.customer_id === customer.id &&
        s.paid_amount < s.total_due,
    )
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  let remaining = effectiveAmount;
  const settledSales: string[] = [];
  for (const s of openSales) {
    if (remaining <= 0) break;
    const dueOnSale = s.total_due - s.paid_amount;
    const apply = Math.min(remaining, dueOnSale);
    s.paid_amount += apply;
    s.payment_status = computePaymentStatus(s.paid_amount, s.total_due);
    s.updated_at = now;
    remaining -= apply;
    settledSales.push(s.number);
  }

  const beforeBalance = customer.balance_due;
  customer.balance_due = Math.max(0, customer.balance_due - effectiveAmount);
  customer.updated_at = now;

  const payment: Payment = {
    id: makeId('pay'),
    depot_id: depotId,
    sale_id: null,
    customer_id: customer.id,
    amount: effectiveAmount,
    method: method || 'cash',
    mobile_provider: method === 'mobile_money' ? (mobileProvider ?? 'orange') : null,
    reference: reference?.trim() ?? '',
    type: 'debt_payment',
    received_by: userEmail,
    date: now,
    is_deleted: false,
    deleted_at: null,
    created_at: now,
    updated_at: now,
  };
  db.payments.unshift(payment);

  const openSession = db.cashSessions.find(
    (cs) => cs.depot_id === depotId && !cs.is_deleted && cs.status === 'open',
  );
  if (openSession && payment.method === 'cash') {
    openSession.expected_cash += effectiveAmount;
    openSession.updated_at = now;
  }

  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'RECORD_DEBT_PAYMENT',
    entity: 'Customer',
    entity_id: customer.id,
    before: {balance_due: beforeBalance},
    after: {balance_due: customer.balance_due, paid: effectiveAmount, settled_sales: settledSales},
  });

  invalidateDashboardCache(depotId);
  saveDb();
  return {customer, payment, settled_sales: settledSales};
}

export function refundDepositFn(
  depotId: string,
  userEmail: string,
  depositId: string,
  mode: 'refund_cash' | 'return_only' | 'deduct_debt',
): DepositRecord {
  const db = getDb();
  const dep = db.depositRecords.find(
    (d) => d.id === depositId && d.depot_id === depotId && !d.is_deleted,
  );
  if (!dep) {
    throw new ApiHttpError(404, 'DEPOSIT_NOT_FOUND', 'Consigne introuvable.');
  }
  if (dep.status !== 'held') {
    throw new ApiHttpError(409, 'DEPOSIT_ALREADY_CLOSED', 'Cette consigne a déjà été traitée.');
  }

  if (mode === 'deduct_debt') {
    if (!dep.customer_id) {
      throw new ApiHttpError(
        400,
        'CUSTOMER_REQUIRED',
        'Impossible de déduire de la dette pour un client comptoir anonyme.',
      );
    }
    const custCheck = db.customers.find(
      (c) => c.id === dep.customer_id && c.depot_id === depotId && !c.is_deleted,
    );
    if (!custCheck || custCheck.balance_due <= 0) {
      throw new ApiHttpError(409, 'NO_DEBT', 'Ce client n\'a aucune dette en cours à déduire.');
    }
  }

  const now = new Date().toISOString();
  const prod = db.products.find((p) => p.id === dep.product_id && p.depot_id === depotId);
  if (prod) {
    prod.qty_empty += dep.quantity;
    prod.updated_at = now;
    db.stockMovements.unshift({
      id: makeId('sm'),
      depot_id: depotId,
      product_id: prod.id,
      product_name: prod.name,
      type: 'empty_in',
      state: 'empty',
      quantity: dep.quantity,
      unit_cost: 0,
      reference_type: 'DepositRecord',
      reference_id: dep.id,
      reason: 'Retour bouteille consignée',
      performed_by: userEmail,
      date: now,
      is_deleted: false,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    });
  }

  let cashOutAmount = mode === 'refund_cash' ? dep.amount : 0;

  if (dep.customer_id) {
    const cust = db.customers.find((c) => c.id === dep.customer_id && c.depot_id === depotId);
    if (cust) {
      cust.deposits_held = Math.max(0, cust.deposits_held - dep.amount);
      if (mode === 'deduct_debt' && cust.balance_due > 0) {
        const deduct = Math.min(cust.balance_due, dep.amount);
        cust.balance_due -= deduct;
        cashOutAmount = Math.max(0, dep.amount - deduct);

        // Settle oldest open unpaid/partial sales in chronological order
        const openSales = db.sales
          .filter(
            (s) =>
              s.depot_id === depotId &&
              !s.is_deleted &&
              s.status === 'completed' &&
              s.customer_id === cust.id &&
              s.paid_amount < s.total_due,
          )
          .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

        let remaining = deduct;
        for (const s of openSales) {
          if (remaining <= 0) break;
          const dueOnSale = s.total_due - s.paid_amount;
          const apply = Math.min(remaining, dueOnSale);
          s.paid_amount += apply;
          s.payment_status = computePaymentStatus(s.paid_amount, s.total_due);
          s.updated_at = now;
          remaining -= apply;
        }
      }
      cust.updated_at = now;
    }
  }

  if (cashOutAmount > 0) {
    db.payments.unshift({
      id: makeId('pay'),
      depot_id: depotId,
      sale_id: dep.sale_id,
      customer_id: dep.customer_id,
      amount: cashOutAmount,
      method: 'cash',
      mobile_provider: null,
      reference: mode === 'deduct_debt' ? 'Reliquat consigne après déduction dette' : '',
      type: 'deposit_refund',
      received_by: userEmail,
      date: now,
      is_deleted: false,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    });

    const openSession = db.cashSessions.find(
      (cs) => cs.depot_id === depotId && !cs.is_deleted && cs.status === 'open',
    );
    if (openSession) {
      openSession.expected_cash = Math.max(0, openSession.expected_cash - cashOutAmount);
      openSession.updated_at = now;
    }
  }

  dep.status = mode === 'return_only' ? 'returned' : 'refunded';
  dep.returned_at = now;
  dep.updated_at = now;

  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'REFUND_DEPOSIT',
    entity: 'DepositRecord',
    entity_id: dep.id,
    before: {status: 'held'},
    after: {status: dep.status, mode, amount: dep.amount},
  });

  invalidateDashboardCache(depotId);
  saveDb();
  return dep;
}

export function adjustStockFn(
  depotId: string,
  userEmail: string,
  payload: {
    product_id: string;
    state: StockState;
    delta: number;
    type: StockMovementType;
    reason: string;
  },
): Product {
  const db = getDb();
  const prod = db.products.find(
    (p) => p.id === payload.product_id && p.depot_id === depotId && !p.is_deleted,
  );
  if (!prod) {
    throw new ApiHttpError(404, 'PRODUCT_NOT_FOUND', 'Produit introuvable.');
  }
  const delta = Math.round(Number(payload.delta) || 0);
  if (delta === 0) {
    throw new ApiHttpError(400, 'INVALID_DELTA', 'La variation de stock ne peut pas être 0.');
  }
  const reason = (payload.reason || '').trim();
  if (reason.length < 3) {
    throw new ApiHttpError(400, 'REASON_REQUIRED', 'Un motif d\'ajustement est obligatoire.');
  }

  const now = new Date().toISOString();
  const before = {qty_full: prod.qty_full, qty_empty: prod.qty_empty};

  if (payload.state === 'full') {
    if (prod.qty_full + delta < 0) {
      throw new ApiHttpError(
        409,
        'NEGATIVE_STOCK_FORBIDDEN',
        `Stock plein insuffisant (actuel : ${prod.qty_full}). Le stock ne peut pas être négatif.`,
      );
    }
    prod.qty_full += delta;
  } else {
    if (prod.qty_empty + delta < 0) {
      throw new ApiHttpError(
        409,
        'NEGATIVE_STOCK_FORBIDDEN',
        `Stock vide insuffisant (actuel : ${prod.qty_empty}).`,
      );
    }
    prod.qty_empty += delta;
  }
  prod.updated_at = now;

  db.stockMovements.unshift({
    id: makeId('sm'),
    depot_id: depotId,
    product_id: prod.id,
    product_name: prod.name,
    type: payload.type || 'adjustment',
    state: payload.state,
    quantity: delta,
    unit_cost: prod.cost_price,
    reference_type: 'ManualAdjustment',
    reference_id: prod.id,
    reason,
    performed_by: userEmail,
    date: now,
    is_deleted: false,
    deleted_at: null,
    created_at: now,
    updated_at: now,
  });

  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'ADJUST_STOCK',
    entity: 'Product',
    entity_id: prod.id,
    before,
    after: {qty_full: prod.qty_full, qty_empty: prod.qty_empty, reason},
  });

  checkLowStockFn(depotId);
  invalidateDashboardCache(depotId);
  saveDb();
  return prod;
}

export function runInventoryFn(
  depotId: string,
  userEmail: string,
  counts: {product_id: string; counted_full: number; counted_empty: number}[],
): {adjusted_count: number} {
  const db = getDb();
  let adjustedCount = 0;
  const now = new Date().toISOString();

  for (const row of counts) {
    const prod = db.products.find(
      (p) => p.id === row.product_id && p.depot_id === depotId && !p.is_deleted,
    );
    if (!prod) continue;
    const countedFull = Math.max(0, Math.round(Number(row.counted_full) || 0));
    const countedEmpty = prod.is_returnable
      ? Math.max(0, Math.round(Number(row.counted_empty) || 0))
      : 0;

    const diffFull = countedFull - prod.qty_full;
    const diffEmpty = countedEmpty - prod.qty_empty;

    if (diffFull !== 0) {
      prod.qty_full = countedFull;
      db.stockMovements.unshift({
        id: makeId('sm'),
        depot_id: depotId,
        product_id: prod.id,
        product_name: prod.name,
        type: diffFull < 0 ? 'loss' : 'adjustment',
        state: 'full',
        quantity: diffFull,
        unit_cost: prod.cost_price,
        reference_type: 'Inventory',
        reference_id: `inv-${getAbidjanDateKey()}`,
        reason: 'Inventaire physique guidé (pleins)',
        performed_by: userEmail,
        date: now,
        is_deleted: false,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      });
      adjustedCount += 1;
    }

    if (diffEmpty !== 0) {
      prod.qty_empty = countedEmpty;
      db.stockMovements.unshift({
        id: makeId('sm'),
        depot_id: depotId,
        product_id: prod.id,
        product_name: prod.name,
        type: diffEmpty < 0 ? 'loss' : 'adjustment',
        state: 'empty',
        quantity: diffEmpty,
        unit_cost: 0,
        reference_type: 'Inventory',
        reference_id: `inv-${getAbidjanDateKey()}`,
        reason: 'Inventaire physique guidé (vides)',
        performed_by: userEmail,
        date: now,
        is_deleted: false,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      });
      adjustedCount += 1;
    }
    prod.updated_at = now;
  }

  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'GUIDED_INVENTORY',
    entity: 'Product',
    entity_id: depotId,
    before: null,
    after: {adjusted_movements: adjustedCount},
  });

  checkLowStockFn(depotId);
  invalidateDashboardCache(depotId);
  saveDb();
  return {adjusted_count: adjustedCount};
}

export function receiveRestockFn(
  depotId: string,
  userEmail: string,
  payload: {
    supplier_id: string;
    paid_amount: number;
    items: {
      product_id: string;
      qty_full_received: number;
      qty_empty_sent: number;
      unit_cost: number;
    }[];
  },
): Restock {
  const db = getDb();
  const supplier = db.suppliers.find(
    (s) => s.id === payload.supplier_id && s.depot_id === depotId && !s.is_deleted,
  );
  if (!supplier) {
    throw new ApiHttpError(404, 'SUPPLIER_NOT_FOUND', 'Fournisseur introuvable.');
  }
  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    throw new ApiHttpError(400, 'EMPTY_RESTOCK', 'Ajoutez au moins un produit reçu.');
  }

  const now = new Date().toISOString();
  let totalCost = 0;
  const resolvedItems: Restock['items'] = [];

  for (const row of payload.items) {
    const prod = db.products.find(
      (p) => p.id === row.product_id && p.depot_id === depotId && !p.is_deleted,
    );
    if (!prod) {
      throw new ApiHttpError(404, 'PRODUCT_NOT_FOUND', 'Produit introuvable.');
    }
    const qtyFull = Math.max(0, Math.round(Number(row.qty_full_received) || 0));
    const qtyEmptySent = Math.max(0, Math.round(Number(row.qty_empty_sent) || 0));
    const rawUnitCost = Number(row.unit_cost);
    const unitCost = Math.max(
      0,
      Math.round(Number.isFinite(rawUnitCost) ? rawUnitCost : prod.cost_price),
    );

    if (qtyFull <= 0) {
      throw new ApiHttpError(400, 'INVALID_QUANTITY', `Quantité reçue invalide pour ${prod.name}.`);
    }
    if (qtyEmptySent > prod.qty_empty) {
      throw new ApiHttpError(
        409,
        'INSUFFICIENT_EMPTIES',
        `Pas assez de vides en stock pour ${prod.name} (disponible : ${prod.qty_empty}).`,
      );
    }

    // Weighted average cost update
    prod.cost_price = computeWeightedAverageCost(prod.qty_full, prod.cost_price, qtyFull, unitCost);
    prod.qty_full += qtyFull;
    prod.qty_empty -= qtyEmptySent;
    prod.updated_at = now;

    totalCost += qtyFull * unitCost;
    resolvedItems.push({
      product_id: prod.id,
      product_name: prod.name,
      qty_full_received: qtyFull,
      qty_empty_sent: qtyEmptySent,
      unit_cost: unitCost,
    });
  }

  const restockId = makeId('restock');
  for (const item of resolvedItems) {
    db.stockMovements.unshift({
      id: makeId('sm'),
      depot_id: depotId,
      product_id: item.product_id,
      product_name: item.product_name,
      type: 'purchase_in',
      state: 'full',
      quantity: item.qty_full_received,
      unit_cost: item.unit_cost,
      reference_type: 'Restock',
      reference_id: restockId,
      reason: `Approvisionnement ${supplier.name}`,
      performed_by: userEmail,
      date: now,
      is_deleted: false,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    });
    if (item.qty_empty_sent > 0) {
      db.stockMovements.unshift({
        id: makeId('sm'),
        depot_id: depotId,
        product_id: item.product_id,
        product_name: item.product_name,
        type: 'restock_send',
        state: 'empty',
        quantity: -item.qty_empty_sent,
        unit_cost: 0,
        reference_type: 'Restock',
        reference_id: restockId,
        reason: `Vides envoyées à ${supplier.name}`,
        performed_by: userEmail,
        date: now,
        is_deleted: false,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      });
    }
  }

  const paid = Math.min(totalCost, Math.max(0, Math.round(Number(payload.paid_amount) || 0)));
  supplier.balance_owed += Math.max(0, totalCost - paid);
  supplier.updated_at = now;

  const restock: Restock = {
    id: restockId,
    depot_id: depotId,
    supplier_id: supplier.id,
    supplier_name: supplier.name,
    date: now,
    items: resolvedItems,
    total_cost: totalCost,
    paid_amount: paid,
    status: 'received',
    received_at: now,
    is_deleted: false,
    deleted_at: null,
    created_at: now,
    updated_at: now,
  };
  db.restocks.unshift(restock);

  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'RECEIVE_RESTOCK',
    entity: 'Restock',
    entity_id: restockId,
    before: null,
    after: {supplier: supplier.name, total_cost: totalCost, paid_amount: paid},
  });

  invalidateDashboardCache(depotId);
  saveDb();
  return restock;
}

export function paySupplierFn(
  depotId: string,
  userEmail: string,
  supplierId: string,
  amountInput: number,
) {
  const db = getDb();
  const supplier = db.suppliers.find(
    (s) => s.id === supplierId && s.depot_id === depotId && !s.is_deleted,
  );
  if (!supplier) {
    throw new ApiHttpError(404, 'SUPPLIER_NOT_FOUND', 'Fournisseur introuvable.');
  }
  const amount = Math.round(Number(amountInput) || 0);
  if (amount <= 0) {
    throw new ApiHttpError(400, 'INVALID_AMOUNT', 'Le montant réglé doit être supérieur à 0.');
  }
  if (supplier.balance_owed <= 0) {
    throw new ApiHttpError(409, 'NO_SUPPLIER_DEBT', 'Aucun solde dû à ce fournisseur.');
  }
  const applied = Math.min(amount, supplier.balance_owed);
  const before = supplier.balance_owed;
  supplier.balance_owed = Math.max(0, supplier.balance_owed - applied);
  supplier.updated_at = new Date().toISOString();

  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'PAY_SUPPLIER',
    entity: 'Supplier',
    entity_id: supplier.id,
    before: {balance_owed: before},
    after: {balance_owed: supplier.balance_owed, paid: applied},
  });
  invalidateDashboardCache(depotId);
  saveDb();
  return supplier;
}

export function assignDeliveryFn(
  depotId: string,
  userEmail: string,
  deliveryId: string,
  driverId: string,
): Delivery {
  const db = getDb();
  const delivery = db.deliveries.find(
    (d) => d.id === deliveryId && d.depot_id === depotId && !d.is_deleted,
  );
  if (!delivery) {
    throw new ApiHttpError(404, 'DELIVERY_NOT_FOUND', 'Livraison introuvable.');
  }
  const driver = db.drivers.find(
    (dr) => dr.id === driverId && dr.depot_id === depotId && !dr.is_deleted && dr.is_active,
  );
  if (!driver) {
    throw new ApiHttpError(404, 'DRIVER_NOT_FOUND', 'Livreur introuvable ou inactif.');
  }
  const now = new Date().toISOString();
  delivery.driver_id = driver.id;
  delivery.driver_name = driver.name;
  delivery.status = 'assigned';
  delivery.assigned_at = now;
  delivery.updated_at = now;

  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'ASSIGN_DELIVERY',
    entity: 'Delivery',
    entity_id: delivery.id,
    before: null,
    after: {driver_id: driver.id, driver_name: driver.name},
  });

  saveDb();
  return delivery;
}

export function updateDeliveryStatusFn(
  depotId: string,
  userEmail: string,
  userRole: Role,
  deliveryId: string,
  payload: {
    status: DeliveryStatus;
    cash_collected?: number;
    failure_reason?: string;
    notes?: string;
  },
): Delivery {
  const db = getDb();
  const delivery = db.deliveries.find(
    (d) => d.id === deliveryId && d.depot_id === depotId && !d.is_deleted,
  );
  if (!delivery) {
    throw new ApiHttpError(404, 'DELIVERY_NOT_FOUND', 'Livraison introuvable.');
  }

  // Drivers can only update their own deliveries
  if (userRole === 'driver') {
    const myDriver = db.drivers.find(
      (dr) => dr.depot_id === depotId && !dr.is_deleted && dr.user_email.toLowerCase() === userEmail.toLowerCase(),
    );
    if (!myDriver || delivery.driver_id !== myDriver.id) {
      throw new ApiHttpError(
        403,
        'FORBIDDEN',
        'Vous ne pouvez modifier que vos propres livraisons.',
      );
    }
  }

  const now = new Date().toISOString();
  const prevStatus = delivery.status;
  if (prevStatus === 'delivered') {
    throw new ApiHttpError(409, 'ALREADY_DELIVERED', 'Cette livraison est déjà marquée comme livrée.');
  }
  if (prevStatus === 'cancelled') {
    throw new ApiHttpError(409, 'DELIVERY_CANCELLED', 'Cette livraison a été annulée.');
  }
  delivery.status = payload.status;
  if (payload.notes !== undefined) {
    delivery.notes = payload.notes;
  }

  if (payload.status === 'failed') {
    if (!payload.failure_reason?.trim()) {
      throw new ApiHttpError(400, 'FAILURE_REASON_REQUIRED', 'Précisez le motif de l\'échec.');
    }
    delivery.failure_reason = payload.failure_reason.trim();

    const managers = db.memberships.filter(
      (m) => m.depot_id === depotId && !m.is_deleted && m.is_active && (m.role === 'owner' || m.role === 'manager'),
    );
    for (const m of managers) {
      db.notifications.unshift({
        id: makeId('notif'),
        depot_id: depotId,
        user_email: m.user_email,
        type: 'delivery_failed',
        title: `Livraison échouée : ${delivery.sale_number ?? delivery.id}`,
        message: `Client : ${delivery.customer_name}. Motif : ${delivery.failure_reason}`,
        link: '/deliveries',
        is_read: false,
        is_deleted: false,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      });
    }
  }

  if (payload.status === 'delivered') {
    delivery.delivered_at = now;
    const driver = delivery.driver_id
      ? db.drivers.find((dr) => dr.id === delivery.driver_id && dr.depot_id === depotId)
      : undefined;
    const sale = db.sales.find((s) => s.id === delivery.sale_id && s.depot_id === depotId);

    if (driver) {
      delivery.driver_commission = computeDriverCommission(
        driver,
        delivery.fee,
        sale?.total_due ?? 0,
      );
    }

    const collected = Math.max(0, Math.round(Number(payload.cash_collected) || 0));
    if (collected > 0 && sale && sale.paid_amount < sale.total_due) {
      const dueRemaining = sale.total_due - sale.paid_amount;
      const apply = Math.min(collected, dueRemaining);
      sale.paid_amount += apply;
      sale.payment_status = computePaymentStatus(sale.paid_amount, sale.total_due);
      sale.updated_at = now;
      delivery.sale_paid = sale.paid_amount;
      delivery.cash_collected += apply;

      if (sale.customer_id) {
        const cust = db.customers.find((c) => c.id === sale.customer_id && c.depot_id === depotId);
        if (cust) {
          cust.balance_due = Math.max(0, cust.balance_due - apply);
          cust.updated_at = now;
        }
      }

      db.payments.unshift({
        id: makeId('pay'),
        depot_id: depotId,
        sale_id: sale.id,
        customer_id: sale.customer_id,
        amount: apply,
        method: 'cash',
        mobile_provider: null,
        reference: `Livraison ${sale.number}`,
        type: 'sale_payment',
        received_by: userEmail,
        date: now,
        is_deleted: false,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      });

      const openSession = db.cashSessions.find(
        (cs) => cs.depot_id === depotId && !cs.is_deleted && cs.status === 'open',
      );
      if (openSession) {
        openSession.expected_cash += apply;
        openSession.updated_at = now;
      }
    }
  }

  delivery.updated_at = now;

  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'UPDATE_DELIVERY_STATUS',
    entity: 'Delivery',
    entity_id: delivery.id,
    before: {status: prevStatus},
    after: {status: delivery.status, cash_collected: delivery.cash_collected},
  });

  invalidateDashboardCache(depotId);
  saveDb();
  return delivery;
}

export function openCashSessionFn(
  depotId: string,
  userEmail: string,
  openingFloat: number,
  note: string,
): CashSession {
  const db = getDb();
  const alreadyOpen = db.cashSessions.find(
    (cs) => cs.depot_id === depotId && !cs.is_deleted && cs.status === 'open',
  );
  if (alreadyOpen) {
    throw new ApiHttpError(
      409,
      'SESSION_ALREADY_OPEN',
      'Une session de caisse est déjà ouverte. Clôturez-la d\'abord.',
    );
  }
  const floatVal = Math.max(0, Math.round(Number(openingFloat) || 0));
  const now = new Date().toISOString();
  const session: CashSession = {
    id: makeId('cs'),
    depot_id: depotId,
    opened_by: userEmail,
    opened_at: now,
    opening_float: floatVal,
    expected_cash: floatVal,
    counted_cash: null,
    variance: null,
    status: 'open',
    closed_by: null,
    closed_at: null,
    note: note?.trim() ?? '',
    is_deleted: false,
    deleted_at: null,
    created_at: now,
    updated_at: now,
  };
  db.cashSessions.unshift(session);

  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'OPEN_CASH_SESSION',
    entity: 'CashSession',
    entity_id: session.id,
    before: null,
    after: {opening_float: floatVal},
  });

  invalidateDashboardCache(depotId);
  saveDb();
  return session;
}

export function closeCashSessionFn(
  depotId: string,
  userEmail: string,
  sessionId: string,
  countedCashInput: number,
  note: string,
): CashSession {
  const db = getDb();
  const session = db.cashSessions.find(
    (cs) => cs.id === sessionId && cs.depot_id === depotId && !cs.is_deleted,
  );
  if (!session) {
    throw new ApiHttpError(404, 'SESSION_NOT_FOUND', 'Session de caisse introuvable.');
  }
  if (session.status === 'closed') {
    throw new ApiHttpError(409, 'SESSION_ALREADY_CLOSED', 'Cette session est déjà clôturée.');
  }

  const depot = db.depots.find((d) => d.id === depotId);
  const threshold = depot?.cash_variance_threshold ?? 2000;
  const counted = Math.max(0, Math.round(Number(countedCashInput) || 0));

  // Recompute expected cash accurately from payments, cash expenses, and cash refunds since session opened
  const openedMs = new Date(session.opened_at).getTime();
  const cashReceipts = db.payments
    .filter(
      (p) =>
        p.depot_id === depotId &&
        !p.is_deleted &&
        p.method === 'cash' &&
        (p.type === 'sale_payment' || p.type === 'debt_payment') &&
        new Date(p.date).getTime() >= openedMs,
    )
    .reduce((acc, p) => acc + p.amount, 0);
  const cashRefunds = db.payments
    .filter(
      (p) =>
        p.depot_id === depotId &&
        !p.is_deleted &&
        p.method === 'cash' &&
        p.type === 'deposit_refund' &&
        new Date(p.date).getTime() >= openedMs,
    )
    .reduce((acc, p) => acc + p.amount, 0);
  const cashExpenses = db.expenses
    .filter(
      (e) =>
        e.depot_id === depotId &&
        !e.is_deleted &&
        e.method === 'cash' &&
        new Date(e.date).getTime() >= openedMs,
    )
    .reduce((acc, e) => acc + e.amount, 0);

  const expected = computeExpectedCash(
    session.opening_float,
    cashReceipts,
    cashExpenses,
    cashRefunds,
  );
  const variance = counted - expected;

  if (Math.abs(variance) > threshold && (!note || note.trim().length < 5)) {
    throw new ApiHttpError(
      400,
      'VARIANCE_NOTE_REQUIRED',
      `L'écart de caisse (${formatFCFA(variance)}) dépasse le seuil autorisé (${formatFCFA(threshold)}). Une note explicative est obligatoire.`,
    );
  }

  const now = new Date().toISOString();
  session.expected_cash = expected;
  session.counted_cash = counted;
  session.variance = variance;
  session.status = 'closed';
  session.closed_by = userEmail;
  session.closed_at = now;
  session.note = note?.trim() ?? session.note;
  session.updated_at = now;

  if (Math.abs(variance) > threshold && depot) {
    db.notifications.unshift({
      id: makeId('notif'),
      depot_id: depotId,
      user_email: depot.owner_email,
      type: 'cash_variance',
      title: `Écart de caisse important (${formatFCFA(variance)})`,
      message: `Clôture par ${userEmail} : attendu ${formatFCFA(expected)}, compté ${formatFCFA(counted)}. Note : ${session.note}`,
      link: '/cash',
      is_read: false,
      is_deleted: false,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    });
  }

  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'CLOSE_CASH_SESSION',
    entity: 'CashSession',
    entity_id: session.id,
    before: {status: 'open'},
    after: {expected_cash: expected, counted_cash: counted, variance, note: session.note},
  });

  invalidateDashboardCache(depotId);
  saveDb();
  return session;
}

export function getDashboardStatsFn(
  depotId: string,
  userEmail: string,
  userRole: Role,
  days = 7,
): DashboardStats {
  const canViewProfit = hasPermission(userRole, 'view_costs_profits');
  const todayKey = getAbidjanDateKey();
  const cacheKey = `${depotId}:${userRole}:${days}:${todayKey}`;
  const cached = getCachedDashboard(cacheKey);
  if (cached) {
    // Still update unread notification count cleanly
    const db = getDb();
    const unread = db.notifications.filter(
      (n) => !n.is_deleted && n.depot_id === depotId && n.user_email === userEmail && !n.is_read,
    ).length;
    return {...cached, unread_notifications: unread};
  }

  const db = getDb();
  const completedSales = db.sales.filter(
    (s) => s.depot_id === depotId && !s.is_deleted && s.status === 'completed',
  );

  const todaySales = completedSales.filter((s) => getAbidjanDateKey(s.date) === todayKey);
  const todaySalesTotal = todaySales.reduce((acc, s) => acc + s.total_due, 0);
  const todayCashCollected = db.payments
    .filter(
      (p) =>
        p.depot_id === depotId &&
        !p.is_deleted &&
        (p.type === 'sale_payment' || p.type === 'debt_payment') &&
        getAbidjanDateKey(p.date) === todayKey,
    )
    .reduce((acc, p) => acc + p.amount, 0);

  const todayGrossMargin = todaySales.reduce((acc, s) => acc + s.gross_margin, 0);
  const todayExpenses = db.expenses
    .filter((e) => e.depot_id === depotId && !e.is_deleted && getAbidjanDateKey(e.date) === todayKey)
    .reduce((acc, e) => acc + e.amount, 0);
  const todayCommissions = db.deliveries
    .filter(
      (d) =>
        d.depot_id === depotId &&
        !d.is_deleted &&
        d.status === 'delivered' &&
        d.delivered_at &&
        getAbidjanDateKey(d.delivered_at) === todayKey,
    )
    .reduce((acc, d) => acc + d.driver_commission, 0);
  const todayLosses = db.stockMovements
    .filter(
      (sm) =>
        sm.depot_id === depotId &&
        !sm.is_deleted &&
        sm.type === 'loss' &&
        sm.quantity < 0 &&
        getAbidjanDateKey(sm.date) === todayKey,
    )
    .reduce((acc, sm) => acc + Math.abs(sm.quantity) * sm.unit_cost, 0);

  const todayEstimatedProfit = canViewProfit
    ? computeNetProfit(todayGrossMargin, todayExpenses, todayCommissions, todayLosses)
    : null;

  const activeCustomers = db.customers.filter((c) => c.depot_id === depotId && !c.is_deleted);
  const debtors = activeCustomers.filter((c) => c.balance_due > 0);
  const totalCustomerDebt = debtors.reduce((acc, c) => acc + c.balance_due, 0);
  const totalDepositsHeld = db.depositRecords
    .filter((d) => d.depot_id === depotId && !d.is_deleted && d.status === 'held')
    .reduce((acc, d) => acc + d.amount, 0);

  const depot = db.depots.find((d) => d.id === depotId);
  const defaultThresh = depot?.low_stock_default ?? 5;
  const activeProducts = db.products
    .filter((p) => p.depot_id === depotId && !p.is_deleted && p.is_active)
    .map((p) => sanitizeProductForRole(p, userRole));
  const lowStockProducts = activeProducts
    .filter((p) => p.qty_full <= (p.low_stock_threshold ?? defaultThresh))
    .sort((a, b) => a.qty_full - b.qty_full);

  const openCashSession =
    db.cashSessions.find((cs) => cs.depot_id === depotId && !cs.is_deleted && cs.status === 'open') ??
    null;

  // Build 7 or 30 day series
  const safeDays = days === 30 ? 30 : 7;
  const dailySeries: DashboardStats['daily_series'] = [];
  for (let i = safeDays - 1; i >= 0; i--) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - i);
    const key = getAbidjanDateKey(d);
    const label = `${key.slice(8, 10)}/${key.slice(5, 7)}`;
    const daySales = completedSales.filter((s) => getAbidjanDateKey(s.date) === key);
    const dayCollected = db.payments
      .filter(
        (p) =>
          p.depot_id === depotId &&
          !p.is_deleted &&
          (p.type === 'sale_payment' || p.type === 'debt_payment') &&
          getAbidjanDateKey(p.date) === key,
      )
      .reduce((acc, p) => acc + p.amount, 0);

    dailySeries.push({
      date: key,
      label,
      sales_total: daySales.reduce((acc, s) => acc + s.total_due, 0),
      collected_total: dayCollected,
      gross_margin: canViewProfit
        ? daySales.reduce((acc, s) => acc + s.gross_margin, 0)
        : null,
    });
  }

  // Top products over last 30 days
  const thirtyDaysAgoMs = Date.now() - 30 * 86400 * 1000;
  const recentSaleIds = new Set(
    completedSales
      .filter((s) => new Date(s.date).getTime() >= thirtyDaysAgoMs)
      .map((s) => s.id),
  );
  const productAgg = new Map<string, {qty_sold: number; revenue: number}>();
  for (const si of db.saleItems) {
    if (!si.is_deleted && recentSaleIds.has(si.sale_id)) {
      const prev = productAgg.get(si.product_id) ?? {qty_sold: 0, revenue: 0};
      prev.qty_sold += si.quantity;
      prev.revenue += si.quantity * si.unit_price;
      productAgg.set(si.product_id, prev);
    }
  }
  const prodById = new Map(activeProducts.map((p) => [p.id, p]));
  const topProducts = Array.from(productAgg.entries())
    .map(([pid, agg]) => {
      const prod = prodById.get(pid);
      return {
        product_id: pid,
        name: prod?.name ?? 'Produit',
        category: prod?.category ?? ('gas' as const),
        qty_sold: agg.qty_sold,
        revenue: agg.revenue,
      };
    })
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5);

  const topDebtors = [...debtors].sort((a, b) => b.balance_due - a.balance_due).slice(0, 5);

  const unreadNotifications = db.notifications.filter(
    (n) => !n.is_deleted && n.depot_id === depotId && n.user_email === userEmail && !n.is_read,
  ).length;

  const recentAiReport = canViewProfit
    ? db.aiReports.find((r) => r.depot_id === depotId && !r.is_deleted) ?? null
    : null;

  const stats: DashboardStats = {
    today_sales_total: todaySalesTotal,
    today_sales_count: todaySales.length,
    today_cash_collected: todayCashCollected,
    today_estimated_profit: todayEstimatedProfit,
    today_profit_breakdown:
      canViewProfit && todayEstimatedProfit !== null
        ? {
            gross_margin: todayGrossMargin,
            expenses: todayExpenses,
            commissions: todayCommissions,
            losses: todayLosses,
            net_profit: todayEstimatedProfit,
          }
        : null,
    total_customer_debt: totalCustomerDebt,
    debtors_count: debtors.length,
    total_deposits_held: totalDepositsHeld,
    low_stock_products: lowStockProducts,
    open_cash_session: openCashSession,
    daily_series: dailySeries,
    top_products: topProducts,
    top_debtors: topDebtors,
    unread_notifications: unreadNotifications,
    recent_ai_report: recentAiReport,
  };

  setCachedDashboard(cacheKey, stats);
  return stats;
}

export function getReportsSummaryFn(
  depotId: string,
  period: 'daily' | 'weekly' | 'monthly',
) {
  const db = getDb();
  const daysBack = period === 'daily' ? 1 : period === 'weekly' ? 7 : 30;
  const todayKey = getAbidjanDateKey();
  const allowedKeys = new Set<string>();
  for (let i = 0; i < daysBack; i++) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - i);
    allowedKeys.add(getAbidjanDateKey(d));
  }
  const sortedKeys = Array.from(allowedKeys).sort();
  const startKey = sortedKeys[0] ?? todayKey;
  const endKey = sortedKeys[sortedKeys.length - 1] ?? todayKey;
  const toFrDate = (k: string) => `${k.slice(8, 10)}/${k.slice(5, 7)}/${k.slice(0, 4)}`;

  const inPeriod = (iso: string): boolean => allowedKeys.has(getAbidjanDateKey(iso));

  const sales = db.sales.filter(
    (s) => s.depot_id === depotId && !s.is_deleted && s.status === 'completed' && inPeriod(s.date),
  );
  const saleIds = new Set(sales.map((s) => s.id));

  const revenueExclDeposit = sales.reduce((acc, s) => acc + (s.subtotal - s.discount), 0);
  const totalDepositsCharged = sales.reduce((acc, s) => acc + s.deposit_total, 0);
  const grossMargin = sales.reduce((acc, s) => acc + s.gross_margin, 0);
  const cogs = sales.reduce((acc, s) => acc + s.cogs, 0);

  const expensesList = db.expenses.filter(
    (e) => e.depot_id === depotId && !e.is_deleted && inPeriod(e.date),
  );
  const expensesTotal = expensesList.reduce((acc, e) => acc + e.amount, 0);

  const commissionsTotal = db.deliveries
    .filter(
      (d) =>
        d.depot_id === depotId &&
        !d.is_deleted &&
        d.status === 'delivered' &&
        d.delivered_at &&
        inPeriod(d.delivered_at),
    )
    .reduce((acc, d) => acc + d.driver_commission, 0);

  const lossesCost = db.stockMovements
    .filter(
      (sm) =>
        sm.depot_id === depotId &&
        !sm.is_deleted &&
        sm.type === 'loss' &&
        sm.quantity < 0 &&
        inPeriod(sm.date),
    )
    .reduce((acc, sm) => acc + Math.abs(sm.quantity) * sm.unit_cost, 0);

  const netProfit = computeNetProfit(grossMargin, expensesTotal, commissionsTotal, lossesCost);

  const byCategory: Record<ExpenseCategory, number> = {
    loyer: 0,
    transport: 0,
    salaire: 0,
    électricité: 0,
    carburant: 0,
    entretien: 0,
    autre: 0,
  };
  for (const e of expensesList) {
    byCategory[e.category] = (byCategory[e.category] ?? 0) + e.amount;
  }

  const paymentBreakdown = {
    cash: 0,
    mobile_money: 0,
    bank: 0,
    other: 0,
  };
  for (const p of db.payments) {
    if (
      p.depot_id === depotId &&
      !p.is_deleted &&
      (p.type === 'sale_payment' || p.type === 'debt_payment') &&
      inPeriod(p.date)
    ) {
      paymentBreakdown[p.method] += p.amount;
    }
  }

  const productStatsMap = new Map<
    string,
    {name: string; qty: number; revenue: number; margin: number}
  >();
  for (const si of db.saleItems) {
    if (!si.is_deleted && saleIds.has(si.sale_id)) {
      const prev = productStatsMap.get(si.product_id) ?? {
        name: si.product_name ?? si.product_id,
        qty: 0,
        revenue: 0,
        margin: 0,
      };
      prev.qty += si.quantity;
      prev.revenue += si.quantity * si.unit_price;
      prev.margin += si.quantity * (si.unit_price - si.unit_cost);
      productStatsMap.set(si.product_id, prev);
    }
  }

  return {
    period,
    period_start_label: toFrDate(startKey),
    period_end_label: toFrDate(endKey),
    sales_count: sales.length,
    revenue_excl_deposit: revenueExclDeposit,
    deposits_charged: totalDepositsCharged,
    cogs,
    gross_margin: grossMargin,
    expenses_total: expensesTotal,
    commissions_total: commissionsTotal,
    losses_cost: lossesCost,
    net_profit: netProfit,
    expenses_by_category: byCategory,
    payment_breakdown: paymentBreakdown,
    products_breakdown: Array.from(productStatsMap.values()).sort((a, b) => b.revenue - a.revenue),
  };
}

function getIsoWeekKey(date = new Date()): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function buildDepotBackupFn(depotId: string, userEmail: string) {
  const db = getDb();
  const depot = db.depots.find((d) => d.id === depotId && !d.is_deleted);
  if (!depot) {
    throw new ApiHttpError(404, 'DEPOT_NOT_FOUND', 'Dépôt introuvable.');
  }

  const products = db.products.filter((p) => p.depot_id === depotId && !p.is_deleted);
  const customers = db.customers.filter((c) => c.depot_id === depotId && !c.is_deleted);
  const suppliers = db.suppliers.filter((s) => s.depot_id === depotId && !s.is_deleted);
  const drivers = db.drivers.filter((d) => d.depot_id === depotId && !d.is_deleted);
  const sales = db.sales.filter((s) => s.depot_id === depotId && !s.is_deleted);
  const saleItems = db.saleItems.filter((si) => si.depot_id === depotId && !si.is_deleted);
  const payments = db.payments.filter((p) => p.depot_id === depotId && !p.is_deleted);
  const depositRecords = db.depositRecords.filter((d) => d.depot_id === depotId && !d.is_deleted);
  const deliveries = db.deliveries.filter((d) => d.depot_id === depotId && !d.is_deleted);
  const restocks = db.restocks.filter((r) => r.depot_id === depotId && !r.is_deleted);
  const expenses = db.expenses.filter((e) => e.depot_id === depotId && !e.is_deleted);
  const cashSessions = db.cashSessions.filter((cs) => cs.depot_id === depotId && !cs.is_deleted);
  const stockMovements = db.stockMovements.filter((sm) => sm.depot_id === depotId && !sm.is_deleted);
  const auditLogs = db.auditLogs.filter((a) => a.depot_id === depotId && !a.is_deleted);
  const weeklySummary = getReportsSummaryFn(depotId, 'weekly');

  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'EXPORT_BACKUP',
    entity: 'Depot',
    entity_id: depotId,
    before: null,
    after: {
      products: products.length,
      customers: customers.length,
      sales: sales.length,
    },
  });

  return {
    schema_version: 1,
    exported_at: new Date().toISOString(),
    exported_by: userEmail,
    depot,
    summary_7d: weeklySummary,
    counts: {
      products: products.length,
      customers: customers.length,
      suppliers: suppliers.length,
      drivers: drivers.length,
      sales: sales.length,
      deposits_held: depositRecords.filter((d) => d.status === 'held').length,
      expenses: expenses.length,
      stock_movements: stockMovements.length,
    },
    data: {
      products,
      customers,
      suppliers,
      drivers,
      sales,
      sale_items: saleItems,
      payments,
      deposit_records: depositRecords,
      deliveries,
      restocks,
      expenses,
      cash_sessions: cashSessions,
      stock_movements: stockMovements,
      audit_logs: auditLogs,
    },
  };
}

export function runWeeklyBackupForDepotFn(
  depotId: string,
  triggeredBy: 'scheduled' | 'manual',
  performedBy?: string,
): BackupRecord | null {
  const db = getDb();
  const depot = db.depots.find((d) => d.id === depotId && !d.is_deleted);
  if (!depot) return null;

  const weekKey = getIsoWeekKey();
  if (triggeredBy === 'scheduled') {
    const alreadyDoneThisWeek = db.backupRecords.some(
      (b) => b.depot_id === depotId && !b.is_deleted && b.week_key === weekKey,
    );
    if (alreadyDoneThisWeek) return null;
  }

  const weekly = getReportsSummaryFn(depotId, 'weekly');
  const now = new Date().toISOString();
  const counts = {
    products: db.products.filter((p) => p.depot_id === depotId && !p.is_deleted).length,
    customers: db.customers.filter((c) => c.depot_id === depotId && !c.is_deleted).length,
    sales: db.sales.filter((s) => s.depot_id === depotId && !s.is_deleted).length,
    deposits_held: db.depositRecords.filter(
      (d) => d.depot_id === depotId && !d.is_deleted && d.status === 'held',
    ).length,
    expenses: db.expenses.filter((e) => e.depot_id === depotId && !e.is_deleted).length,
  };

  const record: BackupRecord = {
    id: makeId('bkp'),
    depot_id: depotId,
    week_key: weekKey,
    owner_email: depot.owner_email,
    triggered_by: triggeredBy,
    counts,
    weekly_revenue_fcfa: weekly.revenue_excl_deposit,
    weekly_net_profit_fcfa: weekly.net_profit,
    is_deleted: false,
    deleted_at: null,
    created_at: now,
    updated_at: now,
  };
  db.backupRecords.unshift(record);
  if (db.backupRecords.length > 52) {
    db.backupRecords.length = 52;
  }

  depot.last_weekly_backup_at = now;
  depot.updated_at = now;

  // Notify the depot owner so the weekly export is ready to download
  db.notifications.unshift({
    id: makeId('notif'),
    depot_id: depotId,
    user_email: depot.owner_email,
    type: 'weekly_backup',
    title: `Sauvegarde hebdomadaire prête (${weekKey})`,
    message: `Export automatique généré pour ${depot.name} : ${counts.sales} vente(s), CA 7j ${formatFCFA(weekly.revenue_excl_deposit)}, bénéfice net ${formatFCFA(weekly.net_profit)}. Téléchargez l'archive JSON ou Excel depuis Paramètres.`,
    link: '/settings',
    is_read: false,
    is_deleted: false,
    deleted_at: null,
    created_at: now,
    updated_at: now,
  });

  writeAuditLog({
    depot_id: depotId,
    user_email: performedBy || depot.owner_email,
    action: 'RUN_WEEKLY_BACKUP',
    entity: 'BackupRecord',
    entity_id: record.id,
    before: null,
    after: {week_key: weekKey, triggered_by: triggeredBy, counts},
  });

  invalidateDashboardCache(depotId);
  saveDb();
  return record;
}

export function runWeeklyBackupAllDepotsFn(): {depots_checked: number; backups_created: number} {
  const db = getDb();
  let depotsChecked = 0;
  let backupsCreated = 0;
  for (const depot of db.depots) {
    if (depot.is_deleted) continue;
    depotsChecked += 1;
    const rec = runWeeklyBackupForDepotFn(depot.id, 'scheduled', 'Système DepotFlow');
    if (rec) backupsCreated += 1;
  }
  return {depots_checked: depotsChecked, backups_created: backupsCreated};
}

