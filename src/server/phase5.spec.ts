import {beforeEach, describe, expect, it} from 'vitest';
import {hasPermission} from '../app/core/domain/permissions';
import {
  askAssistantFn,
  buildServerAggregates,
  extractGroundedNumbers,
  generateAIReportFn,
  mapGeminiError,
  parseGeminiJsonPayload,
} from './ai';
import {getDb, resetDemoDb} from './db';
import {
  adjustStockFn,
  checkLowStockFn,
  createSaleFn,
  getReportsSummaryFn,
  runScheduledAlertsAllDepotsFn,
} from './services';

describe('Phase 5 Backend — Alertes stock, IA ancrée, Rapports & Audit Owner', () => {
  const depotId = 'depot-abengourou-1';
  const ownerEmail = 'owner@depotflow.ci';

  beforeEach(() => {
    resetDemoDb();
  });

  it('triggers immediate low_stock / out_of_stock alert on threshold crossing and deduplicates scheduled checks', () => {
    const db = getDb();
    const product = db.products.find((p) => p.id === 'prod-gas-12-petro')!;
    product.low_stock_threshold = 5;

    // Reduce stock to 6 (above threshold 5) -> no alert yet for this product
    adjustStockFn(depotId, ownerEmail, {
      product_id: product.id,
      state: 'full',
      delta: -(product.qty_full - 6),
      type: 'adjustment',
      reason: 'Calibration test seuil',
    });

    const beforeNotifs = db.notifications.filter(
      (n) => n.depot_id === depotId && n.title.includes(product.name),
    );
    expect(beforeNotifs.length).toBe(0);

    // Sell 2 units -> qty_full drops to 4 (<= 5) -> immediate low_stock alert for owner + manager
    createSaleFn(depotId, ownerEmail, 'owner', {
      client_uuid: 'phase5-threshold-sale-1',
      channel: 'counter',
      items: [{product_id: product.id, quantity: 2, empties_returned: 2}],
      discount: 0,
      paid_amount: 10400,
      payment_method: 'cash',
    });

    const afterLowNotifs = db.notifications.filter(
      (n) => n.depot_id === depotId && n.type === 'low_stock' && n.title.includes(product.name),
    );
    expect(afterLowNotifs.length).toBeGreaterThanOrEqual(1);
    expect(afterLowNotifs[0].message).toContain('4');

    // Scheduled runner must not duplicate same-day identical alerts
    const countBeforeScheduled = db.notifications.length;
    const sched = runScheduledAlertsAllDepotsFn();
    expect(sched.depots_checked).toBeGreaterThanOrEqual(1);
    expect(db.notifications.length).toBe(countBeforeScheduled);

    // Sell remaining 4 units -> qty_full = 0 -> immediate out_of_stock alert
    createSaleFn(depotId, ownerEmail, 'owner', {
      client_uuid: 'phase5-threshold-sale-2',
      channel: 'counter',
      items: [{product_id: product.id, quantity: 4, empties_returned: 4}],
      discount: 0,
      paid_amount: 20800,
      payment_method: 'cash',
    });

    const outNotifs = db.notifications.filter(
      (n) => n.depot_id === depotId && n.type === 'out_of_stock' && n.title.includes(product.name),
    );
    expect(outNotifs.length).toBeGreaterThanOrEqual(1);

    // Manual re-check yields 0 new duplicates
    const dupes = checkLowStockFn(depotId);
    expect(dupes.length).toBe(0);
  });

  it('computes daily, weekly, and monthly reports matching exact Section 5 profit formula and breakdowns', () => {
    const daily = getReportsSummaryFn(depotId, 'daily');
    const weekly = getReportsSummaryFn(depotId, 'weekly');
    const monthly = getReportsSummaryFn(depotId, 'monthly');

    expect(daily.period_start_label).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    expect(weekly.period_start_label).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    expect(monthly.period_end_label).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);

    for (const r of [daily, weekly, monthly]) {
      expect(r.net_profit).toBe(
        r.gross_margin - r.expenses_total - r.commissions_total - r.losses_cost,
      );
      const expenseSum = Object.values(r.expenses_by_category).reduce((a, b) => a + b, 0);
      expect(expenseSum).toBe(r.expenses_total);
    }

    expect(monthly.sales_count).toBeGreaterThanOrEqual(weekly.sales_count);
    expect(weekly.sales_count).toBeGreaterThanOrEqual(daily.sales_count);
    expect(monthly.revenue_excl_deposit).toBeGreaterThanOrEqual(weekly.revenue_excl_deposit);
  });

  it('builds strictly grounded AI aggregates without customer PII and handles missing GEMINI_API_KEY honestly', async () => {
    const aggregates = buildServerAggregates(depotId);
    const jsonStr = JSON.stringify(aggregates);

    // Must not leak Ivorian phone numbers to the LLM
    expect(jsonStr).not.toContain('+225');

    // Today aggregate net profit must equal daily report net profit
    const dailyReport = getReportsSummaryFn(depotId, 'daily');
    expect(aggregates.periode_aujourd_hui.benefice_net_fcfa).toBe(dailyReport.net_profit);
    expect(aggregates.periode_aujourd_hui.ca_fcfa).toBe(dailyReport.revenue_excl_deposit);

    const nums = extractGroundedNumbers(aggregates);
    expect(nums.has(dailyReport.net_profit)).toBe(true);
    expect(nums.has(aggregates.situation_tresorerie.total_dettes_clients_fcfa)).toBe(true);

    // Validation on short questions
    await expect(askAssistantFn(depotId, ownerEmail, 'ok')).rejects.toThrow(/question plus précise/);

    // If GEMINI_API_KEY is absent in test env, must fail with AI_NOT_CONFIGURED (never fake data)
    const prevKey = process.env['GEMINI_API_KEY'];
    delete process.env['GEMINI_API_KEY'];
    try {
      await expect(
        askAssistantFn(depotId, ownerEmail, 'Quel est mon bénéfice aujourd\'hui ?'),
      ).rejects.toThrow(/GEMINI_API_KEY/);
      await expect(generateAIReportFn(depotId, ownerEmail)).rejects.toThrow(/GEMINI_API_KEY/);
    } finally {
      if (prevKey !== undefined) process.env['GEMINI_API_KEY'] = prevKey;
    }
  });

  it('restricts audit log permission strictly to the owner role', () => {
    expect(hasPermission('owner', 'view_audit_log')).toBe(true);
    expect(hasPermission('manager', 'view_audit_log')).toBe(false);
    expect(hasPermission('cashier', 'view_audit_log')).toBe(false);
    expect(hasPermission('driver', 'view_audit_log')).toBe(false);
  });

  it('parses fenced Gemini JSON cleanly, rejects HTML payloads, and maps upstream errors to French', () => {
    const parsed = parseGeminiJsonPayload<{summary: string}>(
      '```json\n{"summary":"CA 250000 FCFA"}\n```',
    );
    expect(parsed.summary).toBe('CA 250000 FCFA');

    expect(() => parseGeminiJsonPayload('<!doctype html><html></html>')).toThrow(/HTML/);

    const err503 = mapGeminiError(
      new Error('{"error":{"code":503,"status":"UNAVAILABLE"}}'),
      "L'assistant IA n'a pas pu répondre",
    );
    expect(err503.status).toBe(503);
    expect(err503.code).toBe('AI_OVERLOADED');
    expect(err503.message).toContain('saturé');

    const errHtml = mapGeminiError(
      new SyntaxError(`Unexpected token '<', "<!doctype "... is not valid JSON`),
      "L'assistant IA n'a pas pu répondre",
    );
    expect(errHtml.code).toBe('AI_UPSTREAM_HTML');
    expect(errHtml.message).toContain('HTML');
  });
});
