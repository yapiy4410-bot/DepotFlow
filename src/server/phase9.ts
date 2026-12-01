import {Type} from '@google/genai';
import {getAbidjanDateKey} from '../app/core/domain/format';
import {
  CreditRiskFactor,
  CreditRiskLevel,
  CreditScore,
  Customer,
  ForecastOverview,
  Restock,
  Role,
  StockForecast,
  SupplierOrderDraft,
  SupplierOrderLine,
} from '../app/core/domain/models';
import {hasPermission} from '../app/core/domain/permissions';
import {callGeminiJson, extractGroundedNumbers} from './ai';
import {ApiHttpError, checkAiQuota, incrementAiQuota, writeAuditLog} from './auth';
import {getDb, invalidateDashboardCache, saveDb} from './db';
import {receiveRestockFn} from './services';

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function roundTo5000(amount: number): number {
  if (amount <= 0) return 0;
  return Math.max(5000, Math.round(amount / 5000) * 5000);
}

// ---------- STOCKOUT FORECASTING (SECTION 19) ----------

export function computeStockForecastFn(
  depotId: string,
  trigger: 'scheduled' | 'manual' = 'manual',
  userEmail = 'system@depotflow.ci',
): ForecastOverview {
  const db = getDb();
  const depot = db.depots.find((d) => d.id === depotId && !d.is_deleted);
  if (!depot) {
    throw new ApiHttpError(404, 'DEPOT_NOT_FOUND', 'Dépôt introuvable.');
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const todayKey = getAbidjanDateKey(nowIso);
  const day7Ms = nowMs - 7 * 86400 * 1000;
  const day30Ms = nowMs - 30 * 86400 * 1000;

  const activeProducts = db.products.filter(
    (p) => p.depot_id === depotId && !p.is_deleted && p.is_active,
  );

  const completedSales = db.sales.filter(
    (s) => s.depot_id === depotId && !s.is_deleted && s.status === 'completed',
  );
  const saleMap = new Map(completedSales.map((s) => [s.id, s]));

  const computed: StockForecast[] = activeProducts.map((prod) => {
    let sold7 = 0;
    let sold30 = 0;
    let earliestSaleMs: number | null = null;

    for (const si of db.saleItems) {
      if (si.is_deleted || si.product_id !== prod.id) continue;
      const sale = saleMap.get(si.sale_id);
      if (!sale) continue;
      const saleMs = new Date(sale.date).getTime();
      if (Number.isNaN(saleMs)) continue;

      if (earliestSaleMs === null || saleMs < earliestSaleMs) {
        earliestSaleMs = saleMs;
      }
      if (saleMs >= day30Ms) {
        sold30 += si.quantity;
      }
      if (saleMs >= day7Ms) {
        sold7 += si.quantity;
      }
    }

    const dataDays =
      earliestSaleMs === null
        ? 0
        : Math.min(30, Math.max(1, Math.floor((nowMs - earliestSaleMs) / 86400000) + 1));

    const isReliable = dataDays >= 14;
    const reliabilityLabel: StockForecast['reliability_label'] = isReliable
      ? 'fiable'
      : 'estimation peu fiable';

    const dailyVelocity =
      sold30 > 0 ? Number((sold30 / Math.max(1, Math.min(30, dataDays))).toFixed(2)) : 0;

    const daysUntilStockout =
      dailyVelocity > 0 ? Number((prod.qty_full / dailyVelocity).toFixed(1)) : null;

    const threshold = prod.low_stock_threshold ?? depot.low_stock_default;
    let riskStatus: StockForecast['risk_status'] = 'ok';
    if (prod.qty_full <= threshold || (daysUntilStockout !== null && daysUntilStockout <= 3)) {
      riskStatus = 'critical';
    } else if (daysUntilStockout !== null && daysUntilStockout <= 7) {
      riskStatus = 'soon';
    }

    const targetStock = Math.max(threshold * 2, Math.ceil(dailyVelocity * 10));
    const rawNeed = Math.max(0, targetStock - prod.qty_full);

    let suggestedQty = 0;
    let emptiesToSend = 0;
    let newBottlesNeeded = 0;

    if (prod.is_returnable) {
      const safetyNeed = Math.max(0, threshold - prod.qty_full);
      if (rawNeed > 0 && (riskStatus !== 'ok' || prod.qty_empty > 0)) {
        if (safetyNeed > 0) {
          suggestedQty = Math.max(safetyNeed, Math.min(rawNeed, prod.qty_empty));
        } else {
          suggestedQty = Math.min(rawNeed, prod.qty_empty);
        }
        emptiesToSend = Math.min(suggestedQty, prod.qty_empty);
        newBottlesNeeded = Math.max(0, suggestedQty - emptiesToSend);
      }
    } else {
      if (rawNeed > 0 && (riskStatus !== 'ok' || rawNeed >= threshold)) {
        suggestedQty = rawNeed;
      }
    }

    const estimatedCost =
      suggestedQty * prod.cost_price + newBottlesNeeded * prod.deposit_amount;

    return {
      id: `fc-${depotId}-${prod.id}`,
      depot_id: depotId,
      product_id: prod.id,
      product_name: prod.name,
      category: prod.category,
      brand: prod.brand,
      size: prod.size,
      is_returnable: prod.is_returnable,
      cost_price: prod.cost_price,
      deposit_amount: prod.deposit_amount,
      qty_full: prod.qty_full,
      qty_empty: prod.qty_empty,
      low_stock_threshold: threshold,
      sold_7d: sold7,
      sold_30d: sold30,
      data_days: dataDays,
      is_reliable: isReliable,
      reliability_label: reliabilityLabel,
      daily_velocity: dailyVelocity,
      days_until_stockout: daysUntilStockout,
      risk_status: riskStatus,
      target_stock: targetStock,
      raw_need: rawNeed,
      empties_available: prod.qty_empty,
      empties_to_send: emptiesToSend,
      new_bottles_needed: newBottlesNeeded,
      suggested_qty: suggestedQty,
      estimated_cost: estimatedCost,
      computed_at: nowIso,
      forecast_date_key: todayKey,
      is_deleted: false,
      deleted_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
  });

  const riskOrder: Record<StockForecast['risk_status'], number> = {
    critical: 0,
    soon: 1,
    ok: 2,
  };
  computed.sort(
    (a, b) =>
      riskOrder[a.risk_status] - riskOrder[b.risk_status] ||
      b.suggested_qty - a.suggested_qty ||
      (a.days_until_stockout ?? 9999) - (b.days_until_stockout ?? 9999),
  );

  db.stockForecasts = [
    ...db.stockForecasts.filter((f) => f.depot_id !== depotId),
    ...computed,
  ];

  if (trigger === 'manual') {
    writeAuditLog({
      depot_id: depotId,
      user_email: userEmail,
      action: 'COMPUTE_STOCK_FORECAST',
      entity: 'StockForecast',
      entity_id: depotId,
      before: null,
      after: {
        products_count: computed.length,
        critical_count: computed.filter((f) => f.risk_status === 'critical').length,
        unreliable_count: computed.filter((f) => !f.is_reliable).length,
      },
    });
  }

  saveDb();
  return formatForecastOverview(computed, todayKey);
}

function formatForecastOverview(items: StockForecast[], todayKey: string): ForecastOverview {
  const lastComputedAt =
    items.length > 0 ? items[0].computed_at : null;
  return {
    last_computed_at: lastComputedAt,
    forecast_date_key: todayKey,
    total_products: items.length,
    critical_count: items.filter((f) => f.risk_status === 'critical').length,
    soon_count: items.filter((f) => f.risk_status === 'soon').length,
    unreliable_count: items.filter((f) => !f.is_reliable).length,
    total_suggested_units: items.reduce((a, f) => a + f.suggested_qty, 0),
    total_estimated_cost: items.reduce((a, f) => a + f.estimated_cost, 0),
    items,
  };
}

export function getForecastOverviewFn(depotId: string): ForecastOverview {
  const db = getDb();
  const todayKey = getAbidjanDateKey();
  const existing = db.stockForecasts.filter(
    (f) => f.depot_id === depotId && !f.is_deleted && f.forecast_date_key === todayKey,
  );
  if (existing.length > 0) {
    return formatForecastOverview(existing, todayKey);
  }
  return computeStockForecastFn(depotId, 'scheduled', 'nightly-cron@depotflow.ci');
}

export function runNightlyForecastAllDepotsFn(force = false): {
  depots_processed: number;
  forecasts_updated: number;
} {
  const db = getDb();
  const todayKey = getAbidjanDateKey();
  let depotsProcessed = 0;
  let forecastsUpdated = 0;

  for (const depot of db.depots) {
    if (depot.is_deleted) continue;
    const alreadyToday = db.stockForecasts.some(
      (f) => f.depot_id === depot.id && !f.is_deleted && f.forecast_date_key === todayKey,
    );
    if (!alreadyToday || force) {
      const overview = computeStockForecastFn(depot.id, 'scheduled', 'nightly-cron@depotflow.ci');
      depotsProcessed += 1;
      forecastsUpdated += overview.total_products;
    }
  }
  return {depots_processed: depotsProcessed, forecasts_updated: forecastsUpdated};
}

// ---------- AI SUPPLIER ORDER MESSAGE & HUMAN VALIDATION GATE ----------

export function findUngroundedNumbers(text: string, groundedSource: unknown): number[] {
  const allowed = extractGroundedNumbers(groundedSource);
  const normalized = text
    .replace(/\u00A0|\u202F/g, ' ')
    .replace(/(\d{1,3}(?: \d{3})+)/g, (m) => m.replace(/ /g, ''));
  const matches = normalized.match(/\d+(?:[.,]\d+)?/g) ?? [];
  const ungrounded: number[] = [];
  for (const raw of matches) {
    const val = Number(raw.replace(',', '.'));
    if (!Number.isFinite(val)) continue;
    if (!allowed.has(val) && !allowed.has(Math.round(val))) {
      ungrounded.push(val);
    }
  }
  return ungrounded;
}

export type OrderMessageGeneratorFn = (contextPayload: {
  depot_name: string;
  depot_city: string;
  depot_phone: string;
  supplier_name: string;
  date: string;
  items: {
    product_name: string;
    qty_to_order: number;
    empties_to_send: number;
    unit_cost_fcfa: number;
    line_cost_fcfa: number;
  }[];
  total_units: number;
  total_empties_to_send: number;
  estimated_total_cost_fcfa: number;
}) => Promise<string>;

async function callGeminiOrderMessageGenerator(
  contextPayload: Parameters<OrderMessageGeneratorFn>[0],
): Promise<string> {
  const systemInstruction = `Tu es l'assistant achats du dépôt DepotFlow en Côte d'Ivoire.
Rédige un message de commande fournisseur professionnel, clair et poli en français (prêt pour WhatsApp ou e-mail).
RÈGLES IMPÉRATIVES :
- Utilise EXCLUSIVEMENT les nombres exacts présents dans le JSON fourni (quantités commandées, vides échangées, coûts unitaires et totaux en FCFA, date, téléphone).
- N'invente JAMAIS aucun chiffre, remise, délai en heures ou montant absent du JSON.
- Mentionne clairement le nombre de bouteilles vides disponibles que le dépôt renvoie pour échange lorsqu'il est supérieur à 0.
- Indique la date et les coordonnées du dépôt pour confirmation.`;

  const parsed = await callGeminiJson<{message?: string}>({
    contents: `Génère le message de commande pour ce bon :\n${JSON.stringify(contextPayload)}`,
    systemInstruction,
    contextLabel: 'Impossible de générer le message de commande IA',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        message: {
          type: Type.STRING,
          description: 'Le message complet prêt à être relu, validé et envoyé au fournisseur.',
        },
      },
    },
  });
  const msg = (parsed.message || '').trim();
  if (!msg) {
    throw new ApiHttpError(502, 'AI_EMPTY_RESPONSE', 'Message de commande vide renvoyé par l\'IA.');
  }
  return msg;
}

