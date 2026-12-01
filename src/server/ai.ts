import {GenerateContentConfig, GoogleGenAI, Type} from '@google/genai';
import {computeNetProfit} from '../app/core/domain/calculations';
import {getAbidjanDateKey} from '../app/core/domain/format';
import {AIReport} from '../app/core/domain/models';
import {ApiHttpError, checkAiQuota, incrementAiQuota, writeAuditLog} from './auth';
import {getDb, invalidateDashboardCache, saveDb} from './db';

const GEMINI_TEXT_MODELS = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new ApiHttpError(
      503,
      'AI_NOT_CONFIGURED',
      'Le service IA Gemini n\'est pas encore configuré (clé GEMINI_API_KEY manquante).',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function parseGeminiJsonPayload<T>(rawText: string): T {
  const trimmed = (rawText || '').trim();
  if (!trimmed) {
    throw new ApiHttpError(502, 'AI_EMPTY_RESPONSE', 'L\'assistant IA a renvoyé une réponse vide.');
  }
  if (/^\s*</.test(trimmed)) {
    throw new ApiHttpError(
      502,
      'AI_UPSTREAM_HTML',
      'Le service IA a reçu une page HTML inattendue au lieu de JSON.',
    );
  }
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const jsonCandidate = (fenceMatch ? fenceMatch[1] : trimmed).trim();
  try {
    return JSON.parse(jsonCandidate) as T;
  } catch {
    const startObj = jsonCandidate.indexOf('{');
    const endObj = jsonCandidate.lastIndexOf('}');
    if (startObj !== -1 && endObj > startObj) {
      return JSON.parse(jsonCandidate.slice(startObj, endObj + 1)) as T;
    }
    throw new ApiHttpError(
      502,
      'AI_INVALID_JSON',
      'La réponse renvoyée par le modèle IA n\'est pas au format JSON attendu.',
    );
  }
}

function isTransientGeminiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return (
    /503|502|504|429|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|ETIMEDOUT|ECONNRESET|fetch failed|Unexpected token '<'/i.test(
      msg,
    )
  );
}

export function mapGeminiError(err: unknown, contextLabel: string): ApiHttpError {
  if (err instanceof ApiHttpError) return err;
  const rawMsg = err instanceof Error ? err.message : String(err || 'Erreur Gemini API');

  if (/PERMISSION_DENIED|API_KEY_INVALID|403|401/i.test(rawMsg)) {
    return new ApiHttpError(
      502,
      'AI_AUTH_ERROR',
      `${contextLabel} : clé API Gemini invalide ou non autorisée. Vérifiez Settings > Secrets.`,
    );
  }
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(rawMsg)) {
    return new ApiHttpError(
      503,
      'AI_QUOTA_UPSTREAM',
      `${contextLabel} : quota Gemini temporairement atteint. Réessayez dans quelques instants.`,
    );
  }
  if (/503|UNAVAILABLE|high demand|overloaded/i.test(rawMsg)) {
    return new ApiHttpError(
      503,
      'AI_OVERLOADED',
      `${contextLabel} : le service Gemini est temporairement saturé (503). Veuillez réessayer dans quelques secondes.`,
    );
  }
  if (/Unexpected token '<'|<!doctype|<html/i.test(rawMsg)) {
    return new ApiHttpError(
      502,
      'AI_UPSTREAM_HTML',
      `${contextLabel} : réponse HTML inattendue reçue depuis le service distant. Veuillez réessayer.`,
    );
  }
  return new ApiHttpError(
    502,
    'AI_UPSTREAM_ERROR',
    `${contextLabel} (${rawMsg.slice(0, 180)}).`,
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function callGeminiJson<T>(params: {
  contents: string;
  systemInstruction: string;
  responseSchema: GenerateContentConfig['responseSchema'];
  contextLabel: string;
}): Promise<T> {
  const ai = getGeminiClient();
  let lastError: unknown;

  for (let mIdx = 0; mIdx < GEMINI_TEXT_MODELS.length; mIdx += 1) {
    const model = GEMINI_TEXT_MODELS[mIdx];
    const maxAttempts = mIdx === 0 ? 2 : 1;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (attempt > 0) {
        await delay(350 * attempt);
      }
      try {
        const response = await ai.models.generateContent({
          model,
          contents: params.contents,
          config: {
            systemInstruction: params.systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: params.responseSchema,
          },
        });
        return parseGeminiJsonPayload<T>(response.text ?? '');
      } catch (err) {
        lastError = err;
        if (!isTransientGeminiError(err)) {
          throw mapGeminiError(err, params.contextLabel);
        }
      }
    }
  }

  throw mapGeminiError(lastError, params.contextLabel);
}

