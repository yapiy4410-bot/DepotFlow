import {Type} from '@google/genai';
import {createHash, randomBytes} from 'node:crypto';
import {inflateSync} from 'node:zlib';
import {computeNetProfit} from '../app/core/domain/calculations';
import {formatFCFA, getAbidjanDateKey} from '../app/core/domain/format';
import {
  CertifiedStatement,
  CertifiedStatementMonthRow,
  CertifiedStatementPeriodMonths,
  CertifiedStatementSummaryTotals,
  ExpenseCategory,
  PublicStatementVerificationResult,
} from '../app/core/domain/models';
import {callGeminiJson} from './ai';
import {ApiHttpError, checkAiQuota, incrementAiQuota, writeAuditLog} from './auth';
import {getDb, saveDb} from './db';

export const CERTIFIED_STATEMENT_DISCLAIMER =
  'Document généré automatiquement par DepotFlow — non certifié par un expert-comptable.';

const MONTH_NAMES_FR = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];

function getMonthKeysWindow(monthsCount: CertifiedStatementPeriodMonths): {
  monthKeys: string[];
  monthSet: Set<string>;
  startLabel: string;
  endLabel: string;
  startIso: string;
  endIso: string;
} {
  const todayKey = getAbidjanDateKey();
  const [curYearStr, curMonthStr] = todayKey.split('-');
  const curYear = Number(curYearStr);
  const curMonthIdx = Number(curMonthStr) - 1; // 0..11

  const monthKeys: string[] = [];
  for (let offset = monthsCount - 1; offset >= 0; offset -= 1) {
    const totalMonths = curYear * 12 + curMonthIdx - offset;
    const y = Math.floor(totalMonths / 12);
    const m = ((totalMonths % 12) + 12) % 12;
    monthKeys.push(`${y}-${String(m + 1).padStart(2, '0')}`);
  }

  const startKey = `${monthKeys[0]}-01`;
  const startLabel = `${startKey.slice(8, 10)}/${startKey.slice(5, 7)}/${startKey.slice(0, 4)}`;
  const endLabel = `${todayKey.slice(8, 10)}/${todayKey.slice(5, 7)}/${todayKey.slice(0, 4)}`;

  return {
    monthKeys,
    monthSet: new Set(monthKeys),
    startLabel,
    endLabel,
    startIso: `${startKey}T00:00:00.000Z`,
    endIso: `${todayKey}T23:59:59.999Z`,
  };
}

function formatMonthLabelFR(monthKey: string): string {
  const [y, m] = monthKey.split('-');
  const idx = Math.max(0, Math.min(11, Number(m) - 1));
  return `${MONTH_NAMES_FR[idx]} ${y}`;
}

export interface CertifiedStatementPreview {
  depot_name: string;
  depot_city: string;
  depot_address: string;
  depot_phone: string;
  period_months: CertifiedStatementPeriodMonths;
  period_start_iso: string;
  period_end_iso: string;
  period_start_label: string;
  period_end_label: string;
  disclaimer: string;
  totals: CertifiedStatementSummaryTotals;
  monthly_breakdown: CertifiedStatementMonthRow[];
}