export async function createSupplierOrderDraftFn(
  depotId: string,
  userEmail: string,
  payload: {
    supplier_id: string;
    items: {product_id: string; qty_to_order: number; empties_to_send?: number}[];
  },
  customGenerator?: OrderMessageGeneratorFn,
): Promise<SupplierOrderDraft> {
  const db = getDb();
  const depot = db.depots.find((d) => d.id === depotId && !d.is_deleted);
  if (!depot) {
    throw new ApiHttpError(404, 'DEPOT_NOT_FOUND', 'Dépôt introuvable.');
  }
  const supplier = db.suppliers.find(
    (s) => s.id === payload.supplier_id && s.depot_id === depotId && !s.is_deleted,
  );
  if (!supplier) {
    throw new ApiHttpError(404, 'SUPPLIER_NOT_FOUND', 'Fournisseur introuvable.');
  }
  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    throw new ApiHttpError(400, 'EMPTY_ORDER', 'Sélectionnez au moins un produit à commander.');
  }

  const overview = getForecastOverviewFn(depotId);
  const forecastMap = new Map(overview.items.map((f) => [f.product_id, f]));

  const orderLines: SupplierOrderLine[] = [];
  for (const row of payload.items) {
    const prod = db.products.find(
      (p) => p.id === row.product_id && p.depot_id === depotId && !p.is_deleted && p.is_active,
    );
    if (!prod) {
      throw new ApiHttpError(404, 'PRODUCT_NOT_FOUND', 'Produit sélectionné introuvable.');
    }
    const qtyToOrder = Math.max(0, Math.round(Number(row.qty_to_order) || 0));
    if (qtyToOrder <= 0) continue;

    const requestedEmpties =
      row.empties_to_send !== undefined
        ? Math.max(0, Math.round(Number(row.empties_to_send) || 0))
        : Math.min(qtyToOrder, prod.qty_empty);
    const emptiesToSend = prod.is_returnable
      ? Math.min(qtyToOrder, prod.qty_empty, requestedEmpties)
      : 0;
    const newShells = prod.is_returnable ? Math.max(0, qtyToOrder - emptiesToSend) : 0;
    const lineCost = qtyToOrder * prod.cost_price + newShells * prod.deposit_amount;
    const fc = forecastMap.get(prod.id);

    orderLines.push({
      product_id: prod.id,
      product_name: prod.name,
      qty_to_order: qtyToOrder,
      empties_to_send: emptiesToSend,
      qty_empty_available: prod.qty_empty,
      unit_cost: prod.cost_price,
      line_cost: lineCost,
      days_until_stockout: fc?.days_until_stockout ?? null,
      is_reliable: fc?.is_reliable ?? false,
    });
  }

  if (orderLines.length === 0) {
    throw new ApiHttpError(
      400,
      'ZERO_QUANTITY_ORDER',
      'Toutes les quantités à commander sont nulles.',
    );
  }

  const totalUnits = orderLines.reduce((a, l) => a + l.qty_to_order, 0);
  const totalEmpties = orderLines.reduce((a, l) => a + l.empties_to_send, 0);
  const estimatedTotalCost = orderLines.reduce((a, l) => a + l.line_cost, 0);
  const todayKey = getAbidjanDateKey();

  const groundedContext = {
    depot_name: depot.name,
    depot_city: depot.city,
    depot_phone: depot.phone,
    supplier_name: supplier.name,
    date: todayKey,
    items: orderLines.map((l) => ({
      product_name: l.product_name,
      qty_to_order: l.qty_to_order,
      empties_to_send: l.empties_to_send,
      unit_cost_fcfa: l.unit_cost,
      line_cost_fcfa: l.line_cost,
    })),
    total_units: totalUnits,
    total_empties_to_send: totalEmpties,
    estimated_total_cost_fcfa: estimatedTotalCost,
  };

  if (!customGenerator) {
    checkAiQuota(userEmail, 25);
  }
  const generator = customGenerator ?? callGeminiOrderMessageGenerator;
  const aiMessage = await generator(groundedContext);
  if (!customGenerator) {
    incrementAiQuota(userEmail, 25);
  }

  const ungrounded = findUngroundedNumbers(aiMessage, groundedContext);
  if (ungrounded.length > 0) {
    throw new ApiHttpError(
      502,
      'AI_UNGROUNDED_OUTPUT',
      `Le brouillon IA contenait des chiffres non vérifiés (${ungrounded.join(', ')}). Régénérez le message.`,
    );
  }

  const now = new Date().toISOString();
  const draft: SupplierOrderDraft = {
    id: makeId('ord'),
    depot_id: depotId,
    supplier_id: supplier.id,
    supplier_name: supplier.name,
    supplier_phone: supplier.phone,
    items: orderLines,
    total_units: totalUnits,
    total_empties_to_send: totalEmpties,
    estimated_total_cost: estimatedTotalCost,
    ai_message: aiMessage,
    status: 'draft',
    generated_by: userEmail,
    approved_by: null,
    approved_at: null,
    sent_channel: null,
    restock_id: null,
    is_deleted: false,
    deleted_at: null,
    created_at: now,
    updated_at: now,
  };

  db.supplierOrderDrafts.unshift(draft);
  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'GENERATE_SUPPLIER_ORDER_DRAFT',
    entity: 'SupplierOrderDraft',
    entity_id: draft.id,
    before: null,
    after: {
      supplier: supplier.name,
      total_units: totalUnits,
      total_empties_to_send: totalEmpties,
      estimated_total_cost: estimatedTotalCost,
      status: 'draft',
    },
  });
  saveDb();
  return draft;
}

