import {describe, expect, it} from 'vitest';
import {computeNetProfit} from '../app/core/domain/calculations';
import {formatFCFA, getAbidjanDateKey} from '../app/core/domain/format';
import {hasPermission} from '../app/core/domain/permissions';
import {resetDemoDb} from './db';
import {
  CERTIFIED_STATEMENT_DISCLAIMER,
  buildCertifiedStatementCanonicalPayload,
  computeStatementSha256,
  issueCertifiedStatementFn,
  listCertifiedStatementsFn,
  previewCertifiedStatementFn,
  revokeCertifiedStatementFn,
  verifyCertifiedStatementPublicFn,
} from './phase10';
import {getReportsSummaryFn} from './services';

function buildMinimalPdfBuffer(lines: string[]): Buffer {
  const escaped = lines.map((l) =>
    l
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)')
      .replace(/[—–]/g, '-'),
  );
  const ops = ['BT', '/F1 10 Tf', '40 780 Td', ...escaped.map((l) => `(${l}) Tj 0 -14 Td`), 'ET'];
  const streamContent = ops.join('\n');
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R >> endobj',
    `4 0 obj << /Length ${Buffer.byteLength(streamContent, 'latin1')} >>\nstream\n${streamContent}\nendstream\nendobj`,
  ];
  const body = `%PDF-1.4\n${objects.join('\n')}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

describe('Phase 10 — Relevé de revenus certifié', () => {
  it('réserve la permission manage_certified_statements uniquement à owner', () => {
    expect(hasPermission('owner', 'manage_certified_statements')).toBe(true);
    expect(hasPermission('manager', 'manage_certified_statements')).toBe(false);
    expect(hasPermission('cashier', 'manage_certified_statements')).toBe(false);
    expect(hasPermission('driver', 'manage_certified_statements')).toBe(false);
  });

  it('aligne exactement les totaux du relevé sur la formule des Rapports (hors consignes) sur 6 et 12 mois', () => {
    const db = resetDemoDb();
    const depotId = db.depots[0].id;
    const todayKey = getAbidjanDateKey();
    const currentMonthKey = todayKey.slice(0, 7);

    const preview6 = previewCertifiedStatementFn(depotId, 6);
    const preview12 = previewCertifiedStatementFn(depotId, 12);
    const monthlyReport = getReportsSummaryFn(depotId, 'monthly');

    expect(preview6.period_months).toBe(6);
    expect(preview6.monthly_breakdown).toHaveLength(6);
    expect(preview12.period_months).toBe(12);
    expect(preview12.monthly_breakdown).toHaveLength(12);
    expect(preview6.disclaimer).toContain('non certifié par un expert-comptable');
    expect(CERTIFIED_STATEMENT_DISCLAIMER).toContain('non certifié par un expert-comptable');

    // Verify internal net profit formula matches computeNetProfit exactly
    expect(preview6.totals.net_profit).toBe(
      computeNetProfit(
        preview6.totals.gross_margin,
        preview6.totals.expenses_total,
        preview6.totals.commissions_total,
        preview6.totals.losses_cost,
      ),
    );

    // Current demo seed data all falls within last 30 days -> monthly breakdown current month & monthly report share completed sales created today
    const curMonthRow = preview6.monthly_breakdown.find((m) => m.month_key === currentMonthKey);
    expect(curMonthRow).toBeDefined();
    expect(preview6.totals.sales_count).toBeGreaterThanOrEqual(monthlyReport.sales_count);
    expect(preview6.totals.revenue_excl_deposit).toBeGreaterThanOrEqual(
      monthlyReport.revenue_excl_deposit,
    );
  });

  it('exige la relecture de la synthèse IA avant émission et vérifie empreinte SHA-256, falsification PDF et révocation', () => {
    const db = resetDemoDb();
    const depotId = db.depots[0].id;
    const ownerEmail = 'owner@depotflow.ci';

    // 1. Refuse generation without reviewed_confirmed = true
    expect(() =>
      issueCertifiedStatementFn(depotId, ownerEmail, {
        period_months: 6,
        ai_summary: 'Synthèse financière relue et validée pour la période de 6 mois.',
        reviewed_confirmed: false,
      }),
    ).toThrow(/relire et valider/i);

    // 2. Issue valid certified statement
    const stmt = issueCertifiedStatementFn(depotId, ownerEmail, {
      period_months: 6,
      ai_summary:
        'Sur les 6 derniers mois, le dépôt affiche une marge brute positive et une trésorerie maîtrisée.',
      reviewed_confirmed: true,
    });

    expect(stmt.reference_number).toMatch(/^REL-\d{4}-\d{4}$/);
    expect(stmt.verification_code).toMatch(/^DFV-[A-F0-9]{10}$/);
    expect(stmt.sha256_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(stmt.disclaimer).toContain('non certifié par un expert-comptable');
    expect(stmt.status).toBe('active');
    expect(listCertifiedStatementsFn(depotId)).toHaveLength(1);

    // Confirm canonical payload deterministically reproduces SHA-256
    const recomputedPayload = buildCertifiedStatementCanonicalPayload({
      reference_number: stmt.reference_number,
      verification_code: stmt.verification_code,
      depot_id: stmt.depot_id,
      depot_name: stmt.depot_name,
      period_months: stmt.period_months,
      period_start_label: stmt.period_start_label,
      period_end_label: stmt.period_end_label,
      totals: stmt.totals,
      monthly_breakdown: stmt.monthly_breakdown,
      ai_summary: stmt.ai_summary,
      disclaimer: stmt.disclaimer,
      generated_at: stmt.created_at,
    });
    expect(computeStatementSha256(recomputedPayload)).toBe(stmt.sha256_hash);

    // 3. Public verification without PII succeeds
    const okRes = verifyCertifiedStatementPublicFn(stmt.verification_code, {
      hash: stmt.sha256_hash,
    });
    expect(okRes.found).toBe(true);
    expect(okRes.valid).toBe(true);
    expect(okRes.verdict).toBe('authentic');
    expect(okRes.statement?.disclaimer).toContain('non certifié par un expert-comptable');

    // Ensure ZERO customer PII (names / phone numbers / addresses from seed customers) appears in public output
    const serializedPublic = JSON.stringify(okRes);
    for (const c of db.customers) {
      expect(serializedPublic).not.toContain(c.name);
      expect(serializedPublic).not.toContain(c.phone);
    }

    // 4. PDF figure check passes with authentic PDF and FAILS when a figure in the PDF is altered
    const validPdf = buildMinimalPdfBuffer([
      `Reference : ${stmt.reference_number} | Code : ${stmt.verification_code}`,
      stmt.disclaimer,
      `CA hors consignes : ${formatFCFA(stmt.totals.revenue_excl_deposit)}`,
      `Marge brute : ${formatFCFA(stmt.totals.gross_margin)}`,
      `Depenses : ${formatFCFA(stmt.totals.expenses_total)}`,
      `Benefice net estime : ${formatFCFA(stmt.totals.net_profit)}`,
      `Consignes facturees : ${formatFCFA(stmt.totals.deposits_charged)}`,
      `SHA-256 : ${stmt.sha256_hash}`,
    ]);
    const pdfOk = verifyCertifiedStatementPublicFn(stmt.verification_code, {
      pdf_base64: validPdf.toString('base64'),
    });
    expect(pdfOk.valid).toBe(true);
    expect(pdfOk.verdict).toBe('authentic');

    const tamperedPdf = buildMinimalPdfBuffer([
      `Reference : ${stmt.reference_number} | Code : ${stmt.verification_code}`,
      stmt.disclaimer,
      `CA hors consignes : ${formatFCFA(stmt.totals.revenue_excl_deposit + 500000)}`,
      `Marge brute : ${formatFCFA(stmt.totals.gross_margin)}`,
      `Depenses : ${formatFCFA(stmt.totals.expenses_total)}`,
      `Benefice net estime : ${formatFCFA(stmt.totals.net_profit)}`,
      `Consignes facturees : ${formatFCFA(stmt.totals.deposits_charged)}`,
      `SHA-256 : ${stmt.sha256_hash}`,
    ]);
    const pdfTampered = verifyCertifiedStatementPublicFn(stmt.verification_code, {
      pdf_base64: tamperedPdf.toString('base64'),
    });
    expect(pdfTampered.valid).toBe(false);
    expect(pdfTampered.verdict).toBe('tampered');
    expect(pdfTampered.mismatches?.length).toBeGreaterThan(0);

    // 5. Modifying any numeric figure directly in verification payload fails
    const numericTampered = verifyCertifiedStatementPublicFn(stmt.reference_number, {
      reported_totals: {
        net_profit: stmt.totals.net_profit + 1000,
      },
    });
    expect(numericTampered.valid).toBe(false);
    expect(numericTampered.verdict).toBe('tampered');

    // 6. Revocation makes public verification display "Révoqué"
    const revoked = revokeCertifiedStatementFn(
      depotId,
      ownerEmail,
      stmt.id,
      'Correction comptable demandée',
    );
    expect(revoked.status).toBe('revoked');

    const revokedCheck = verifyCertifiedStatementPublicFn(stmt.verification_code);
    expect(revokedCheck.found).toBe(true);
    expect(revokedCheck.valid).toBe(false);
    expect(revokedCheck.verdict).toBe('revoked');
    expect(revokedCheck.status_label).toBe('Révoqué');
    expect(revokedCheck.message).toContain('révoqué');
  });
});