export function previewCertifiedStatementFn(
  depotId: string,
  periodMonths: CertifiedStatementPeriodMonths = 6,
): CertifiedStatementPreview {
  const db = getDb();
  const depot = db.depots.find((d) => d.id === depotId && !d.is_deleted);
  if (!depot) {
    throw new ApiHttpError(404, 'DEPOT_NOT_FOUND', 'Dépôt introuvable.');
  }

  const months: CertifiedStatementPeriodMonths = periodMonths === 12 ? 12 : 6;
  const win = getMonthKeysWindow(months);
  const getMonthKey = (iso: string) => getAbidjanDateKey(iso).slice(0, 7);

  const monthMap = new Map<string, CertifiedStatementMonthRow>();
  for (const mk of win.monthKeys) {
    monthMap.set(mk, {
      month_key: mk,
      month_label: formatMonthLabelFR(mk),
      sales_count: 0,
      revenue_excl_deposit: 0,
      deposits_charged: 0,
      cogs: 0,
      gross_margin: 0,
      expenses_total: 0,
      commissions_total: 0,
      losses_cost: 0,
      net_profit: 0,
    });
  }

  const periodSales = db.sales.filter(
    (s) =>
      s.depot_id === depotId &&
      !s.is_deleted &&
      s.status === 'completed' &&
      win.monthSet.has(getMonthKey(s.date)),
  );
  const saleIds = new Set(periodSales.map((s) => s.id));

  for (const s of periodSales) {
    const mk = getMonthKey(s.date);
    const row = monthMap.get(mk);
    if (!row) continue;
    row.sales_count += 1;
    row.revenue_excl_deposit += s.subtotal - s.discount;
    row.deposits_charged += s.deposit_total;
    row.cogs += s.cogs;
    row.gross_margin += s.gross_margin;
  }

  const expensesByCategory: Record<ExpenseCategory, number> = {
    loyer: 0,
    transport: 0,
    salaire: 0,
    électricité: 0,
    carburant: 0,
    entretien: 0,
    autre: 0,
  };

  for (const e of db.expenses) {
    if (e.depot_id !== depotId || e.is_deleted) continue;
    const mk = getMonthKey(e.date);
    if (!win.monthSet.has(mk)) continue;
    const row = monthMap.get(mk);
    if (row) row.expenses_total += e.amount;
    expensesByCategory[e.category] = (expensesByCategory[e.category] ?? 0) + e.amount;
  }

  for (const d of db.deliveries) {
    if (
      d.depot_id !== depotId ||
      d.is_deleted ||
      d.status !== 'delivered' ||
      !d.delivered_at
    ) {
      continue;
    }
    const mk = getMonthKey(d.delivered_at);
    const row = monthMap.get(mk);
    if (row) row.commissions_total += d.driver_commission;
  }

  for (const sm of db.stockMovements) {
    if (
      sm.depot_id !== depotId ||
      sm.is_deleted ||
      sm.type !== 'loss' ||
      sm.quantity >= 0
    ) {
      continue;
    }
    const mk = getMonthKey(sm.date);
    const row = monthMap.get(mk);
    if (row) row.losses_cost += Math.abs(sm.quantity) * sm.unit_cost;
  }

  const monthlyBreakdown: CertifiedStatementMonthRow[] = win.monthKeys.map((mk) => {
    const row = monthMap.get(mk)!;
    row.net_profit = computeNetProfit(
      row.gross_margin,
      row.expenses_total,
      row.commissions_total,
      row.losses_cost,
    );
    return row;
  });

  const paymentTotals = {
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
      win.monthSet.has(getMonthKey(p.date))
    ) {
      paymentTotals[p.method] += p.amount;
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

  const salesCount = monthlyBreakdown.reduce((acc, r) => acc + r.sales_count, 0);
  const revenueExclDeposit = monthlyBreakdown.reduce((acc, r) => acc + r.revenue_excl_deposit, 0);
  const depositsCharged = monthlyBreakdown.reduce((acc, r) => acc + r.deposits_charged, 0);
  const cogs = monthlyBreakdown.reduce((acc, r) => acc + r.cogs, 0);
  const grossMargin = monthlyBreakdown.reduce((acc, r) => acc + r.gross_margin, 0);
  const expensesTotal = monthlyBreakdown.reduce((acc, r) => acc + r.expenses_total, 0);
  const commissionsTotal = monthlyBreakdown.reduce((acc, r) => acc + r.commissions_total, 0);
  const lossesCost = monthlyBreakdown.reduce((acc, r) => acc + r.losses_cost, 0);
  const netProfit = computeNetProfit(grossMargin, expensesTotal, commissionsTotal, lossesCost);

  // Aggregate balances only — zero individual client names/phones/details
  const customerDebtsTotal = db.customers
    .filter((c) => c.depot_id === depotId && !c.is_deleted)
    .reduce((acc, c) => acc + c.balance_due, 0);
  const depositsHeldTotal = db.depositRecords
    .filter((d) => d.depot_id === depotId && !d.is_deleted && d.status === 'held')
    .reduce((acc, d) => acc + d.amount, 0);
  const supplierDebtsTotal = db.suppliers
    .filter((s) => s.depot_id === depotId && !s.is_deleted)
    .reduce((acc, s) => acc + s.balance_owed, 0);

  return {
    depot_name: depot.name,
    depot_city: depot.city,
    depot_address: depot.address,
    depot_phone: depot.phone,
    period_months: months,
    period_start_iso: win.startIso,
    period_end_iso: win.endIso,
    period_start_label: win.startLabel,
    period_end_label: win.endLabel,
    disclaimer: CERTIFIED_STATEMENT_DISCLAIMER,
    totals: {
      sales_count: salesCount,
      revenue_excl_deposit: revenueExclDeposit,
      deposits_charged: depositsCharged,
      cogs,
      gross_margin: grossMargin,
      expenses_total: expensesTotal,
      commissions_total: commissionsTotal,
      losses_cost: lossesCost,
      net_profit: netProfit,
      cash_collected: paymentTotals.cash,
      mobile_money_collected: paymentTotals.mobile_money,
      bank_collected: paymentTotals.bank,
      other_collected: paymentTotals.other,
      expenses_by_category: expensesByCategory,
      products_breakdown: Array.from(productStatsMap.values()).sort(
        (a, b) => b.revenue - a.revenue,
      ),
      customer_debts_total: customerDebtsTotal,
      deposits_held_total: depositsHeldTotal,
      supplier_debts_total: supplierDebtsTotal,
    },
    monthly_breakdown: monthlyBreakdown,
  };
}

export async function generateCertifiedStatementAiDraftFn(
  depotId: string,
  userEmail: string,
  periodMonths: CertifiedStatementPeriodMonths = 6,
): Promise<{ai_summary: string}> {
  checkAiQuota(userEmail, 20);
  const preview = previewCertifiedStatementFn(depotId, periodMonths);

  const groundedPayload = {
    depot: preview.depot_name,
    ville: preview.depot_city,
    periode_mois: preview.period_months,
    du: preview.period_start_label,
    au: preview.period_end_label,
    ventes_validees: preview.totals.sales_count,
    ca_hors_consignes_fcfa: preview.totals.revenue_excl_deposit,
    cout_achat_cogs_fcfa: preview.totals.cogs,
    marge_brute_fcfa: preview.totals.gross_margin,
    depenses_fcfa: preview.totals.expenses_total,
    commissions_livreurs_fcfa: preview.totals.commissions_total,
    pertes_valorisees_fcfa: preview.totals.losses_cost,
    benefice_net_fcfa: preview.totals.net_profit,
    encaissements_especes_fcfa: preview.totals.cash_collected,
    encaissements_mobile_money_fcfa: preview.totals.mobile_money_collected,
    encaissements_banque_fcfa: preview.totals.bank_collected,
    consignes_facturees_hors_ca_fcfa: preview.totals.deposits_charged,
    evolution_mensuelle: preview.monthly_breakdown.map((m) => ({
      mois: m.month_label,
      ventes: m.sales_count,
      ca_fcfa: m.revenue_excl_deposit,
      benefice_net_fcfa: m.net_profit,
    })),
  };

  const systemInstruction = `Tu es l'assistant financier de DepotFlow qui rédige un court paragraphe de synthèse analytique pour un relevé de revenus de dépôt de gaz et d'eau destiné à une banque ou un partenaire financier en Côte d'Ivoire.
RÈGLES STRICTES :
- Rédige UN SEUL paragraphe fluide en français professionnel (3 à 5 phrases maximum, sans puces ni markdown).
- Utilise EXCLUSIVEMENT les nombres exacts présents dans le JSON fourni. N'invente ni n'extrapole jamais aucun chiffre absent du JSON.
- Mentionne la période (${preview.period_months} mois), le nombre de ventes validées, le chiffre d'affaires hors consignes, la marge brute, le total des charges et le bénéfice net estimé en FCFA.
- Ne cite aucun nom ou donnée personnelle de client.`;

  const parsed = await callGeminiJson<{ai_summary: string}>({
    contents: `Données financières vérifiées du dépôt :\n${JSON.stringify(groundedPayload)}`,
    systemInstruction,
    contextLabel: "Impossible de générer la synthèse IA du relevé",
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        ai_summary: {
          type: Type.STRING,
          description: 'Paragraphe de synthèse financière de 3 à 5 phrases en français.',
        },
      },
    },
  });

  incrementAiQuota(userEmail, 20);
  return {
    ai_summary: (parsed.ai_summary || '').trim(),
  };
}

