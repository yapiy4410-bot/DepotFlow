import {createHash, randomUUID} from 'node:crypto';
import {getAbidjanDateKey} from '../app/core/domain/format';
import {
  BackupCadence,
  BackupCenterSummary,
  BackupRun,
  ErrorLog,
  ErrorSeverity,
  ErrorSource,
  Role,
  SystemHealthSummary,
  UsageEvent,
  UsageEventName,
  UsageSummary,
} from '../app/core/domain/models';
import {
  sanitizeRouteForTelemetry,
  sanitizeTelemetryObject,
  sanitizeTelemetryText,
} from '../app/core/domain/pii-sanitizer';
import {ApiHttpError, writeAuditLog} from './auth';
import {getDb, invalidateDashboardCache, saveDb} from './db';

const APP_VERSION = '1.0.0';
const ALLOWED_USAGE_EVENTS = new Set<UsageEventName>([
  'page_view',
  'sale_funnel_start',
  'sale_funnel_product_added',
  'sale_funnel_customer_selected',
  'sale_funnel_payment_chosen',
  'sale_funnel_completed',
  'sale_funnel_abandoned',
  'offline_sale_queued',
  'offline_sale_synced',
  'export_generated',
  'ai_query',
]);

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function hashActorAnon(email: string | null | undefined): string {
  if (!email) return 'anonymous';
  const digest = createHash('sha256')
    .update(`depotflow-anon-v1:${email.trim().toLowerCase()}`)
    .digest('hex')
    .slice(0, 10);
  return `usr_${digest}`;
}

function summarizeDevice(userAgent: string | undefined): string {
  const ua = (userAgent || '').toLowerCase();
  if (ua.includes('android')) return 'Android Mobile';
  if (ua.includes('iphone') || ua.includes('ipad')) return 'iOS Mobile';
  if (ua.includes('mobile')) return 'Mobile Browser';
  return 'Desktop Browser';
}

interface ParsedSentryDsn {
  storeUrl: string;
  publicKey: string;
}

function parseSentryDsn(dsn: string | undefined): ParsedSentryDsn | null {
  if (!dsn || !dsn.trim()) return null;
  try {
    const parsed = new URL(dsn.trim());
    if (parsed.protocol !== 'https:' || !parsed.username) return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host === '169.254.169.254'
    ) {
      return null;
    }
    const projectId = parsed.pathname.replace(/^\/+|\/+$/g, '');
    if (!projectId) return null;
    return {
      storeUrl: `https://${parsed.host}/api/${projectId}/store/`,
      publicKey: parsed.username,
    };
  } catch {
    return null;
  }
}

export function isSentryConfigured(): boolean {
  return parseSentryDsn(process.env['SENTRY_DSN']) !== null;
}