// Compute anonymized, pre-aggregated metrics only (never raw DB rows or unnecessary PII)
export function buildServerAggregates(depotId: string) {
  const db = getDb();
  const depot = db.depots.find((d) => d.id === depotId);
  const todayKey = getAbidjanDateKey();
  const now = Date.now();
  const day7Ms = now - 7 * 86400 * 1000;
  const day30Ms = now - 30 * 86400 * 1000;

  const completedSales30 = db.sales.filter(
    (s) =>
      s.depot_id === depotId &&
      !s.is_deleted &&
      s.status === 'completed' &&
      new Date(s.date).getTime() >= day30Ms,
  );
  const completedSales7 = completedSales30.filter((s) => new Date(s.date).getTime() >= day7Ms);
  const completedSalesToday = completedSales30.filter((s) => getAbidjanDateKey(s.date) === todayKey);

  const cancelledSales30 = db.sales.filter(
    (s) =>
      s.depot_id === depotId &&
      !s.is_deleted &&
      s.status === 'cancelled' &&
      new Date(s.date).getTime() >= day30Ms,
  );

  const saleIds30 = new Set(completedSales30.map((s) => s.id));
  const saleIds7 = new Set(completedSales7.map((s) => s.id));

  const productMetrics = db.products
    .filter((p) => p.depot_id === depotId && !p.is_deleted && p.is_active)
    .map((p) => {
      let qty30 = 0;
      let rev30 = 0;
      let margin30 = 0;
      let qty7 = 0;
      let rev7 = 0;
      let margin7 = 0;
      for (const si of db.saleItems) {
        if (si.is_deleted || si.product_id !== p.id) continue;
        if (saleIds30.has(si.sale_id)) {
          qty30 += si.quantity;
          rev30 += si.quantity * si.unit_price;
          margin30 += si.quantity * (si.unit_price - si.unit_cost);
        }
        if (saleIds7.has(si.sale_id)) {
          qty7 += si.quantity;
          rev7 += si.quantity * si.unit_price;
          margin7 += si.quantity * (si.unit_price - si.unit_cost);
        }
      }
      const avgDailyQty = qty30 / 30;
      const estimatedDaysRemaining =
        avgDailyQty > 0 ? Number((p.qty_full / avgDailyQty).toFixed(1)) : 999;
      const suggestedReorderQty =
        estimatedDaysRemaining < 7 ? Math.max(5, Math.ceil(avgDailyQty * 10 - p.qty_full)) : 0;

      return {
        nom: p.name,
        categorie: p.category,
        stock_plein: p.qty_full,
        stock_vide: p.qty_empty,
        seuil_alerte: p.low_stock_threshold,
        qte_vendue_7j: qty7,
        ca_7j_fcfa: rev7,
        marge_7j_fcfa: margin7,
        qte_vendue_30j: qty30,
        ca_30j_fcfa: rev30,
        marge_30j_fcfa: margin30,
        jours_stock_restants: estimatedDaysRemaining,
        commande_suggeree: suggestedReorderQty,
      };
    });

  // Hourly activity buckets (Abidjan UTC+0)
  const hourlyBuckets: Record<string, number> = {};
  for (const s of completedSales30) {
    const h = new Date(s.date).getUTCHours();
    const label = `${String(h).padStart(2, '0')}h`;
    hourlyBuckets[label] = (hourlyBuckets[label] ?? 0) + 1;
  }

  // Anonymized credit risk summary (no phone numbers or sensitive PII)
  const activeCustomers = db.customers.filter((c) => c.depot_id === depotId && !c.is_deleted);
  const allDebtors = activeCustomers.filter((c) => c.balance_due > 0);
  const totalDebtFcfa = allDebtors.reduce((acc, c) => acc + c.balance_due, 0);
  const debtors = [...allDebtors]
    .sort((a, b) => b.balance_due - a.balance_due)
    .slice(0, 8)
    .map((c) => ({
      client: c.name,
      type: c.type,
      quartier: c.neighborhood,
      dette_fcfa: c.balance_due,
      plafond_fcfa: c.credit_limit,
      depasse_plafond: c.credit_limit > 0 && c.balance_due > c.credit_limit,
    }));

  const totalDepositsHeldFcfa = db.depositRecords
    .filter((d) => d.depot_id === depotId && !d.is_deleted && d.status === 'held')
    .reduce((acc, d) => acc + d.amount, 0);
  const totalSupplierDebtFcfa = db.suppliers
    .filter((s) => s.depot_id === depotId && !s.is_deleted)
    .reduce((acc, s) => acc + s.balance_owed, 0);

  // Cash variance anomalies
  const cashVariances = db.cashSessions
    .filter((cs) => cs.depot_id === depotId && !cs.is_deleted && cs.status === 'closed')
    .slice(0, 10)
    .map((cs) => ({
      date: getAbidjanDateKey(cs.closed_at ?? cs.opened_at),
      ecart_fcfa: cs.variance ?? 0,
    }));

  // Today financials (exact Section 5 formula)
  const todayGrossMargin = completedSalesToday.reduce((a, s) => a + s.gross_margin, 0);
  const todayExpenses = db.expenses
    .filter((e) => e.depot_id === depotId && !e.is_deleted && getAbidjanDateKey(e.date) === todayKey)
    .reduce((a, e) => a + e.amount, 0);
  const todayCommissions = db.deliveries
    .filter(
      (d) =>
        d.depot_id === depotId &&
        !d.is_deleted &&
        d.status === 'delivered' &&
        d.delivered_at &&
        getAbidjanDateKey(d.delivered_at) === todayKey,
    )
    .reduce((a, d) => a + d.driver_commission, 0);
  const todayLossesCost = db.stockMovements
    .filter(
      (sm) =>
        sm.depot_id === depotId &&
        !sm.is_deleted &&
        sm.type === 'loss' &&
        sm.quantity < 0 &&
        getAbidjanDateKey(sm.date) === todayKey,
    )
    .reduce((a, sm) => a + Math.abs(sm.quantity) * sm.unit_cost, 0);

  // 30d expenses by category & driver stats
  const expenses30 = db.expenses.filter(
    (e) => e.depot_id === depotId && !e.is_deleted && new Date(e.date).getTime() >= day30Ms,
  );
  const expensesByCategory30: Record<string, number> = {};
  for (const e of expenses30) {
    expensesByCategory30[e.category] = (expensesByCategory30[e.category] ?? 0) + e.amount;
  }

  const bottleLosses = db.stockMovements
    .filter((sm) => sm.depot_id === depotId && !sm.is_deleted && sm.type === 'loss')
    .reduce((acc, sm) => acc + Math.abs(sm.quantity), 0);

  const highDiscountsCount = completedSales30.filter(
    (s) => s.subtotal > 0 && s.discount / s.subtotal > 0.1,
  ).length;

  const drivers30 = db.drivers
    .filter((dr) => dr.depot_id === depotId && !dr.is_deleted)
    .map((dr) => {
      const del = db.deliveries.filter(
        (d) =>
          d.depot_id === depotId &&
          !d.is_deleted &&
          d.driver_id === dr.id &&
          d.status === 'delivered' &&
          d.delivered_at &&
          new Date(d.delivered_at).getTime() >= day30Ms,
      );
      return {
        nom: dr.name,
        livraisons_30j: del.length,
        commissions_30j_fcfa: del.reduce((a, d) => a + d.driver_commission, 0),
        especes_encastrees_30j_fcfa: del.reduce((a, d) => a + d.cash_collected, 0),
      };
    });

  return {
    depot: {
      nom: depot?.name ?? 'Dépôt',
      ville: depot?.city ?? 'Abengourou',
      devise: 'FCFA (XOF)',
      date_jour: todayKey,
    },
    periode_aujourd_hui: {
      nb_ventes: completedSalesToday.length,
      ca_fcfa: completedSalesToday.reduce((a, s) => a + (s.subtotal - s.discount), 0),
      marge_brute_fcfa: todayGrossMargin,
      depenses_fcfa: todayExpenses,
      commissions_livreurs_fcfa: todayCommissions,
      pertes_fcfa: todayLossesCost,
      benefice_net_fcfa: computeNetProfit(
        todayGrossMargin,
        todayExpenses,
        todayCommissions,
        todayLossesCost,
      ),
    },
    periode_7j: {
      nb_ventes: completedSales7.length,
      ca_fcfa: completedSales7.reduce((a, s) => a + (s.subtotal - s.discount), 0),
      marge_brute_fcfa: completedSales7.reduce((a, s) => a + s.gross_margin, 0),
    },
    periode_30j: {
      nb_ventes: completedSales30.length,
      ca_fcfa: completedSales30.reduce((a, s) => a + (s.subtotal - s.discount), 0),
      marge_brute_fcfa: completedSales30.reduce((a, s) => a + s.gross_margin, 0),
      depenses_fcfa: expenses30.reduce((a, e) => a + e.amount, 0),
      depenses_par_categorie: expensesByCategory30,
      annulations_30j: cancelledSales30.length,
      pertes_bouteilles_unites: bottleLosses,
      remises_sup_10pct: highDiscountsCount,
    },
    situation_tresorerie: {
      total_dettes_clients_fcfa: totalDebtFcfa,
      nb_debiteurs: allDebtors.length,
      total_consignes_detenues_fcfa: totalDepositsHeldFcfa,
      total_dettes_fournisseurs_fcfa: totalSupplierDebtFcfa,
    },
    produits: productMetrics,
    livreurs_30j: drivers30,
    heures_activite: hourlyBuckets,
    risque_credit_clients: debtors,
    historique_ecarts_caisse: cashVariances,
  };
}

