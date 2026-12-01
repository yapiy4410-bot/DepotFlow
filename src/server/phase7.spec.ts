import {describe, expect, it} from 'vitest';
import {
  sanitizeRouteForTelemetry,
  sanitizeTelemetryObject,
  sanitizeTelemetryText,
} from '../app/core/domain/pii-sanitizer';
import {resetDemoDb} from './db';
import {
  createBackupRunFn,
  getBackupsCenterFn,
  getSystemHealthFn,
  getUsageSummaryFn,
  recordErrorLogFn,
  recordUsageEventsFn,
  runRestoreTestFn,
} from './observability';

describe('Phase 7 — Observabilité, sauvegardes et usage', () => {
  it('nettoie toutes les données personnelles avant enregistrement ErrorLog', () => {
    resetDemoDb();
    const entry = recordErrorLogFn({
      depot_id: 'depot-abengourou-1',
      source: 'frontend',
      severity: 'error',
      error_code: 'INTENTIONAL_TEST',
      message:
        'Erreur client jean.kouame@gmail.com tel +225 07 12 34 56 78 avec Bearer eyJhbGciOiJIUzI1NiJ9.payload123.sig123',
      stack: 'Error at checkout (client: Mme Koffi, email: test@depotflow.ci)',
      route: '/customers/cust-1?token=secret_12345',
      actor_email: 'owner@depotflow.ci',
      role: 'owner',
    });

    expect(entry.pii_scrubbed).toBe(true);
    expect(entry.scrubbed_fields_count).toBeGreaterThanOrEqual(3);
    expect(entry.message).not.toContain('jean.kouame@gmail.com');
    expect(entry.message).not.toContain('07 12 34 56 78');
    expect(entry.message).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(entry.stack_excerpt).not.toContain('test@depotflow.ci');
    expect(entry.actor_hash).toMatch(/^usr_[a-f0-9]{10}$/);
    expect(entry.route).toBe('/customers/:id');

    const health = getSystemHealthFn('depot-abengourou-1');
    expect(health.items.some((i) => i.id === entry.id)).toBe(true);
  });

  it('masque les clés PII et les IP dans sanitizeTelemetryObject & sanitizeRouteForTelemetry', () => {
    const res = sanitizeTelemetryObject({
      channel: 'counter',
      email: 'secret@example.com',
      phone: '+225 05 44 19 82 33',
      note: 'Appel client 07 88 14 27 55 depuis 192.168.1.42',
    });
    expect(res.cleaned['email']).toBeUndefined();
    expect(res.cleaned['phone']).toBeUndefined();
    expect(res.cleaned['channel']).toBe('counter');
    expect(String(res.cleaned['note'])).not.toContain('07 88 14 27 55');
    expect(String(res.cleaned['note'])).not.toContain('192.168.1.42');
    expect(sanitizeRouteForTelemetry('/sales/sale-demo-12?email=abc@x.ci')).toBe('/sales/:id');
    expect(sanitizeTelemetryText('Bearer sk_abc123456789').cleaned).toContain('[JETON_MASQUÉ]');
  });

  it('exécute la sauvegarde hebdomadaire avec test de restauration auto et alerte sur échec simulé', () => {
    const db = resetDemoDb();
    const run = createBackupRunFn('depot-abengourou-1', 'weekly', 'manual', 'owner@depotflow.ci');
    expect(run.cadence).toBe('weekly');
    expect(run.restore_test_status).toBe('passed');
    expect(run.checksum_sha256.length).toBe(64);

    const passedRes = runRestoreTestFn('depot-abengourou-1', run.id, false, 'owner@depotflow.ci');
    expect(passedRes.restore_test_status).toBe('passed');

    const failedRes = runRestoreTestFn('depot-abengourou-1', run.id, true, 'owner@depotflow.ci');
    expect(failedRes.restore_test_status).toBe('failed');
    expect(failedRes.is_simulated_failure).toBe(true);

    const alertExists = db.notifications.some(
      (n) => n.depot_id === 'depot-abengourou-1' && n.type === 'backup_restore_failed' && !n.is_deleted,
    );
    expect(alertExists).toBe(true);

    const center = getBackupsCenterFn('depot-abengourou-1');
    expect(center.restore_tests_failed).toBeGreaterThanOrEqual(1);
  });

  it('calcule l\'entonnoir Nouvelle vente et le temps moyen d\'une vente', () => {
    resetDemoDb();
    recordUsageEventsFn('depot-abengourou-1', 'cashier', [
      {session_anon_id: 'anon_test_1', event_name: 'sale_funnel_start', screen: '/new-sale'},
      {session_anon_id: 'anon_test_1', event_name: 'sale_funnel_product_added', screen: '/new-sale'},
      {session_anon_id: 'anon_test_1', event_name: 'sale_funnel_payment_chosen', screen: '/new-sale'},
      {
        session_anon_id: 'anon_test_1',
        event_name: 'sale_funnel_completed',
        screen: '/new-sale',
        duration_ms: 12000,
      },
    ]);

    const summary = getUsageSummaryFn('depot-abengourou-1', 7);
    expect(summary.new_sale_funnel.starts).toBeGreaterThanOrEqual(10);
    expect(summary.new_sale_funnel.completed).toBeGreaterThanOrEqual(10);
    expect(summary.new_sale_funnel.avg_sale_duration_ms).toBeGreaterThan(0);
    expect(summary.new_sale_funnel.avg_sale_duration_ms).toBeLessThan(25000);
  });
});