async function forwardErrorToSentry(entry: ErrorLog): Promise<boolean> {
  const parsed = parseSentryDsn(process.env['SENTRY_DSN']);
  if (!parsed) return false;
  const eventId = (entry.external_event_id || randomUUID().replace(/-/g, '')).replace(/-/g, '').slice(0, 32);

  // Strictly PII-free payload: zero emails, phones, names, or tokens
  const payload = {
    event_id: eventId,
    timestamp: Math.floor(new Date(entry.occurred_at).getTime() / 1000),
    platform: entry.source === 'backend' ? 'node' : 'javascript',
    level: entry.severity === 'fatal' ? 'fatal' : entry.severity === 'warning' ? 'warning' : 'error',
    release: `depotflow@${entry.app_version}`,
    environment: process.env['NODE_ENV'] || 'production',
    message: `[${entry.error_code}] ${entry.message}`,
    tags: {
      source: entry.source,
      role: entry.role,
      depot_id: entry.depot_id,
      pii_scrubbed: 'true',
      device: entry.device_summary,
    },
    user: {
      id: entry.actor_hash,
    },
    extra: {
      route: entry.route,
      stack_excerpt: entry.stack_excerpt,
      scrubbed_fields_count: entry.scrubbed_fields_count,
    },
  };

  try {
    const res = await fetch(parsed.storeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${parsed.publicKey}, sentry_client=depotflow/1.0`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(2500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function recordErrorLogFn(params: {
  depot_id?: string;
  source: ErrorSource;
  severity: ErrorSeverity;
  error_code: string;
  message: string;
  stack?: string;
  route?: string;
  actor_email?: string | null;
  role?: Role | 'anonymous';
  user_agent?: string;
}): ErrorLog {
  const db = getDb();
  const targetDepot =
    (params.depot_id && db.depots.find((d) => d.id === params.depot_id && !d.is_deleted)) ||
    db.depots.find((d) => !d.is_deleted);
  const depotId = targetDepot?.id || 'depot-abengourou-1';

  const msgClean = sanitizeTelemetryText(params.message || 'Erreur inconnue');
  const stackClean = sanitizeTelemetryText((params.stack || '').slice(0, 600));
  const routeClean = sanitizeRouteForTelemetry(params.route || '/');
  const routeSanRes = sanitizeTelemetryText(params.route || '/');
  const totalRedacted = msgClean.redactedCount + stackClean.redactedCount + routeSanRes.redactedCount;

  const now = new Date().toISOString();
  const eventId = randomUUID().replace(/-/g, '').slice(0, 24);
  const entry: ErrorLog = {
    id: makeId('err'),
    depot_id: depotId,
    source: params.source,
    severity: params.severity,
    error_code: String(params.error_code || 'UNKNOWN_ERROR').slice(0, 48),
    message: msgClean.cleaned.slice(0, 500),
    stack_excerpt: stackClean.cleaned.slice(0, 500),
    route: routeClean.slice(0, 140),
    actor_hash: hashActorAnon(params.actor_email),
    role: params.role || 'anonymous',
    app_version: APP_VERSION,
    device_summary: summarizeDevice(params.user_agent),
    pii_scrubbed: true,
    scrubbed_fields_count: totalRedacted,
    external_tracker_status: isSentryConfigured() ? 'sent' : 'fallback_local',
    external_event_id: `evt_${eventId}`,
    resolved: false,
    resolved_at: null,
    occurred_at: now,
    is_deleted: false,
    deleted_at: null,
    created_at: now,
    updated_at: now,
  };

  db.errorLogs.unshift(entry);
  if (db.errorLogs.length > 400) {
    db.errorLogs.length = 400;
  }

  // Trigger owner alert on fatal errors or error spike (>= 5 unresolved errors in last 10 min)
  const tenMinAgo = Date.now() - 10 * 60 * 1000;
  const recentErrorsCount = db.errorLogs.filter(
    (e) =>
      e.depot_id === depotId &&
      !e.is_deleted &&
      new Date(e.occurred_at).getTime() >= tenMinAgo,
  ).length;
  if (targetDepot && (entry.severity === 'fatal' || recentErrorsCount >= 5)) {
    const oneHourAgo = Date.now() - 60 * 60 * 1000;
    const alreadyNotified = db.notifications.some(
      (n) =>
        n.depot_id === depotId &&
        !n.is_deleted &&
        n.type === 'error_spike' &&
        new Date(n.created_at).getTime() >= oneHourAgo,
    );
    if (!alreadyNotified) {
      db.notifications.unshift({
        id: makeId('notif'),
        depot_id: depotId,
        user_email: targetDepot.owner_email,
        type: 'error_spike',
        title:
          entry.severity === 'fatal'
            ? `Erreur critique détectée (${entry.error_code})`
            : `Pic d'erreurs détecté (${recentErrorsCount} en 10 min)`,
        message: `${entry.message} · Consultez Santé du système pour diagnostiquer.`,
        link: '/system-health',
        is_read: false,
        is_deleted: false,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      });
    }
  }

  saveDb();

  if (isSentryConfigured()) {
    void forwardErrorToSentry(entry).then((sent) => {
      entry.external_tracker_status = sent ? 'sent' : 'fallback_local';
      saveDb();
    });
  }

  return entry;
}