export function approveAndSendSupplierOrderFn(
  depotId: string,
  orderId: string,
  userEmail: string,
  payload: {ai_message?: string; sent_channel?: 'whatsapp' | 'manual'},
): SupplierOrderDraft {
  const db = getDb();
  const draft = db.supplierOrderDrafts.find(
    (o) => o.id === orderId && o.depot_id === depotId && !o.is_deleted,
  );
  if (!draft) {
    throw new ApiHttpError(404, 'ORDER_DRAFT_NOT_FOUND', 'Brouillon de commande introuvable.');
  }
  if (draft.status === 'cancelled') {
    throw new ApiHttpError(409, 'ORDER_CANCELLED', 'Cette commande a été annulée.');
  }
  if (payload.ai_message !== undefined) {
    const cleanMsg = String(payload.ai_message).trim();
    if (cleanMsg.length < 10) {
      throw new ApiHttpError(400, 'MESSAGE_TOO_SHORT', 'Le message fournisseur est trop court.');
    }
    draft.ai_message = cleanMsg;
  }

  const now = new Date().toISOString();
  const beforeStatus = draft.status;
  draft.status = 'sent';
  draft.approved_by = userEmail;
  draft.approved_at = now;
  draft.sent_channel = payload.sent_channel === 'whatsapp' ? 'whatsapp' : 'manual';
  draft.updated_at = now;

  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'APPROVE_SEND_SUPPLIER_ORDER',
    entity: 'SupplierOrderDraft',
    entity_id: draft.id,
    before: {status: beforeStatus},
    after: {
      status: draft.status,
      approved_by: userEmail,
      sent_channel: draft.sent_channel,
    },
  });
  saveDb();
  return draft;
}