export function buildCertifiedStatementCanonicalPayload(params: {
  reference_number: string;
  verification_code: string;
  depot_id: string;
  depot_name: string;
  period_months: CertifiedStatementPeriodMonths;
  period_start_label: string;
  period_end_label: string;
  totals: CertifiedStatementSummaryTotals;
  monthly_breakdown: CertifiedStatementMonthRow[];
  ai_summary: string;
  disclaimer: string;
  generated_at: string;
}): string {
  return JSON.stringify({
    schema: 'depotflow-certified-statement-v1',
    reference_number: params.reference_number,
    verification_code: params.verification_code,
    depot_id: params.depot_id,
    depot_name: params.depot_name,
    period_months: params.period_months,
    period_start_label: params.period_start_label,
    period_end_label: params.period_end_label,
    totals: params.totals,
    monthly_breakdown: params.monthly_breakdown,
    ai_summary: params.ai_summary,
    disclaimer: params.disclaimer,
    generated_at: params.generated_at,
  });
}

export function computeStatementSha256(canonicalPayload: string): string {
  return createHash('sha256').update(canonicalPayload, 'utf8').digest('hex');
}

export function issueCertifiedStatementFn(
  depotId: string,
  userEmail: string,
  input: {
    period_months?: number;
    ai_summary?: string;
    reviewed_confirmed?: boolean;
  },
): CertifiedStatement {
  if (!input.reviewed_confirmed) {
    throw new ApiHttpError(
      400,
      'AI_REVIEW_REQUIRED',
      'Vous devez relire et valider le paragraphe de synthèse IA avant de générer le relevé.',
    );
  }
  const cleanAiSummary = String(input.ai_summary || '').trim();
  if (cleanAiSummary.length < 20) {
    throw new ApiHttpError(
      400,
      'INVALID_AI_SUMMARY',
      'Le paragraphe de synthèse relu doit contenir au moins 20 caractères.',
    );
  }

  const periodMonths: CertifiedStatementPeriodMonths = input.period_months === 12 ? 12 : 6;
  const preview = previewCertifiedStatementFn(depotId, periodMonths);
  const db = getDb();
  const now = new Date().toISOString();
  const year = getAbidjanDateKey().slice(0, 4);
  const existingCount = db.certifiedStatements.filter((s) => s.depot_id === depotId).length;
  const seq = String(existingCount + 1).padStart(4, '0');
  const referenceNumber = `REL-${year}-${seq}`;
  const verificationCode = `DFV-${randomBytes(5).toString('hex').toUpperCase()}`;

  const canonicalPayload = buildCertifiedStatementCanonicalPayload({
    reference_number: referenceNumber,
    verification_code: verificationCode,
    depot_id: depotId,
    depot_name: preview.depot_name,
    period_months: periodMonths,
    period_start_label: preview.period_start_label,
    period_end_label: preview.period_end_label,
    totals: preview.totals,
    monthly_breakdown: preview.monthly_breakdown,
    ai_summary: cleanAiSummary,
    disclaimer: CERTIFIED_STATEMENT_DISCLAIMER,
    generated_at: now,
  });

  const sha256Hash = computeStatementSha256(canonicalPayload);

  const statement: CertifiedStatement = {
    id: `cert-${Date.now()}-${randomBytes(3).toString('hex')}`,
    depot_id: depotId,
    reference_number: referenceNumber,
    verification_code: verificationCode,
    depot_name: preview.depot_name,
    depot_city: preview.depot_city,
    depot_address: preview.depot_address,
    depot_phone: preview.depot_phone,
    period_months: periodMonths,
    period_start_iso: preview.period_start_iso,
    period_end_iso: preview.period_end_iso,
    period_start_label: preview.period_start_label,
    period_end_label: preview.period_end_label,
    totals: preview.totals,
    monthly_breakdown: preview.monthly_breakdown,
    ai_summary: cleanAiSummary,
    ai_reviewed_by: userEmail,
    ai_reviewed_at: now,
    disclaimer: CERTIFIED_STATEMENT_DISCLAIMER,
    canonical_payload: canonicalPayload,
    sha256_hash: sha256Hash,
    status: 'active',
    generated_by: userEmail,
    revoked_at: null,
    revoked_by: null,
    revoke_reason: null,
    is_deleted: false,
    deleted_at: null,
    created_at: now,
    updated_at: now,
  };

  db.certifiedStatements.unshift(statement);
  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'ISSUE_CERTIFIED_STATEMENT',
    entity: 'CertifiedStatement',
    entity_id: statement.id,
    before: null,
    after: {
      reference_number: statement.reference_number,
      verification_code: statement.verification_code,
      period_months: statement.period_months,
      revenue_excl_deposit: statement.totals.revenue_excl_deposit,
      net_profit: statement.totals.net_profit,
      sha256_hash: statement.sha256_hash,
    },
  });
  saveDb();
  return statement;
}