export function getSystemHealthFn(depotId: string): SystemHealthSummary {
  const db = getDb();
  const cutoff24h = Date.now() - 24 * 60 * 60 * 1000;
  const depotErrors = db.errorLogs.filter((e) => e.depot_id === depotId && !e.is_deleted);
  const errors24h = depotErrors.filter((e) => new Date(e.occurred_at).getTime() >= cutoff24h).length;
  const unresolvedErrors = depotErrors.filter((e) => !e.resolved).length;
  const piiRedactedTotal = depotErrors.reduce((acc, e) => acc + (e.scrubbed_fields_count || 0), 0);

  const runs = db.backupRuns
    .filter((b) => b.depot_id === depotId && !b.is_deleted)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  const latestRun = runs[0] ?? null;
  const testedRuns = runs.filter((b) => b.restore_test_status !== 'not_tested');
  const latestTested = testedRuns[0] ?? null;

  const hasFatalUnresolved = depotErrors.some((e) => !e.resolved && e.severity === 'fatal');
  const lastRestoreFailed = latestTested?.restore_test_status === 'failed';
  const status: SystemHealthSummary['status'] =
    hasFatalUnresolved || lastRestoreFailed
      ? 'critical'
      : unresolvedErrors > 3 || errors24h > 5
        ? 'degraded'
        : 'healthy';

  const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));

  return {
    status,
    checked_at: new Date().toISOString(),
    uptime_seconds: Math.round(process.uptime()),
    node_memory_mb: memMb,
    sentry_configured: isSentryConfigured(),
    tracker_mode: isSentryConfigured() ? 'sentry_with_errorlog_fallback' : 'errorlog_fallback',
    errors_24h: errors24h,
    unresolved_errors: unresolvedErrors,
    pii_fields_redacted_total: piiRedactedTotal,
    last_backup_at: latestRun?.created_at ?? null,
    last_restore_test_status: latestTested?.restore_test_status ?? 'not_tested',
    last_restore_tested_at: latestTested?.restore_tested_at ?? null,
    db_counts: {
      products: db.products.filter((p) => p.depot_id === depotId && !p.is_deleted).length,
      customers: db.customers.filter((c) => c.depot_id === depotId && !c.is_deleted).length,
      sales: db.sales.filter((s) => s.depot_id === depotId && !s.is_deleted).length,
      stock_movements: db.stockMovements.filter((sm) => sm.depot_id === depotId && !sm.is_deleted).length,
    },
    items: depotErrors.slice(0, 80),
  };
}

export function resolveErrorLogFn(depotId: string, userEmail: string, errorId: string, resolved: boolean): ErrorLog {
  const db = getDb();
  const entry = db.errorLogs.find(
    (e) => e.id === errorId && e.depot_id === depotId && !e.is_deleted,
  );
  if (!entry) {
    throw new ApiHttpError(404, 'ERROR_LOG_NOT_FOUND', 'Entrée d\'erreur introuvable.');
  }
  const now = new Date().toISOString();
  entry.resolved = resolved;
  entry.resolved_at = resolved ? now : null;
  entry.updated_at = now;
  writeAuditLog({
    depot_id: depotId,
    user_email: userEmail,
    action: resolved ? 'RESOLVE_ERROR_LOG' : 'REOPEN_ERROR_LOG',
    entity: 'ErrorLog',
    entity_id: entry.id,
    before: null,
    after: {resolved},
  });
  saveDb();
  return entry;
}

function getIsoWeekKey(date = new Date()): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function getPeriodKeyForCadence(cadence: BackupCadence, date = new Date()): string {
  const dayKey = getAbidjanDateKey(date);
  if (cadence === 'daily') return dayKey;
  if (cadence === 'monthly') return dayKey.slice(0, 7);
  return getIsoWeekKey(date);
}

function stripBackupRunPayload(run: BackupRun): BackupRun {
  const copy = {...run};
  delete copy.snapshot_payload;
  return copy;
}