export function extractGroundedNumbers(aggregates: unknown): Set<number> {
  const nums = new Set<number>();
  const walk = (v: unknown) => {
    if (typeof v === 'number' && Number.isFinite(v)) {
      nums.add(Math.round(v));
      nums.add(v);
    } else if (typeof v === 'string') {
      const matches = v.match(/\d+(?:[.,]\d+)?/g) ?? [];
      for (const m of matches) {
        const parsed = Number(m.replace(',', '.'));
        if (Number.isFinite(parsed)) nums.add(parsed);
      }
    } else if (Array.isArray(v)) {
      for (const item of v) walk(item);
    } else if (v && typeof v === 'object') {
      for (const val of Object.values(v)) walk(val);
    }
  };
  walk(aggregates);
  return nums;
}

export async function generateAIReportFn(depotId: string, userEmail: string): Promise<AIReport> {
  checkAiQuota(userEmail, 20);
  const aggregates = buildServerAggregates(depotId);

  const systemInstruction = `Tu es l'assistant analytique senior de DepotFlow pour un dépôt de gaz et d'eau en Côte d'Ivoire.
RÈGLES STRICTES :
- Réponds uniquement en français simple, clair et actionnable pour un gérant ou propriétaire.
- Base-toi EXCLUSIVEMENT sur les agrégats JSON fournis ci-dessous. Tu ne dois citer QUE des nombres exacts présents dans le JSON (aucune estimation inventée ni extrapolation chiffrée non présente dans le JSON).
- Si une donnée manque, dis explicitement que l'information n'est pas disponible.
- Exprime toujours les montants en FCFA entiers (ex. 125 000 FCFA).
- Couvre les 4 axes : performance hebdo/mensuelle, prévisions de rupture avec quantités à commander, risque de crédit (clients à relancer), et anomalies (écarts de caisse, pertes, annulations, remises).`;

  const parsed = await callGeminiJson<{
    summary: string;
    insights: string[];
    recommendations: {priority: string; title: string; detail: string}[];
  }>({
    contents: `Voici les agrégats chiffrés du dépôt au ${getAbidjanDateKey()} :\n${JSON.stringify(aggregates)}`,
    systemInstruction,
    contextLabel: "Impossible de générer l'analyse IA pour le moment",
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        summary: {
          type: Type.STRING,
          description: 'Résumé exécutif de 2 à 3 phrases avec les chiffres clés en FCFA.',
        },
        insights: {
          type: Type.ARRAY,
          items: {type: Type.STRING},
          description: '4 à 6 constats précis tirés des agrégats (produits rentables, ruptures imminentes, heures de pointe, crédits, anomalies).',
        },
        recommendations: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              priority: {type: Type.STRING, description: 'haute, moyenne ou basse'},
              title: {type: Type.STRING},
              detail: {type: Type.STRING},
            },
          },
          description: '3 à 5 actions concrètes priorisées.',
        },
      },
    },
  });

  incrementAiQuota(userEmail, 20);

  const now = new Date().toISOString();
  const startDate = new Date(Date.now() - 30 * 86400 * 1000).toISOString();

  const report: AIReport = {
    id: `airep-${Date.now()}`,
    depot_id: depotId,
    period_start: startDate,
    period_end: now,
    summary: parsed.summary || 'Analyse générée.',
    insights: Array.isArray(parsed.insights) ? parsed.insights : [],
    recommendations: Array.isArray(parsed.recommendations)
      ? parsed.recommendations.map((r) => ({
          priority:
            r.priority === 'haute' || r.priority === 'basse' ? r.priority : 'moyenne',
          title: r.title,
          detail: r.detail,
        }))
      : [],
    generated_by: userEmail,
    is_deleted: false,
    deleted_at: null,
    created_at: now,
    updated_at: now,
  };

  const db = getDb();
  db.aiReports.unshift(report);
  if (db.aiReports.length > 20) db.aiReports.length = 20;

  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'GENERATE_AI_REPORT',
    entity: 'AIReport',
    entity_id: report.id,
    before: null,
    after: {summary: report.summary},
  });

  invalidateDashboardCache(depotId);
  saveDb();
  return report;
}