export function convertOrderDraftToRestockFn(
  depotId: string,
  orderId: string,
  userEmail: string,
  paidAmountInput?: number,
): {order: SupplierOrderDraft; restock: Restock} {
  const db = getDb();
  const draft = db.supplierOrderDrafts.find(
    (o) => o.id === orderId && o.depot_id === depotId && !o.is_deleted,
  );
  if (!draft) {
    throw new ApiHttpError(404, 'ORDER_DRAFT_NOT_FOUND', 'Brouillon de commande introuvable.');
  }
  if (draft.status !== 'sent') {
    throw new ApiHttpError(
      409,
      'APPROVAL_REQUIRED',
      'Validez et envoyez la commande avant de réceptionner l\'approvisionnement.',
    );
  }

  const paidAmount =
    paidAmountInput !== undefined
      ? Math.max(0, Math.round(Number(paidAmountInput) || 0))
      : draft.estimated_total_cost;

  const restock = receiveRestockFn(depotId, userEmail, {
    supplier_id: draft.supplier_id,
    paid_amount: paidAmount,
    items: draft.items.map((l) => ({
      product_id: l.product_id,
      qty_full_received: l.qty_to_order,
      qty_empty_sent: l.empties_to_send,
      unit_cost: l.unit_cost,
    })),
  });

  const now = new Date().toISOString();
  draft.status = 'converted';
  draft.restock_id = restock.id;
  draft.updated_at = now;

  invalidateDashboardCache(depotId);
  computeStockForecastFn(depotId, 'scheduled', userEmail);
  saveDb();
  return {order: draft, restock};
}