export function listCertifiedStatementsFn(depotId: string): CertifiedStatement[] {
  const db = getDb();
  return db.certifiedStatements
    .filter((s) => s.depot_id === depotId && !s.is_deleted)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}

export function revokeCertifiedStatementFn(
  depotId: string,
  userEmail: string,
  statementId: string,
  reason: string,
): CertifiedStatement {
  const cleanReason = (reason || '').trim();
  if (cleanReason.length < 5) {
    throw new ApiHttpError(
      400,
      'INVALID_REVOKE_REASON',
      'Veuillez préciser un motif de révocation (minimum 5 caractères).',
    );
  }
  const db = getDb();
  const stmt = db.certifiedStatements.find(
    (s) => s.id === statementId && s.depot_id === depotId && !s.is_deleted,
  );
  if (!stmt) {
    throw new ApiHttpError(404, 'STATEMENT_NOT_FOUND', 'Relevé certifié introuvable.');
  }
  if (stmt.status === 'revoked') {
    return stmt;
  }

  const now = new Date().toISOString();
  const before = {status: stmt.status};
  stmt.status = 'revoked';
  stmt.revoked_at = now;
  stmt.revoked_by = userEmail;
  stmt.revoke_reason = cleanReason;
  stmt.updated_at = now;

  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'REVOKE_CERTIFIED_STATEMENT',
    entity: 'CertifiedStatement',
    entity_id: stmt.id,
    before,
    after: {status: 'revoked', revoke_reason: cleanReason},
  });
  saveDb();
  return stmt;
}