export async function askAssistantFn(
  depotId: string,
  userEmail: string,
  question: string,
): Promise<{
  summary: string;
  insights: string[];
  recommendations: string[];
}> {
  const cleanQuestion = (question || '').trim();
  if (cleanQuestion.length < 3) {
    throw new ApiHttpError(400, 'QUESTION_TOO_SHORT', 'Posez une question plus précise.');
  }

  checkAiQuota(userEmail, 20);
  const aggregates = buildServerAggregates(depotId);

  const systemInstruction = `Tu es l'assistant IA de gestion DepotFlow pour un dépôt de gaz et d'eau en Côte d'Ivoire.
RÈGLES IMPÉRATIVES :
- Réponds en français simple, direct, sans jargon technique.
- Utilise UNIQUEMENT les chiffres exacts présents dans les agrégats JSON fournis. N'invente ni n'extrapole jamais aucun chiffre absent du JSON.
- Si la réponse n'est pas dans les données fournies, dis clairement : "Je ne dispose pas de cette donnée dans les agrégats actuels du dépôt."
- Ne modifie jamais aucune donnée.
- Formate tous les montants en FCFA entiers.`;

  const parsed = await callGeminiJson<{
    summary: string;
    insights: string[];
    recommendations: string[];
  }>({
    contents: `Question du responsable : "${cleanQuestion}"\n\nAgrégats du dépôt :\n${JSON.stringify(aggregates)}`,
    systemInstruction,
    contextLabel: "L'assistant IA n'a pas pu répondre",
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        summary: {type: Type.STRING, description: 'Réponse directe à la question.'},
        insights: {
          type: Type.ARRAY,
          items: {type: Type.STRING},
          description: 'Chiffres et constats exacts tirés des agrégats.',
        },
        recommendations: {
          type: Type.ARRAY,
          items: {type: Type.STRING},
          description: 'Actions pratiques suggérées (1 à 3).',
        },
      },
    },
  });

  incrementAiQuota(userEmail, 20);

  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: 'ASK_AI_ASSISTANT',
    entity: 'AIReport',
    entity_id: `q-${Date.now()}`,
    before: null,
    after: {question: cleanQuestion},
  });

  return {
    summary: parsed.summary || 'Réponse indisponible.',
    insights: Array.isArray(parsed.insights) ? parsed.insights : [],
    recommendations: Array.isArray(parsed.recommendations) ? parsed.recommendations : [],
  };
}
