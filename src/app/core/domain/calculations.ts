import {Driver, PaymentStatus, Product} from './models';

export interface SaleItemInput {
  product_id: string;
  quantity: number;
  empties_returned: number;
}

export interface ComputedSaleItem {
  product_id: string;
  product_name: string;
  quantity: number;
  unit_price: number;
  unit_cost: number;
  empties_returned: number;
  deposits_charged: number;
  line_total: number;
}

export interface ComputedSaleTotals {
  items: ComputedSaleItem[];
  subtotal: number;
  discount: number;
  discount_percent: number;
  deposit_total: number;
  total_due: number;
  cogs: number;
  gross_margin: number;
}

export function computeSaleTotals(
  rawItems: SaleItemInput[],
  discountInput: number,
  productsById: Map<string, Product>,
): ComputedSaleTotals {
  const discount = Math.max(0, Math.round(discountInput || 0));
  let subtotal = 0;
  let depositTotal = 0;
  let cogs = 0;
  const computedItems: ComputedSaleItem[] = [];

  for (const raw of rawItems) {
    const product = productsById.get(raw.product_id);
    if (!product) {
      throw new Error(`Produit introuvable (${raw.product_id}).`);
    }
    const qty = Math.max(0, Math.round(raw.quantity));
    if (qty <= 0) {
      throw new Error(`La quantité pour ${product.name} doit être supérieure à zéro.`);
    }

    const emptiesReturned = product.is_returnable
      ? Math.min(qty, Math.max(0, Math.round(raw.empties_returned || 0)))
      : 0;
    const unreturnedQty = product.is_returnable ? Math.max(0, qty - emptiesReturned) : 0;
    const depositsCharged = unreturnedQty * Math.round(product.deposit_amount);
    const lineMerchandise = qty * Math.round(product.sale_price);
    const lineTotal = lineMerchandise + depositsCharged;

    subtotal += lineMerchandise;
    depositTotal += depositsCharged;
    cogs += qty * Math.round(product.cost_price);

    computedItems.push({
      product_id: product.id,
      product_name: product.name,
      quantity: qty,
      unit_price: Math.round(product.sale_price),
      unit_cost: Math.round(product.cost_price),
      empties_returned: emptiesReturned,
      deposits_charged: depositsCharged,
      line_total: lineTotal,
    });
  }

  const effectiveDiscount = Math.min(discount, subtotal);
  const totalDue = Math.max(0, subtotal - effectiveDiscount + depositTotal);
  const discountPercent = subtotal > 0 ? (effectiveDiscount / subtotal) * 100 : 0;
  // La consigne n'est jamais un revenu : la marge brute exclut la consigne.
  const grossMargin = subtotal - effectiveDiscount - cogs;

  return {
    items: computedItems,
    subtotal,
    discount: effectiveDiscount,
    discount_percent: Number(discountPercent.toFixed(2)),
    deposit_total: depositTotal,
    total_due: totalDue,
    cogs,
    gross_margin: grossMargin,
  };
}

export function computePaymentStatus(paidAmount: number, totalDue: number): PaymentStatus {
  const paid = Math.max(0, Math.round(paidAmount));
  const due = Math.max(0, Math.round(totalDue));
  if (paid >= due) return 'paid';
  if (paid > 0) return 'partial';
  return 'unpaid';
}

export function computeWeightedAverageCost(
  currentQty: number,
  currentCost: number,
  receivedQty: number,
  unitCost: number,
): number {
  const safeCurrentQty = Math.max(0, Math.round(currentQty));
  const safeReceivedQty = Math.max(0, Math.round(receivedQty));
  const totalQty = safeCurrentQty + safeReceivedQty;
  if (totalQty <= 0) return Math.round(unitCost);
  const weighted =
    (safeCurrentQty * Math.round(currentCost) + safeReceivedQty * Math.round(unitCost)) /
    totalQty;
  return Math.round(weighted);
}

export function computeExpectedCash(
  openingFloat: number,
  cashReceipts: number,
  cashExpenses: number,
  cashDepositRefunds: number,
): number {
  return (
    Math.round(openingFloat) +
    Math.round(cashReceipts) -
    Math.round(cashExpenses) -
    Math.round(cashDepositRefunds)
  );
}

export function computeNetProfit(
  grossMargin: number,
  expensesTotal: number,
  driverCommissions: number,
  lossesCost: number,
): number {
  return (
    Math.round(grossMargin) -
    Math.round(expensesTotal) -
    Math.round(driverCommissions) -
    Math.round(lossesCost)
  );
}

export function computeDriverCommission(
  driver: Pick<Driver, 'commission_type' | 'commission_value'>,
  deliveryFee: number,
  saleTotal: number,
): number {
  if (driver.commission_type === 'fixed') {
    return Math.round(driver.commission_value);
  }
  const base = deliveryFee > 0 ? deliveryFee : saleTotal;
  return Math.round((base * driver.commission_value) / 100);
}

export function normalizePhoneCI(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('225') && digits.length === 13) {
    return digits.slice(3);
  }
  return digits;
}

export function isValidPhoneCI(phone: string): boolean {
  const local = normalizePhoneCI(phone);
  return /^\d{10}$/.test(local);
}

export function formatPhoneCI(phone: string): string {
  const local = normalizePhoneCI(phone);
  if (local.length !== 10) return phone;
  return `+225 ${local.slice(0, 2)} ${local.slice(2, 4)} ${local.slice(4, 6)} ${local.slice(6, 8)} ${local.slice(8, 10)}`;
}