export function createBackupRunFn(
  depotId: string,
  cadence: BackupCadence,
  triggeredBy: 'scheduled' | 'manual',
  performedBy: string,
): BackupRun {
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

  const snapshotObj = {
    schema_version: 1,
    cadence,
    exported_at: new Date().toISOString(),
    depot: {id: depot.id, name: depot.name, city: depot.city, currency: depot.currency},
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
  };
  const snapshotJson = JSON.stringify(snapshotObj);
  const checksum = createHash('sha256').update(snapshotJson).digest('hex');
  const sizeBytes = Buffer.byteLength(snapshotJson, 'utf-8');
  const now = new Date().toISOString();
  const periodKey = getPeriodKeyForCadence(cadence);

  const run: BackupRun = {
    id: makeId('bkprun'),
    depot_id: depotId,
    cadence,
    period_key: periodKey,
    triggered_by: triggeredBy,
    status: 'completed',
    checksum_sha256: checksum,
    size_bytes: sizeBytes,
    counts: {
      products: products.length,
      customers: customers.length,
      suppliers: suppliers.length,
      drivers: drivers.length,
      sales: sales.length,
      deposit_records: depositRecords.length,
      expenses: expenses.length,
      stock_movements: stockMovements.length,
    },
    restore_test_status: 'not_tested',
    restore_tested_at: null,
    restore_test_duration_ms: null,
    restore_test_details: null,
    is_simulated_failure: false,
    snapshot_payload: snapshotJson,
    is_deleted: false,
    deleted_at: null,
    created_at: now,
    updated_at: now,
  };

  db.backupRuns.unshift(run);
  if (db.backupRuns.length > 90) {
    db.backupRuns.length = 90;
  }

  if (cadence === 'weekly') {
    depot.last_weekly_backup_at = now;
    depot.updated_at = now;
  }

  writeAuditLog({
    depot_id: depotId,
    user_email: performedBy,
    action: 'CREATE_BACKUP_RUN',
    entity: 'BackupRun',
    entity_id: run.id,
    before: null,
    after: {cadence, period_key: periodKey, checksum: checksum.slice(0, 12), size_bytes: sizeBytes},
  });

  saveDb();

  // Automatic weekly restore test immediately after weekly backup creation
  if (cadence === 'weekly') {
    return runRestoreTestFn(depotId, run.id, false, performedBy);
  }

  return stripBackupRunPayload(run);
}

export function runRestoreTestFn(
  depotId: string,
  backupRunId: string,
  simulateFailure: boolean,
  performedBy: string,
): BackupRun {
  const db = getDb();
  const run = db.backupRuns.find(
    (b) => b.id === backupRunId && b.depot_id === depotId && !b.is_deleted,
  );
  if (!run) {
    throw new ApiHttpError(404, 'BACKUP_NOT_FOUND', 'Sauvegarde introuvable.');
  }
  const depot = db.depots.find((d) => d.id === depotId && !d.is_deleted);

  const startedAt = Date.now();
  const now = new Date().toISOString();
  let passed = true;
  let details = '';

  if (simulateFailure) {
    passed = false;
    details =
      'Échec simulé du test de restauration : divergence de signature SHA-256 et rupture de référence détectée sur l\'archive en bac à sable.';
  } else {
    try {
      const payloadRaw = run.snapshot_payload;
      if (!payloadRaw) {
        throw new Error('Archive JSON absente du run de sauvegarde.');
      }
      const recomputedChecksum = createHash('sha256').update(payloadRaw).digest('hex');
      if (recomputedChecksum !== run.checksum_sha256) {
        throw new Error('Empreinte SHA-256 non conforme.');
      }
      const parsed = JSON.parse(payloadRaw) as {
        depot?: {id?: string};
        products?: {id: string; qty_full: number; qty_empty: number}[];
        sales?: {id: string}[];
        sale_items?: {sale_id: string}[];
        customers?: {id: string}[];
      };
      if (
        !parsed.depot?.id ||
        !Array.isArray(parsed.products) ||
        !Array.isArray(parsed.sales) ||
        !Array.isArray(parsed.customers)
      ) {
        throw new Error('Structure de tables incomplète dans la sauvegarde.');
      }
      const negativeStock = parsed.products.find((p) => p.qty_full < 0 || p.qty_empty < 0);
      if (negativeStock) {
        throw new Error('Invariant violé : stock négatif détecté dans l\'archive.');
      }
      const saleIdSet = new Set(parsed.sales.map((s) => s.id));
      const orphanItem = (parsed.sale_items || []).find((si) => !saleIdSet.has(si.sale_id));
      if (orphanItem) {
        throw new Error('Invariant violé : ligne de vente orpheline détectée.');
      }
      details = `Restauration en bac à sable réussie : empreinte SHA-256 validée (${recomputedChecksum.slice(0, 12)}…), ${parsed.products.length} produits (stock >= 0), ${parsed.customers.length} clients et ${parsed.sales.length} ventes intègres.`;
    } catch (err) {
      passed = false;
      details = err instanceof Error ? err.message : 'Erreur de vérification de restauration.';
    }
  }

  const durationMs = Math.max(8, Date.now() - startedAt);
  run.restore_test_status = passed ? 'passed' : 'failed';
  run.restore_tested_at = now;
  run.restore_test_duration_ms = durationMs;
  run.restore_test_details = details;
  run.is_simulated_failure = simulateFailure;
  run.updated_at = now;

  if (!passed && depot) {
    db.notifications.unshift({
      id: makeId('notif'),
      depot_id: depotId,
      user_email: depot.owner_email,
      type: 'backup_restore_failed',
      title: simulateFailure
        ? `Alerte test de restauration simulé (${run.period_key})`
        : `Échec du test de restauration (${run.period_key})`,
      message: details,
      link: '/backups',
      is_read: false,
      is_deleted: false,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    });

    recordErrorLogFn({
      depot_id: depotId,
      source: 'backend',
      severity: 'error',
      error_code: 'BACKUP_RESTORE_TEST_FAILED',
      message: details,
      route: '/api/observability/backups/test-restore',
      actor_email: performedBy,
      role: 'owner',
    });
  }

  writeAuditLog({
    depot_id: depotId,
    user_email: performedBy,
    action: 'TEST_BACKUP_RESTORE',
    entity: 'BackupRun',
    entity_id: run.id,
    before: null,
    after: {
      restore_test_status: run.restore_test_status,
      duration_ms: durationMs,
      simulated_failure: simulateFailure,
    },
  });

  invalidateDashboardCache(depotId);
  saveDb();
  return stripBackupRunPayload(run);
}

