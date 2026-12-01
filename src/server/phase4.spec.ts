import {beforeEach, describe, expect, it} from 'vitest';
import {getCachedDashboard, getDb, resetDemoDb} from './db';
import {
  adjustStockFn,
  assignDeliveryFn,
  createSaleFn,
  getDashboardStatsFn,
  paySupplierFn,
  receiveRestockFn,
  updateDeliveryStatusFn,
} from './services';
import {getAbidjanDateKey} from '../app/core/domain/format';

describe('Phase 4 Backend — Livraisons, Dépenses, Approvisionnements & Tableau de bord', () => {
  const depotId = 'depot-abengourou-1';
  const ownerEmail = 'owner@depotflow.ci';
  const driver1Email = 'livreur@depotflow.ci';
  const driver2Email = 'seydou@depotflow.ci';

  beforeEach(() => {
    resetDemoDb();
  });

  it('assigns a delivery, computes fixed & percent commission, collects cash, and prevents duplicate completion', () => {
    const db = getDb();
    const openSession = db.cashSessions.find((cs) => cs.status === 'open')!;
    const startCash = openSession.expected_cash;

    // Create an unpaid delivery sale of 10 400 FCFA
    const {sale} = createSaleFn(depotId, ownerEmail, 'owner', {
      client_uuid: 'phase4-del-sale-1',
      customer_id: 'cust-5',
      channel: 'delivery',
      delivery_address: 'Quartier Plateau, Abengourou',
      items: [{product_id: 'prod-gas-12-petro', quantity: 2, empties_returned: 2}],
      discount: 0,
      paid_amount: 0,
      payment_method: 'cash',
    });

    const del = db.deliveries.find((d) => d.sale_id === sale.id)!;
    expect(del.status).toBe('pending');
    expect(del.driver_id).toBeNull();

    // Assign to drv-1 (Bamba Ibrahim, livreur@depotflow.ci, fixed 500 FCFA)
    const assigned = assignDeliveryFn(depotId, ownerEmail, del.id, 'drv-1');
    expect(assigned.status).toBe('assigned');
    expect(assigned.driver_id).toBe('drv-1');

    // Driver 2 (seydou) MUST NOT be allowed to update driver 1's delivery
    expect(() =>
      updateDeliveryStatusFn(depotId, driver2Email, 'driver', del.id, {status: 'in_transit'}),
    ).toThrow(/propres livraisons/);

    // Driver 1 starts and completes delivery with full cash collection
    const inTransit = updateDeliveryStatusFn(depotId, driver1Email, 'driver', del.id, {
      status: 'in_transit',
    });
    expect(inTransit.status).toBe('in_transit');

    const completed = updateDeliveryStatusFn(depotId, driver1Email, 'driver', del.id, {
      status: 'delivered',
      cash_collected: 10400,
    });
    expect(completed.status).toBe('delivered');
    expect(completed.driver_commission).toBe(500);
    expect(completed.cash_collected).toBe(10400);
    expect(openSession.expected_cash).toBe(startCash + 10400);

    const updatedSale = db.sales.find((s) => s.id === sale.id)!;
    expect(updatedSale.payment_status).toBe('paid');
    expect(updatedSale.paid_amount).toBe(10400);

    // Duplicate delivery completion MUST fail with 409 ALREADY_DELIVERED
    expect(() =>
      updateDeliveryStatusFn(depotId, driver1Email, 'driver', del.id, {
        status: 'delivered',
        cash_collected: 10400,
      }),
    ).toThrow(/déjà marquée comme livrée/);

    // Verify percentage-based driver commission (5% of delivery fee = 25 FCFA; and fallback to saleTotal when fee = 0)
    db.drivers[1].commission_type = 'percent';
    db.drivers[1].commission_value = 5;
    const {sale: sale2} = createSaleFn(depotId, ownerEmail, 'owner', {
      client_uuid: 'phase4-del-sale-2',
      customer_id: 'cust-5',
      channel: 'delivery',
      delivery_address: 'Quartier Commerce',
      items: [{product_id: 'prod-gas-12-petro', quantity: 2, empties_returned: 2}],
      discount: 0,
      paid_amount: 10400,
      payment_method: 'cash',
    });
    const del2 = db.deliveries.find((d) => d.sale_id === sale2.id)!;
    assignDeliveryFn(depotId, ownerEmail, del2.id, 'drv-2');
    const completed2 = updateDeliveryStatusFn(depotId, driver2Email, 'driver', del2.id, {
      status: 'delivered',
    });
    expect(completed2.driver_commission).toBe(25); // 5% of 500 FCFA delivery fee

    const {sale: sale3} = createSaleFn(depotId, ownerEmail, 'owner', {
      client_uuid: 'phase4-del-sale-3',
      customer_id: 'cust-5',
      channel: 'delivery',
      delivery_address: 'Quartier Cafétou',
      items: [{product_id: 'prod-gas-12-petro', quantity: 2, empties_returned: 2}],
      discount: 0,
      paid_amount: 10400,
      payment_method: 'cash',
    });
    const del3 = db.deliveries.find((d) => d.sale_id === sale3.id)!;
    del3.fee = 0;
    assignDeliveryFn(depotId, ownerEmail, del3.id, 'drv-2');
    const completed3 = updateDeliveryStatusFn(depotId, driver2Email, 'driver', del3.id, {
      status: 'delivered',
    });
    expect(completed3.driver_commission).toBe(520); // 5% of 10 400 FCFA sale total
  });

  it('receives restocks with weighted average cost, rejects excess empties sent, and settles supplier debt', () => {
    const db = getDb();
    const gas6 = db.products.find((p) => p.id === 'prod-gas-6-petro')!;
    const sup1 = db.suppliers.find((s) => s.id === 'sup-1')!;

    const startFull = gas6.qty_full;
    const startEmpty = gas6.qty_empty;
    const startSupDebt = sup1.balance_owed;

    // Cannot send more empties than available in stock
    expect(() =>
      receiveRestockFn(depotId, ownerEmail, {
        supplier_id: sup1.id,
        paid_amount: 0,
        items: [
          {
            product_id: gas6.id,
            qty_full_received: 10,
            qty_empty_sent: startEmpty + 1,
            unit_cost: 1750,
          },
        ],
      }),
    ).toThrow(/Pas assez de vides/);

    // Receive 16 full at 1 800 FCFA, send 10 empties, pay 20 000 FCFA on 28 800 total -> +8 800 supplier debt
    const restock = receiveRestockFn(depotId, ownerEmail, {
      supplier_id: sup1.id,
      paid_amount: 20000,
      items: [
        {
          product_id: gas6.id,
          qty_full_received: 16,
          qty_empty_sent: 10,
          unit_cost: 1800,
        },
      ],
    });

    expect(restock.total_cost).toBe(28800);
    expect(restock.paid_amount).toBe(20000);
    expect(gas6.qty_full).toBe(startFull + 16);
    expect(gas6.qty_empty).toBe(startEmpty - 10);
    // Weighted average cost updated cleanly
    expect(gas6.cost_price).toBeGreaterThanOrEqual(1700);
    expect(gas6.cost_price).toBeLessThanOrEqual(1800);
    expect(sup1.balance_owed).toBe(startSupDebt + 8800);

    // Pay down 8 800 FCFA of supplier debt
    const settled = paySupplierFn(depotId, ownerEmail, sup1.id, 8800);
    expect(settled.balance_owed).toBe(startSupDebt);
  });

  it('computes net profit strictly via Section 5 formula (gross_margin - expenses - commissions - losses) and manages dashboard cache', () => {
    const db = getDb();
    const todayKey = getAbidjanDateKey();

    // First call populates cache
    const stats1 = getDashboardStatsFn(depotId, ownerEmail, 'owner', 7);
    const cacheKey = `${depotId}:owner:7:${todayKey}`;
    expect(getCachedDashboard(cacheKey)).not.toBeNull();
    expect(stats1.today_profit_breakdown).not.toBeNull();

    const b1 = stats1.today_profit_breakdown!;
    expect(b1.net_profit).toBe(b1.gross_margin - b1.expenses - b1.commissions - b1.losses);
    expect(stats1.today_estimated_profit).toBe(b1.net_profit);

    // Record a stock loss today (-1 unit of gas6 at cost_price) -> invalidates cache and reduces net profit by cost_price
    const gas6 = db.products.find((p) => p.id === 'prod-gas-6-petro')!;
    const lossCost = gas6.cost_price;
    adjustStockFn(depotId, ownerEmail, {
      product_id: gas6.id,
      state: 'full',
      delta: -1,
      type: 'loss',
      reason: 'Fuite valve détectée',
    });
    expect(getCachedDashboard(cacheKey)).toBeNull();

    const stats2 = getDashboardStatsFn(depotId, ownerEmail, 'owner', 7);
    const b2 = stats2.today_profit_breakdown!;
    expect(b2.losses).toBe(b1.losses + lossCost);
    expect(b2.net_profit).toBe(b2.gross_margin - b2.expenses - b2.commissions - b2.losses);
    expect(stats2.today_estimated_profit).toBe(b1.net_profit - lossCost);

    // Cashier MUST NOT receive cost/profit breakdown (RBAC)
    const cashierStats = getDashboardStatsFn(depotId, 'caissier@depotflow.ci', 'cashier', 7);
    expect(cashierStats.today_estimated_profit).toBeNull();
    expect(cashierStats.today_profit_breakdown).toBeNull();
  });
});