function pdfNormalize(text: string): string {
  return text
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/[’‘]/g, "'")
    .replace(/[«»]/g, '"')
    .replace(/[—–]/g, '-')
    .replace(/\s+/g, ' ');
}

export function extractPdfReadableText(pdfBuffer: Buffer): string {
  const parts: string[] = [];
  const rawLatin1 = pdfBuffer.toString('latin1');
  parts.push(rawLatin1);

  // Decompress any FlateDecode streams inside the PDF so numbers inside compressed streams are also inspected
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(rawLatin1)) !== null) {
    const streamRaw = Buffer.from(match[1], 'latin1');
    try {
      const inflated = inflateSync(streamRaw);
      parts.push(inflated.toString('latin1'));
    } catch {
      // Stream may already be uncompressed text or non-deflate
    }
  }

  // Extract PDF literal text strings `( ... )` and concatenate normalized readable tokens
  const combined = parts.join('\n');
  const literalChunks: string[] = [];
  const literalRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
  let litMatch: RegExpExecArray | null;
  while ((litMatch = literalRegex.exec(combined)) !== null) {
    literalChunks.push(
      litMatch[1]
        .replace(/\\([()\\])/g, '$1')
        .replace(/\\n/g, ' ')
        .replace(/\\r/g, ' '),
    );
  }
  return pdfNormalize(`${combined}\n${literalChunks.join(' ')}`);
}