// ---------- CREDIT RISK SCORE (SECTION 19) ----------

export function computeCreditScoreFn(depotId: string, customer: Customer): CreditScore {
  const db = getDb();
  const depot = db.depots.find((d) => d.id === depotId && !d.is_deleted);
  const debtOverdueDays = depot?.debt_overdue_days ?? 14;
  const depositOverdueDays = depot?.deposit_overdue_days ?? 30;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const custSales = db.sales.filter(
    (s) =>
      s.depot_id === depotId &&
      !s.is_deleted &&
      s.status === 'completed' &&
      s.customer_id === customer.id,
  );
  const custPayments = db.payments.filter(
    (p) => p.depot_id === depotId && !p.is_deleted && p.customer_id === customer.id,
  );
  const heldDeposits = db.depositRecords.filter(
    (d) =>
      d.depot_id === depotId &&
      !d.is_deleted &&
      d.customer_id === customer.id &&
      d.status === 'held',
  );

  let utilizationRatio = 0;
  if (customer.credit_limit > 0) {
    utilizationRatio = customer.balance_due / customer.credit_limit;
  } else if (customer.balance_due > 0) {
    utilizationRatio = 2;
  }

  let limitDelta = 12;
  let limitImpact: CreditRiskFactor['impact'] = 'positive';
  let limitDetail = 'Aucune dette en cours par rapport au plafond autorisé.';
  if (customer.is_blocked) {
    limitDelta = -35;
    limitImpact = 'negative';
    limitDetail = `Compte marqué bloqué manuellement (solde ${customer.balance_due} FCFA).`;
  } else if (utilizationRatio > 1) {
    limitDelta = -28;
    limitImpact = 'negative';
    limitDetail = `Plafond dépassé (${Math.round(utilizationRatio * 100)} % utilisés : ${customer.balance_due} / ${customer.credit_limit} FCFA).`;
  } else if (utilizationRatio >= 0.7) {
    limitDelta = -14;
    limitImpact = 'negative';
    limitDetail = `Utilisation élevée du plafond (${Math.round(utilizationRatio * 100)} % : ${customer.balance_due} / ${customer.credit_limit} FCFA).`;
  } else if (customer.balance_due > 0) {
    limitDelta = -4;
    limitImpact = 'neutral';
    limitDetail = `Encours maîtrisé à ${Math.round(utilizationRatio * 100)} % du plafond (${customer.balance_due} FCFA).`;
  }

  const openSales = custSales.filter((s) => s.paid_amount < s.total_due);
  let overdueCount = 0;
  let maxOverdueDays = 0;
  for (const s of openSales) {
    const ageDays = Math.floor((nowMs - new Date(s.date).getTime()) / 86400000);
    if (ageDays > debtOverdueDays) {
      overdueCount += 1;
      if (ageDays > maxOverdueDays) maxOverdueDays = ageDays;
    }
  }
  const totalBilled = custSales.reduce((a, s) => a + s.total_due, 0);
  const repaymentPct =
    totalBilled > 0
      ? Math.max(0, Math.min(100, Math.round(((totalBilled - customer.balance_due) / totalBilled) * 100)))
      : 100;
  const debtPaymentsCount = custPayments.filter((p) => p.type === 'debt_payment').length;

  let paymentDelta = 10;
  let paymentImpact: CreditRiskFactor['impact'] = 'positive';
  let paymentDetail =
    custSales.length > 0
      ? `${repaymentPct} % des factures réglées sur ${custSales.length} vente(s), sans retard > ${debtOverdueDays} j.`
      : 'Aucun incident de paiement enregistré.';

  if (overdueCount > 0) {
    paymentDelta = -Math.min(35, 16 + overdueCount * 6 + Math.floor((maxOverdueDays - debtOverdueDays) / 3));
    paymentImpact = 'negative';
    paymentDetail = `${overdueCount} facture(s) impayée(s) en retard jusqu'à ${maxOverdueDays} j (seuil ${debtOverdueDays} j).`;
  } else if (repaymentPct < 60 && customer.balance_due > 0) {
    paymentDelta = -16;
    paymentImpact = 'negative';
    paymentDetail = `Taux de règlement limité à ${repaymentPct} % sur ${custSales.length} vente(s).`;
  } else if (debtPaymentsCount > 0 && customer.balance_due === 0) {
    paymentDelta = 14;
    paymentImpact = 'positive';
    paymentDetail = `Historique fiable : ${debtPaymentsCount} règlement(s) de dette honoré(s) (100 % soldé).`;
  }

  let overdueDeposits = 0;
  for (const dep of heldDeposits) {
    const ageDays = Math.floor((nowMs - new Date(dep.created_at).getTime()) / 86400000);
    if (ageDays > depositOverdueDays) overdueDeposits += 1;
  }

  let activityDelta = 4;
  let activityImpact: CreditRiskFactor['impact'] = 'neutral';
  let activityDetail = `${custSales.length} commande(s) enregistrée(s) · ${heldDeposits.length} consigne(s) active(s).`;

  if (overdueDeposits > 0) {
    activityDelta = -12;
    activityImpact = 'negative';
    activityDetail = `${overdueDeposits} consigne(s) non retournée(s) depuis plus de ${depositOverdueDays} j.`;
  } else if (custSales.length >= 4 && customer.balance_due === 0) {
    activityDelta = 10;
    activityImpact = 'positive';
    activityDetail = `Client régulier (${custSales.length} ventes, CA ${totalBilled} FCFA) avec consignes à jour.`;
  } else if (custSales.length === 0) {
    activityDelta = -3;
    activityImpact = 'neutral';
    activityDetail = 'Nouveau client sans historique d\'achat suffisant.';
  }

  const rawScore = 76 + limitDelta + paymentDelta + activityDelta;
  const score = Math.max(5, Math.min(98, Math.round(rawScore)));

  const riskLevel: CreditRiskLevel =
    score >= 72 ? 'low' : score >= 45 ? 'medium' : 'high';
  const riskLabel =
    riskLevel === 'low'
      ? 'Risque faible'
      : riskLevel === 'medium'
        ? 'Risque modéré'
        : 'Risque élevé';

  const weightedFactors: {factor: CreditRiskFactor; weight: number}[] = [
    {
      weight: Math.abs(limitDelta),
      factor: {
        key: 'credit_utilization',
        label: 'Utilisation du plafond',
        impact: limitImpact,
        detail: limitDetail,
      },
    },
    {
      weight: Math.abs(paymentDelta),
      factor: {
        key: 'payment_track_record',
        label: 'Régularité & retards',
        impact: paymentImpact,
        detail: paymentDetail,
      },
    },
    {
      weight: Math.abs(activityDelta),
      factor: {
        key: 'deposits_and_activity',
        label: 'Consignes & fidélité',
        impact: activityImpact,
        detail: activityDetail,
      },
    },
  ];

  weightedFactors.sort((a, b) => b.weight - a.weight);
  const factors = weightedFactors.slice(0, 3).map((w) => w.factor);

  const baseDefault =
    customer.type === 'business' ? 100000 : customer.type === 'restaurant' ? 60000 : 25000;
  const volumeBenchmark = totalBilled > 0 ? Math.round(totalBilled * 0.45) : baseDefault;
  let suggestedCreditLimit: number;
  if (customer.is_blocked) {
    suggestedCreditLimit = 0;
  } else if (riskLevel === 'low') {
    suggestedCreditLimit = Math.min(
      300000,
      roundTo5000(Math.max(customer.credit_limit, volumeBenchmark, baseDefault)),
    );
  } else if (riskLevel === 'medium') {
    suggestedCreditLimit = roundTo5000(
      Math.max(15000, Math.min(customer.credit_limit || baseDefault, Math.max(15000, volumeBenchmark))),
    );
  } else {
    suggestedCreditLimit = roundTo5000(
      Math.max(
        10000,
        Math.min(
          customer.credit_limit > 0 ? Math.round(customer.credit_limit * 0.5) : 15000,
          25000,
        ),
      ),
    );
  }

  return {
    risk_level: riskLevel,
    risk_label: riskLabel,
    score,
    factors,
    suggested_credit_limit: suggestedCreditLimit,
    computed_at: nowIso,
    restricted: false,
  };
}

