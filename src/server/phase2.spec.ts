import {beforeEach, describe, expect, it} from 'vitest';
import {getDb, resetDemoDb} from './db';
import {adjustStockFn, cancelSaleFn, createSaleFn, refundDepositFn} from './services';

describe('Phase 2 Backend — Stock, Ventes & Consignes', () => {
  const depotId = 'depot-abengourou-1';
  const ownerEmail = 'owner@depotflow.ci';
  const cashierEmail = 'caissier@depotflow.ci';

  beforeEach(() => {
    resetDemoDb();
  });

  it('creates an atomic counter sale with deposit billing, updates full/empty stock, and guards double-click idempotency via client_uuid', () => {
    const db = getDb();
    const gas6 = db.products.find((p) => p.id === 'prod-gas-6-petro')!;
    const waterPack = db.products.find((p) => p.id === 'prod-water-pack-15')!;
    const openSession = db.cashSessions.find((cs) => cs.status === 'open')!;

    const startFullGas = gas6.qty_full;
    const startEmptyGas = gas6.qty_empty;
    const startFullWater = waterPack.qty_full;
    const startCash = openSession.expected_cash;

    // 2 bottles of 6 kg with only 1 empty returned -> 1 deposit of 12 000 FCFA
    // + 3 packs of Awa water (1 800 * 3 = 5 400 FCFA)
    const clientUuid = 'test-uuid-phase2-001';
    const res1 = createSaleFn(depotId, cashierEmail, 'cashier', {
      client_uuid: clientUuid,
      customer_id: 'cust-5',
      channel: 'counter',
      items: [
        {product_id: gas6.id, quantity: 2, empties_returned: 1},
        {product_id: waterPack.id, quantity: 3, empties_returned: 0},
      ],
      discount: 0,
      paid_amount: 21400, // 2*2000 + 12000 + 3*1800 = 21 400
      payment_method: 'cash',
    });

    expect(res1.sale.total_due).toBe(21400);
    expect(res1.sale.deposit_total).toBe(12000);
    expect(res1.sale.payment_status).toBe('paid');
    expect(gas6.qty_full).toBe(startFullGas - 2);
    expect(gas6.qty_empty).toBe(startEmptyGas + 1);
    expect(waterPack.qty_full).toBe(startFullWater - 3);
    expect(openSession.expected_cash).toBe(startCash + 21400);

    // DepositRecord created for 1 unreturned bottle
    const dep = db.depositRecords.find((d) => d.sale_id === res1.sale.id);
    expect(dep).toBeTruthy();
    expect(dep?.quantity).toBe(1);
    expect(dep?.amount).toBe(12000);
    expect(dep?.status).toBe('held');

    // Double-click / duplicate client_uuid MUST return the exact same sale with zero extra mutations
    const res2 = createSaleFn(depotId, cashierEmail, 'cashier', {
      client_uuid: clientUuid,
      customer_id: 'cust-5',
      channel: 'counter',
      items: [
        {product_id: gas6.id, quantity: 2, empties_returned: 1},
        {product_id: waterPack.id, quantity: 3, empties_returned: 0},
      ],
      discount: 0,
      paid_amount: 21400,
      payment_method: 'cash',
    });

    expect(res2.sale.id).toBe(res1.sale.id);
    expect(res2.sale.number).toBe(res1.sale.number);
    expect(gas6.qty_full).toBe(startFullGas - 2);
    expect(gas6.qty_empty).toBe(startEmptyGas + 1);
    expect(openSession.expected_cash).toBe(startCash + 21400);
  });

  it('rejects sales that would cause negative stock atomically without mutating any product', () => {
    const db = getDb();
    const gas6 = db.products.find((p) => p.id === 'prod-gas-6-petro')!;
    const gas38 = db.products.find((p) => p.id === 'prod-gas-38-oryx')!;
    const start6 = gas6.qty_full;
    const start38 = gas38.qty_full;

    expect(() =>
      createSaleFn(depotId, cashierEmail, 'cashier', {
        client_uuid: 'test-uuid-insufficient',
        customer_id: null,
        channel: 'counter',
        items: [
          {product_id: gas6.id, quantity: 1, empties_returned: 1},
          {product_id: gas38.id, quantity: start38 + 5, empties_returned: 0},
        ],
        discount: 0,
        paid_amount: 50000,
        payment_method: 'cash',
      }),
    ).toThrow(/Stock insuffisant/);

    // Neither product was touched (atomic all-or-nothing)
    expect(gas6.qty_full).toBe(start6);
    expect(gas38.qty_full).toBe(start38);
  });

  it('rejects empties_returned exceeding quantity sold', () => {
    const db = getDb();
    const gas6 = db.products.find((p) => p.id === 'prod-gas-6-petro')!;

    expect(() =>
      createSaleFn(depotId, cashierEmail, 'cashier', {
        client_uuid: 'test-uuid-bad-empties',
        customer_id: null,
        channel: 'counter',
        items: [{product_id: gas6.id, quantity: 1, empties_returned: 2}],
        discount: 0,
        paid_amount: 2000,
        payment_method: 'cash',
      }),
    ).toThrow(/ne peuvent pas dépasser/);
  });

  it('restores stock, empties, deposits, customer balances, payments, and cash session on cancelSaleFn', () => {
    const db = getDb();
    const gas6 = db.products.find((p) => p.id === 'prod-gas-6-petro')!;
    const cust = db.customers.find((c) => c.id === 'cust-5')!;
    const openSession = db.cashSessions.find((cs) => cs.status === 'open')!;

    const startFull = gas6.qty_full;
    const startEmpty = gas6.qty_empty;
    const startCustHeld = cust.deposits_held;
    const startCash = openSession.expected_cash;

    const {sale} = createSaleFn(depotId, cashierEmail, 'cashier', {
      client_uuid: 'test-uuid-cancel-flow',
      customer_id: cust.id,
      channel: 'counter',
      items: [{product_id: gas6.id, quantity: 3, empties_returned: 1}],
      discount: 0,
      paid_amount: 30000, // 3*2000 + 2*12000 = 30 000
      payment_method: 'cash',
    });

    expect(gas6.qty_full).toBe(startFull - 3);
    expect(gas6.qty_empty).toBe(startEmpty + 1);
    expect(cust.deposits_held).toBe(startCustHeld + 24000);
    expect(openSession.expected_cash).toBe(startCash + 30000);

    const cancelled = cancelSaleFn(depotId, ownerEmail, 'owner', sale.id, 'Erreur de commande client');
    expect(cancelled.status).toBe('cancelled');
    expect(gas6.qty_full).toBe(startFull);
    expect(gas6.qty_empty).toBe(startEmpty);
    expect(cust.deposits_held).toBe(startCustHeld);
    expect(openSession.expected_cash).toBe(startCash);

    const dep = db.depositRecords.find((d) => d.sale_id === sale.id)!;
    expect(dep.status).toBe('refunded');

    const activeSalePayments = db.payments.filter((p) => p.sale_id === sale.id && !p.is_deleted);
    expect(activeSalePayments.length).toBe(0);

    const reversalMov = db.stockMovements.find(
      (sm) => sm.reference_id === sale.id && sm.type === 'cancel_reversal',
    );
    expect(reversalMov?.quantity).toBe(3);
  });

  it('prevents negative stock on manual adjustStockFn and records immutable StockMovement', () => {
    const db = getDb();
    const gas38 = db.products.find((p) => p.id === 'prod-gas-38-oryx')!;
    const initialFull = gas38.qty_full;

    expect(() =>
      adjustStockFn(depotId, ownerEmail, {
        product_id: gas38.id,
        state: 'full',
        delta: -(initialFull + 1),
        type: 'loss',
        reason: 'Test fuite impossible',
      }),
    ).toThrow(/ne peut pas être négatif/);

    const updated = adjustStockFn(depotId, ownerEmail, {
      product_id: gas38.id,
      state: 'full',
      delta: -1,
      type: 'loss',
      reason: 'Bouteille endommagée',
    });
    expect(updated.qty_full).toBe(initialFull - 1);
    expect(db.stockMovements[0].type).toBe('loss');
    expect(db.stockMovements[0].quantity).toBe(-1);
  });

  it('processes deposit return_only, refund_cash, and deduct_debt with surplus cash refund accurately', () => {
    const db = getDb();
    const gas6 = db.products.find((p) => p.id === 'prod-gas-6-petro')!;
    const cust = db.customers.find((c) => c.id === 'cust-5')!;
    cust.balance_due = 0; // Reset for deterministic debt test

    const openSession = db.cashSessions.find((cs) => cs.status === 'open')!;

    // Create credit sale of 5 000 FCFA (total_due) with 0 paid + 12 000 deposit on separate sale
    const creditSale = createSaleFn(depotId, cashierEmail, 'cashier', {
      client_uuid: 'test-uuid-credit-for-dep',
      customer_id: cust.id,
      channel: 'counter',
      items: [{product_id: 'prod-water-pack-15', quantity: 3, empties_returned: 0}],
      discount: 400,
      paid_amount: 0, // 3*1800 - 400 = 5 000 debt
      payment_method: 'cash',
    });
    expect(cust.balance_due).toBe(5000);

    const depSale = createSaleFn(depotId, cashierEmail, 'cashier', {
      client_uuid: 'test-uuid-dep-held',
      customer_id: cust.id,
      channel: 'counter',
      items: [{product_id: gas6.id, quantity: 1, empties_returned: 0}],
      discount: 0,
      paid_amount: 14000, // 2000 + 12000 deposit
      payment_method: 'cash',
    });

    const dep = db.depositRecords.find((d) => d.sale_id === depSale.sale.id)!;
    const emptyBefore = gas6.qty_empty;
    const cashBeforeRefund = openSession.expected_cash;

    // Deduct 12 000 deposit against 5 000 debt -> 5 000 settles creditSale, 7 000 refunded cash
    const closedDep = refundDepositFn(depotId, ownerEmail, dep.id, 'deduct_debt');
    expect(closedDep.status).toBe('refunded');
    expect(gas6.qty_empty).toBe(emptyBefore + 1);
    expect(cust.balance_due).toBe(0);
    expect(creditSale.sale.payment_status).toBe('unpaid');
    const updatedCreditSale = db.sales.find((s) => s.id === creditSale.sale.id)!;
    expect(updatedCreditSale.paid_amount).toBe(5000);
    expect(updatedCreditSale.payment_status).toBe('paid');
    expect(openSession.expected_cash).toBe(cashBeforeRefund - 7000);

    // Test return_only on a counter deposit
    const counterDepSale = createSaleFn(depotId, cashierEmail, 'cashier', {
      client_uuid: 'test-uuid-dep-return-only',
      customer_id: null,
      channel: 'counter',
      items: [{product_id: gas6.id, quantity: 1, empties_returned: 0}],
      discount: 0,
      paid_amount: 14000,
      payment_method: 'cash',
    });
    const counterDep = db.depositRecords.find((d) => d.sale_id === counterDepSale.sale.id)!;
    const cashAfterCounterSale = openSession.expected_cash;
    const returnedDep = refundDepositFn(depotId, ownerEmail, counterDep.id, 'return_only');
    expect(returnedDep.status).toBe('returned');
    expect(openSession.expected_cash).toBe(cashAfterCounterSale);
  });
});