export function runAllScheduledBackupRunsFn(): {created_count: number} {
  const db = getDb();
  let createdCount = 0;
  const cadences: BackupCadence[] = ['daily', 'weekly', 'monthly'];

  for (const depot of db.depots) {
    if (depot.is_deleted) continue;
    for (const cadence of cadences) {
      const periodKey = getPeriodKeyForCadence(cadence);
      const exists = db.backupRuns.some(
        (b) =>
          b.depot_id === depot.id &&
          !b.is_deleted &&
          b.cadence === cadence &&
          b.period_key === periodKey,
      );
      if (!exists) {
        createBackupRunFn(depot.id, cadence, 'scheduled', 'Système DepotFlow');
        createdCount += 1;
      }
    }
  }
  return {created_count: createdCount};
}

export function getBackupsCenterFn(depotId: string): BackupCenterSummary {
  const db = getDb();
  const runs = db.backupRuns
    .filter((b) => b.depot_id === depotId && !b.is_deleted)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .map(stripBackupRunPayload);

  return {
    last_daily: runs.find((r) => r.cadence === 'daily') ?? null,
    last_weekly: runs.find((r) => r.cadence === 'weekly') ?? null,
    last_monthly: runs.find((r) => r.cadence === 'monthly') ?? null,
    restore_tests_passed: runs.filter((r) => r.restore_test_status === 'passed').length,
    restore_tests_failed: runs.filter((r) => r.restore_test_status === 'failed').length,
    items: runs,
  };
}

export function getBackupRunDownloadPayloadFn(depotId: string, backupRunId: string): unknown {
  const db = getDb();
  const run = db.backupRuns.find(
    (b) => b.id === backupRunId && b.depot_id === depotId && !b.is_deleted,
  );
  if (!run) {
    throw new ApiHttpError(404, 'BACKUP_NOT_FOUND', 'Sauvegarde introuvable.');
  }
  if (run.snapshot_payload) {
    return JSON.parse(run.snapshot_payload);
  }
  throw new ApiHttpError(404, 'SNAPSHOT_MISSING', 'Contenu JSON de la sauvegarde indisponible.');
}

