import {describe, expect, it} from 'vitest';
import {
  computeDriverCommission,
  computeExpectedCash,
  computeNetProfit,
  computePaymentStatus,
  computeSaleTotals,
  computeWeightedAverageCost,
  isValidPhoneCI,
} from './calculations';
import {formatDateCI, formatFCFA} from './format';
import {Product} from './models';
import {hasPermission} from './permissions';

describe('DepotFlow Domain Calculations & Permissions', () => {
  const sampleProducts = new Map<string, Product>([
    [
      'p1',
      {
        id: 'p1',
        depot_id: 'd1',
        name: 'Gaz 12,5 kg',
        category: 'gas',
        brand: 'Petro',
        size: '12,5 kg',
        sale_price: 5200,
        cost_price: 4550,
        deposit_amount: 18000,
        is_returnable: true,
        qty_full: 10,
        qty_empty: 5,
        low_stock_threshold: 3,
        is_favorite: true,
        is_active: true,
        image: null,
        is_deleted: false,
        deleted_at: null,
        created_at: '',
        updated_at: '',
      },
    ],
    [
      'p2',
      {
        id: 'p2',
        depot_id: 'd1',
        name: 'Pack Eau Awa',
        category: 'water',
        brand: 'Awa',
        size: '1,5 L',
        sale_price: 1800,
        cost_price: 1350,
        deposit_amount: 0,
        is_returnable: false,
        qty_full: 20,
        qty_empty: 0,
        low_stock_threshold: 5,
        is_favorite: true,
        is_active: true,
        image: null,
        is_deleted: false,
        deleted_at: null,
        created_at: '',
        updated_at: '',
      },
    ],
  ]);

  it('computes exchange without deposit vs missing empty with deposit (deposit excluded from gross margin)', () => {
    // 2 bottles, 1 empty returned -> 1 deposit charged (18 000 FCFA)
    const totals = computeSaleTotals(
      [
        {product_id: 'p1', quantity: 2, empties_returned: 1},
        {product_id: 'p2', quantity: 1, empties_returned: 0},
      ],
      500,
      sampleProducts,
    );

    expect(totals.subtotal).toBe(2 * 5200 + 1800); // 12 200
    expect(totals.deposit_total).toBe(18000);
    expect(totals.total_due).toBe(12200 - 500 + 18000); // 29 700
    expect(totals.cogs).toBe(2 * 4550 + 1350); // 10 450
    // Margin = (12 200 - 500) - 10 450 = 1 250 (deposit excluded!)
    expect(totals.gross_margin).toBe(1250);
  });

  it('computes payment statuses paid, partial, and unpaid accurately', () => {
    expect(computePaymentStatus(10000, 10000)).toBe('paid');
    expect(computePaymentStatus(4000, 10000)).toBe('partial');
    expect(computePaymentStatus(0, 10000)).toBe('unpaid');
  });

  it('computes weighted average cost on restock', () => {
    // 10 at 4500 + 10 at 4700 -> 4600
    expect(computeWeightedAverageCost(10, 4500, 10, 4700)).toBe(4600);
  });

  it('computes expected cash & net profit accurately', () => {
    expect(computeExpectedCash(25000, 80000, 10000, 12000)).toBe(83000);
    expect(computeNetProfit(45000, 12000, 3000, 2000)).toBe(28000);
  });

  it('computes fixed and percentage driver commissions', () => {
    expect(computeDriverCommission({commission_type: 'fixed', commission_value: 500}, 1000, 12000)).toBe(500);
    expect(computeDriverCommission({commission_type: 'percent', commission_value: 50}, 1000, 12000)).toBe(500);
  });

  it('validates 10-digit Cote dIvoire phone numbers and FCFA / Abidjan formatting', () => {
    expect(isValidPhoneCI('+225 07 08 11 22 33')).toBe(true);
    expect(isValidPhoneCI('0708112233')).toBe(true);
    expect(isValidPhoneCI('070811')).toBe(false);
    expect(formatFCFA(6500)).toBe('6 500 FCFA');
    expect(formatDateCI('2026-11-19T12:00:00Z')).toBe('19/11/2026');
  });

  it('enforces strict role permissions', () => {
    expect(hasPermission('owner', 'view_audit_log')).toBe(true);
    expect(hasPermission('manager', 'cancel_sale')).toBe(true);
    expect(hasPermission('manager', 'view_audit_log')).toBe(false);
    expect(hasPermission('cashier', 'create_sale')).toBe(true);
    expect(hasPermission('cashier', 'view_costs_profits')).toBe(false);
    expect(hasPermission('cashier', 'cancel_sale')).toBe(false);
    expect(hasPermission('driver', 'update_own_delivery')).toBe(true);
    expect(hasPermission('driver', 'create_sale')).toBe(false);
  });
});