export function sanitizeCreditScoreForRole(creditScore: CreditScore, role: Role): CreditScore {
  if (hasPermission(role, 'view_credit_details')) {
    return creditScore;
  }
  return {
    risk_level: creditScore.risk_level,
    risk_label: creditScore.risk_label,
    restricted: true,
  };
}

export function enrichCustomerWithCreditScore(
  depotId: string,
  customer: Customer,
  role: Role,
): Customer {
  const full = computeCreditScoreFn(depotId, customer);
  return {
    ...customer,
    credit_score: sanitizeCreditScoreForRole(full, role),
  };
}

export function applySuggestedCreditLimitFn(
  depotId: string,
  customerId: string,
  userEmail: string,
  role: Role,
  explicitLimit?: number,
): Customer {
  if (!hasPermission(role, 'view_credit_details')) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Seul le gérant ou le propriétaire peut appliquer une suggestion de plafond.',
    );
  }
  const db = getDb();
  const cust = db.customers.find(
    (c) => c.id === customerId && c.depot_id === depotId && !c.is_deleted,
  );
  if (!cust) {
    throw new ApiHttpError(404, 'CUSTOMER_NOT_FOUND', 'Client introuvable.');
  }

  const cs = computeCreditScoreFn(depotId, cust);
  const nextLimit =
    explicitLimit !== undefined
      ? Math.max(0, Math.round(Number(explicitLimit) || 0))
      : (cs.suggested_credit_limit ?? cust.credit_limit);

  const beforeLimit = cust.credit_limit;
  cust.credit_limit = nextLimit;
  cust.updated_at = new Date().toISOString();

  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'APPLY_SUGGESTED_CREDIT_LIMIT',
    entity: 'Customer',
    entity_id: cust.id,
    before: {credit_limit: beforeLimit},
    after: {
      credit_limit: nextLimit,
      credit_score: cs.score,
      risk_level: cs.risk_level,
    },
  });

  invalidateDashboardCache(depotId);
  saveDb();
  return enrichCustomerWithCreditScore(depotId, cust, role);
}