export function verifyCertifiedStatementPublicFn(
  codeOrRef: string,
  opts?: {
    hash?: string;
    reported_totals?: Partial<
      Pick<
        CertifiedStatementSummaryTotals,
        | 'sales_count'
        | 'revenue_excl_deposit'
        | 'deposits_charged'
        | 'cogs'
        | 'gross_margin'
        | 'expenses_total'
        | 'commissions_total'
        | 'losses_cost'
        | 'net_profit'
      >
    >;
    pdf_base64?: string;
  },
): PublicStatementVerificationResult {
  const needle = String(codeOrRef || '').trim().toUpperCase();
  if (!needle) {
    return {
      found: false,
      valid: false,
      verdict: 'not_found',
      status_label: 'Introuvable',
      message: 'Code de vérification manquant.',
    };
  }

  const db = getDb();
  const stmt = db.certifiedStatements.find(
    (s) =>
      !s.is_deleted &&
      (s.verification_code.toUpperCase() === needle || s.reference_number.toUpperCase() === needle),
  );

  if (!stmt) {
    return {
      found: false,
      valid: false,
      verdict: 'not_found',
      status_label: 'Introuvable',
      message: `Aucun relevé certifié trouvé pour le code "${needle}".`,
    };
  }

  const publicStatementView: NonNullable<PublicStatementVerificationResult['statement']> = {
    reference_number: stmt.reference_number,
    verification_code: stmt.verification_code,
    depot_name: stmt.depot_name,
    depot_city: stmt.depot_city,
    period_months: stmt.period_months,
    period_start_label: stmt.period_start_label,
    period_end_label: stmt.period_end_label,
    generated_at: stmt.created_at,
    status: stmt.status,
    revoked_at: stmt.revoked_at,
    revoke_reason: stmt.revoke_reason,
    sha256_hash: stmt.sha256_hash,
    disclaimer: stmt.disclaimer,
    ai_summary: stmt.ai_summary,
    totals: stmt.totals,
    monthly_breakdown: stmt.monthly_breakdown,
  };

  if (stmt.status === 'revoked') {
    return {
      found: true,
      valid: false,
      verdict: 'revoked',
      status_label: 'Révoqué',
      message: `Ce relevé est révoqué${stmt.revoke_reason ? ` (${stmt.revoke_reason})` : ''} et ne doit plus être accepté.`,
      statement: publicStatementView,
    };
  }

  const mismatches: string[] = [];

  // 1. Server-side canonical SHA-256 recomputation check
  const recomputedHash = computeStatementSha256(stmt.canonical_payload);
  if (recomputedHash !== stmt.sha256_hash) {
    mismatches.push('Empreinte SHA-256 canonique interne divergente.');
  }

  // 2. Query / manual SHA-256 hash comparison
  if (opts?.hash && opts.hash.trim()) {
    const providedHash = opts.hash.trim().toLowerCase();
    if (providedHash !== stmt.sha256_hash.toLowerCase()) {
      mismatches.push('L’empreinte SHA-256 fournie ne correspond pas au relevé original.');
    }
  }

  // 3. Reported numeric totals comparison (detects any altered figure)
  if (opts?.reported_totals) {
    const checks: {
      key: keyof NonNullable<typeof opts.reported_totals>;
      label: string;
    }[] = [
      {key: 'sales_count', label: 'Nombre de ventes'},
      {key: 'revenue_excl_deposit', label: 'CA hors consignes'},
      {key: 'deposits_charged', label: 'Consignes facturées'},
      {key: 'cogs', label: "Coût d'achat (COGS)"},
      {key: 'gross_margin', label: 'Marge brute'},
      {key: 'expenses_total', label: 'Dépenses'},
      {key: 'commissions_total', label: 'Commissions livreurs'},
      {key: 'losses_cost', label: 'Pertes valorisées'},
      {key: 'net_profit', label: 'Bénéfice net estimé'},
    ];
    for (const c of checks) {
      const provided = opts.reported_totals[c.key];
      if (provided !== undefined && provided !== null && Number.isFinite(Number(provided))) {
        const expected = Number(stmt.totals[c.key]);
        if (Math.round(Number(provided)) !== Math.round(expected)) {
          mismatches.push(
            `${c.label} modifié : ${Math.round(Number(provided))} fourni vs ${Math.round(expected)} certifié.`,
          );
        }
      }
    }
  }

  // 4. Uploaded PDF file integrity check
  if (opts?.pdf_base64 && opts.pdf_base64.trim()) {
    const rawBase64 = opts.pdf_base64.replace(/^data:application\/pdf;base64,/i, '').trim();
    const pdfBuffer = Buffer.from(rawBase64, 'base64');
    if (pdfBuffer.length < 32 || !pdfBuffer.subarray(0, 5).toString('latin1').startsWith('%PDF-')) {
      mismatches.push('Le fichier transmis n’est pas un document PDF valide.');
    } else {
      const extractedText = extractPdfReadableText(pdfBuffer);
      const compactText = extractedText.replace(/\s+/g, '');

      if (!extractedText.toLowerCase().includes(stmt.sha256_hash.toLowerCase())) {
        mismatches.push('Empreinte SHA-256 absente ou modifiée dans le PDF.');
      }
      if (!extractedText.toUpperCase().includes(stmt.reference_number.toUpperCase())) {
        mismatches.push(`Référence ${stmt.reference_number} absente ou modifiée dans le PDF.`);
      }

      const requiredFigures: {label: string; valueText: string}[] = [
        {label: 'CA hors consignes', valueText: pdfNormalize(formatFCFA(stmt.totals.revenue_excl_deposit))},
        {label: 'Marge brute', valueText: pdfNormalize(formatFCFA(stmt.totals.gross_margin))},
        {label: 'Dépenses', valueText: pdfNormalize(formatFCFA(stmt.totals.expenses_total))},
        {label: 'Bénéfice net estimé', valueText: pdfNormalize(formatFCFA(stmt.totals.net_profit))},
        {label: 'Consignes facturées', valueText: pdfNormalize(formatFCFA(stmt.totals.deposits_charged))},
      ];
      for (const req of requiredFigures) {
        const compactNeedle = req.valueText.replace(/\s+/g, '');
        if (!compactText.includes(compactNeedle)) {
          mismatches.push(`Montant "${req.label}" modifié ou introuvable dans le PDF.`);
        }
      }
    }
  }

  if (mismatches.length > 0) {
    return {
      found: true,
      valid: false,
      verdict: 'tampered',
      status_label: 'Falsifié / Non conforme',
      message:
        'Échec de vérification : ce document ou ses chiffres ne correspondent pas au relevé original enregistré par DepotFlow.',
      mismatches,
      statement: publicStatementView,
    };
  }

  return {
    found: true,
    valid: true,
    verdict: 'authentic',
    status_label: 'Authentique — Actif',
    message:
      'Relevé authentique : empreinte SHA-256 et totaux conformes au registre DepotFlow (aucune donnée client exposée).',
    statement: publicStatementView,
  };
}
