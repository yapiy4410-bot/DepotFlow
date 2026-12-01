import {describe, expect, it} from 'vitest';
import {resetDemoDb} from './db';
import {
  applySuggestedCreditLimitFn,
  approveAndSendSupplierOrderFn,
  computeCreditScoreFn,
  computeStockForecastFn,
  convertOrderDraftToRestockFn,
  createSupplierOrderDraftFn,
  enrichCustomerWithCreditScore,
  findUngroundedNumbers,
  runNightlyForecastAllDepotsFn,
  sanitizeCreditScoreForRole,
} from './phase9';
import {createSaleFn} from './services';

describe('Phase 9 — Prévisions, commande fournisseur et risque de crédit', () => {
  it('signale « estimation peu fiable » avec moins de 14 jours de données et fiable >= 14 jours', () => {
    const db = resetDemoDb();
    const now = Date.now();
    const recentDate = new Date(now - 4 * 86400 * 1000).toISOString();

    db.products.push({
      id: 'prod-new-short',
      depot_id: 'depot-abengourou-1',
      name: 'Gaz Test Court 6 kg',
      category: 'gas',
      brand: 'Petro',
      size: '6 kg',
      sale_price: 2000,
      cost_price: 1700,
      deposit_amount: 12000,
      is_returnable: true,
      qty_full: 6,
      qty_empty: 10,
      low_stock_threshold: 8,
      is_favorite: false,
      is_active: true,
      image: null,
      is_deleted: false,
      deleted_at: null,
      created_at: recentDate,
      updated_at: recentDate,
    });
    db.sales.push({
      id: 'sale-short-1',
      depot_id: 'depot-abengourou-1',
      number: 'V-SHORT-01',
      client_uuid: 'uuid-short-1',
      date: recentDate,
      customer_id: null,
      customer_name: 'Client comptoir',
      channel: 'counter',
      subtotal: 4000,
      discount: 0,
      deposit_total: 0,
      total_due: 4000,
      paid_amount: 4000,
      payment_status: 'paid',
      cogs: 3400,
      gross_margin: 600,
      status: 'completed',
      cancel_reason: null,
      cashier_email: 'caissier@depotflow.ci',
      cash_session_id: null,
      is_deleted: false,
      deleted_at: null,
      created_at: recentDate,
      updated_at: recentDate,
    });
    db.saleItems.push({
      id: 'si-short-1',
      depot_id: 'depot-abengourou-1',
      sale_id: 'sale-short-1',
      product_id: 'prod-new-short',
      product_name: 'Gaz Test Court 6 kg',
      quantity: 2,
      unit_price: 2000,
      unit_cost: 1700,
      empties_returned: 2,
      deposits_charged: 0,
      line_total: 4000,
      is_deleted: false,
      deleted_at: null,
    });

    const overview = computeStockForecastFn('depot-abengourou-1', 'manual', 'owner@depotflow.ci');
    const shortForecast = overview.items.find((f) => f.product_id === 'prod-new-short')!;
    const longForecast = overview.items.find((f) => f.product_id === 'prod-gas-6-petro')!;

    expect(shortForecast).toBeDefined();
    expect(shortForecast.data_days).toBeLessThan(14);
    expect(shortForecast.is_reliable).toBe(false);
    expect(shortForecast.reliability_label).toBe('estimation peu fiable');

    expect(longForecast).toBeDefined();
    expect(longForecast.data_days).toBeGreaterThanOrEqual(14);
    expect(longForecast.is_reliable).toBe(true);
    expect(longForecast.reliability_label).toBe('fiable');

    const secondRun = runNightlyForecastAllDepotsFn(false);
    expect(secondRun.depots_processed).toBe(0);
    const forcedRun = runNightlyForecastAllDepotsFn(true);
    expect(forcedRun.depots_processed).toBe(1);
  });

  it('calcule la quantité suggérée en tenant compte des vides disponibles', () => {
    const db = resetDemoDb();
    const oldDate = new Date(Date.now() - 20 * 86400 * 1000).toISOString();

    const makeProduct = (id: string, qtyEmpty: number) => ({
      id,
      depot_id: 'depot-abengourou-1',
      name: `Produit Vide Test ${id}`,
      category: 'gas' as const,
      brand: 'Oryx',
      size: '12,5 kg',
      sale_price: 5200,
      cost_price: 4550,
      deposit_amount: 18000,
      is_returnable: true,
      qty_full: 9,
      qty_empty: qtyEmpty,
      low_stock_threshold: 8,
      is_favorite: false,
      is_active: true,
      image: null,
      is_deleted: false,
      deleted_at: null,
      created_at: oldDate,
      updated_at: oldDate,
    });

    db.products.push(makeProduct('prod-many-empties', 14), makeProduct('prod-few-empties', 3));

    for (const pid of ['prod-many-empties', 'prod-few-empties']) {
      const sid = `sale-${pid}`;
      db.sales.push({
        id: sid,
        depot_id: 'depot-abengourou-1',
        number: `V-${pid}`,
        client_uuid: `uuid-${pid}`,
        date: oldDate,
        customer_id: null,
        customer_name: 'Comptoir',
        channel: 'counter',
        subtotal: 208000,
        discount: 0,
        deposit_total: 0,
        total_due: 208000,
        paid_amount: 208000,
        payment_status: 'paid',
        cogs: 182000,
        gross_margin: 26000,
        status: 'completed',
        cancel_reason: null,
        cashier_email: 'caissier@depotflow.ci',
        cash_session_id: null,
        is_deleted: false,
        deleted_at: null,
        created_at: oldDate,
        updated_at: oldDate,
      });
      db.saleItems.push({
        id: `si-${pid}`,
        depot_id: 'depot-abengourou-1',
        sale_id: sid,
        product_id: pid,
        product_name: `Produit Vide Test ${pid}`,
        quantity: 40,
        unit_price: 5200,
        unit_cost: 4550,
        empties_returned: 40,
        deposits_charged: 0,
        line_total: 208000,
        is_deleted: false,
        deleted_at: null,
      });
    }

    const overview = computeStockForecastFn('depot-abengourou-1', 'manual', 'owner@depotflow.ci');
    const fcMany = overview.items.find((f) => f.product_id === 'prod-many-empties')!;
    const fcFew = overview.items.find((f) => f.product_id === 'prod-few-empties')!;

    expect(fcMany.suggested_qty).toBeGreaterThan(fcFew.suggested_qty);
    expect(fcMany.empties_to_send).toBe(fcMany.suggested_qty);
    expect(fcFew.suggested_qty).toBe(3);
    expect(fcFew.empties_to_send).toBe(3);
  });

  it('génère un brouillon de commande IA vérifié sans jamais envoyer sans validation humaine', async () => {
    const db = resetDemoDb();
    const beforeQtyFull = db.products.find((p) => p.id === 'prod-gas-6-total')!.qty_full;
    const beforeQtyEmpty = db.products.find((p) => p.id === 'prod-gas-6-total')!.qty_empty;

    await expect(
      createSupplierOrderDraftFn(
        'depot-abengourou-1',
        'owner@depotflow.ci',
        {
          supplier_id: 'sup-1',
          items: [{product_id: 'prod-gas-6-total', qty_to_order: 10, empties_to_send: 10}],
        },
        async () => 'Bonjour, merci de livrer 10 bouteilles avec une remise de 99999 FCFA.',
      ),
    ).rejects.toThrowError(/chiffres non vérifiés/i);

    const draft = await createSupplierOrderDraftFn(
      'depot-abengourou-1',
      'owner@depotflow.ci',
      {
        supplier_id: 'sup-1',
        items: [{product_id: 'prod-gas-6-total', qty_to_order: 10, empties_to_send: 10}],
      },
      async (ctx) =>
        `Bonjour ${ctx.supplier_name}, commande du ${ctx.date} pour ${ctx.depot_name} : ${ctx.items[0].qty_to_order} x ${ctx.items[0].product_name} (${ctx.items[0].empties_to_send} vides rendues), total ${ctx.estimated_total_cost_fcfa} FCFA.`,
    );

    expect(draft.status).toBe('draft');
    expect(draft.approved_by).toBeNull();
    expect(draft.approved_at).toBeNull();
    expect(db.products.find((p) => p.id === 'prod-gas-6-total')!.qty_full).toBe(beforeQtyFull);
    expect(findUngroundedNumbers(draft.ai_message, {
      date: draft.ai_message.match(/\d{4}-\d{2}-\d{2}/)?.[0],
      qty: 10,
      name: 'Gaz TotalEnergies 6 kg',
      total: draft.estimated_total_cost,
    })).toEqual([]);

    const sent = approveAndSendSupplierOrderFn(
      'depot-abengourou-1',
      draft.id,
      'owner@depotflow.ci',
      {sent_channel: 'whatsapp'},
    );
    expect(sent.status).toBe('sent');
    expect(sent.approved_by).toBe('owner@depotflow.ci');
    expect(sent.approved_at).toBeTruthy();

    const converted = convertOrderDraftToRestockFn(
      'depot-abengourou-1',
      draft.id,
      'owner@depotflow.ci',
    );
    expect(converted.order.status).toBe('converted');
    expect(db.products.find((p) => p.id === 'prod-gas-6-total')!.qty_full).toBe(beforeQtyFull + 10);
    expect(db.products.find((p) => p.id === 'prod-gas-6-total')!.qty_empty).toBe(beforeQtyEmpty - 10);
  });

  it('calcule CreditScore (3 facteurs + plafond suggéré), restreint le cashier au seul niveau de risque et ne bloque jamais une vente', () => {
    const db = resetDemoDb();
    const highRiskCust = db.customers.find((c) => c.id === 'cust-1')!;
    highRiskCust.balance_due = 180000;
    highRiskCust.credit_limit = 120000;
    highRiskCust.is_blocked = false;
    const oldSaleDate = new Date(Date.now() - 25 * 86400 * 1000).toISOString();
    db.sales.push({
      id: 'sale-overdue-risk',
      depot_id: 'depot-abengourou-1',
      number: 'V-RETARD-99',
      client_uuid: 'uuid-overdue-99',
      date: oldSaleDate,
      customer_id: highRiskCust.id,
      customer_name: highRiskCust.name,
      channel: 'counter',
      subtotal: 120000,
      discount: 0,
      deposit_total: 0,
      total_due: 120000,
      paid_amount: 0,
      payment_status: 'unpaid',
      cogs: 90000,
      gross_margin: 30000,
      status: 'completed',
      cancel_reason: null,
      cashier_email: 'caissier@depotflow.ci',
      cash_session_id: null,
      is_deleted: false,
      deleted_at: null,
      created_at: oldSaleDate,
      updated_at: oldSaleDate,
    });

    const fullScore = computeCreditScoreFn('depot-abengourou-1', highRiskCust);
    expect(fullScore.risk_level).toBe('high');
    expect(fullScore.score).toBeDefined();
    expect(fullScore.factors?.length).toBe(3);
    expect(fullScore.suggested_credit_limit).toBeDefined();

    const ownerView = enrichCustomerWithCreditScore('depot-abengourou-1', highRiskCust, 'owner');
    const cashierView = sanitizeCreditScoreForRole(fullScore, 'cashier');
    expect(ownerView.credit_score?.factors?.length).toBe(3);
    expect(ownerView.credit_score?.suggested_credit_limit).toBeGreaterThan(0);
    expect(cashierView.risk_level).toBe('high');
    expect(cashierView.restricted).toBe(true);
    expect(cashierView.score).toBeUndefined();
    expect(cashierView.factors).toBeUndefined();
    expect(cashierView.suggested_credit_limit).toBeUndefined();

    expect(() =>
      applySuggestedCreditLimitFn('depot-abengourou-1', highRiskCust.id, 'caissier@depotflow.ci', 'cashier'),
    ).toThrowError(/propriétaire/i);

    const updatedCust = applySuggestedCreditLimitFn(
      'depot-abengourou-1',
      highRiskCust.id,
      'gerant@depotflow.ci',
      'manager',
    );
    expect(updatedCust.credit_limit).toBe(fullScore.suggested_credit_limit);

    const saleResult = createSaleFn('depot-abengourou-1', 'caissier@depotflow.ci', 'cashier', {
      client_uuid: 'uuid-high-risk-sale-nonblock',
      customer_id: highRiskCust.id,
      channel: 'counter',
      items: [{product_id: 'prod-gas-6-petro', quantity: 1, empties_returned: 1}],
      discount: 0,
      paid_amount: 0,
      payment_method: 'cash',
    });
    expect(saleResult.sale.status).toBe('completed');
    expect(saleResult.warning).toBeTruthy();
  });
});