export function recordUsageEventsFn(
  depotId: string,
  actorRole: Role,
  rawEvents: {
    session_anon_id?: string;
    event_name?: string;
    screen?: string;
    duration_ms?: number | null;
    metadata?: Record<string, unknown>;
    occurred_at?: string;
  }[],
): {recorded_count: number} {
  const db = getDb();
  const now = new Date().toISOString();
  let recorded = 0;

  for (const item of rawEvents.slice(0, 25)) {
    const eventName = item.event_name as UsageEventName;
    if (!ALLOWED_USAGE_EVENTS.has(eventName)) continue;

    const cleanSessionId = sanitizeTelemetryText(String(item.session_anon_id || 'anon_session'))
      .cleaned.replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 36);
    const cleanScreen = sanitizeRouteForTelemetry(String(item.screen || '/')).slice(0, 80);
    const {cleaned: cleanMeta} = sanitizeTelemetryObject(item.metadata);
    const durationVal =
      item.duration_ms !== null && item.duration_ms !== undefined && Number.isFinite(Number(item.duration_ms))
        ? Math.max(0, Math.min(3_600_000, Math.round(Number(item.duration_ms))))
        : null;

    const evt: UsageEvent = {
      id: makeId('ue'),
      depot_id: depotId,
      session_anon_id: cleanSessionId || 'anon_session',
      actor_role: actorRole,
      event_name: eventName,
      screen: cleanScreen,
      duration_ms: durationVal,
      metadata: cleanMeta,
      occurred_at: item.occurred_at && !Number.isNaN(Date.parse(item.occurred_at)) ? item.occurred_at : now,
      is_deleted: false,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    };
    db.usageEvents.unshift(evt);
    recorded += 1;
  }

  if (db.usageEvents.length > 2000) {
    db.usageEvents.length = 2000;
  }
  if (recorded > 0) {
    saveDb();
  }
  return {recorded_count: recorded};
}

export function getUsageSummaryFn(depotId: string, days = 7): UsageSummary {
  const db = getDb();
  const safeDays = days === 30 ? 30 : 7;
  const cutoffMs = Date.now() - safeDays * 86400 * 1000;

  const events = db.usageEvents.filter(
    (e) =>
      e.depot_id === depotId &&
      !e.is_deleted &&
      new Date(e.occurred_at).getTime() >= cutoffMs,
  );

  const uniqueSessions = new Set(events.map((e) => e.session_anon_id)).size;

  const starts = events.filter((e) => e.event_name === 'sale_funnel_start').length;
  const productAdded = events.filter((e) => e.event_name === 'sale_funnel_product_added').length;
  const paymentChosen = events.filter((e) => e.event_name === 'sale_funnel_payment_chosen').length;
  const completedEvents = events.filter((e) => e.event_name === 'sale_funnel_completed');
  const abandoned = events.filter((e) => e.event_name === 'sale_funnel_abandoned').length;

  const completed = completedEvents.length;
  const denom = Math.max(starts, completed, 1);
  const completionRatePct = starts > 0 ? Math.min(100, Math.round((completed / denom) * 1000) / 10) : 0;

  const durations = completedEvents
    .map((e) => e.duration_ms)
    .filter((d): d is number => typeof d === 'number' && d > 0)
    .sort((a, b) => a - b);

  const avgMs =
    durations.length > 0
      ? Math.round(durations.reduce((acc, d) => acc + d, 0) / durations.length)
      : 0;
  const medianMs =
    durations.length > 0
      ? durations[Math.floor(durations.length / 2)]
      : 0;
  const p95Ms =
    durations.length > 0
      ? durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))]
      : 0;
  const under20sPct =
    durations.length > 0
      ? Math.round((durations.filter((d) => d <= 20_000).length / durations.length) * 1000) / 10
      : 0;

  const screenMap = new Map<string, number>();
  const roleMap = new Map<Role, number>();
  for (const e of events) {
    if (e.event_name === 'page_view') {
      screenMap.set(e.screen, (screenMap.get(e.screen) ?? 0) + 1);
    }
    roleMap.set(e.actor_role, (roleMap.get(e.actor_role) ?? 0) + 1);
  }

  const topScreens = Array.from(screenMap.entries())
    .map(([screen, views]) => ({screen, views}))
    .sort((a, b) => b.views - a.views)
    .slice(0, 8);

  const eventsByRole = Array.from(roleMap.entries())
    .map(([role, count]) => ({role, count}))
    .sort((a, b) => b.count - a.count);

  return {
    days: safeDays,
    total_events: events.length,
    unique_anon_sessions: uniqueSessions,
    new_sale_funnel: {
      starts,
      product_added: productAdded,
      payment_chosen: paymentChosen,
      completed,
      abandoned,
      completion_rate_pct: completionRatePct,
      avg_sale_duration_ms: avgMs,
      median_sale_duration_ms: medianMs,
      p95_sale_duration_ms: p95Ms,
      under_20s_pct: under20sPct,
    },
    top_screens: topScreens,
    events_by_role: eventsByRole,
    recent_events: events.slice(0, 25),
  };
}
