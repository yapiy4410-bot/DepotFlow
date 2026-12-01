import {Injectable} from '@angular/core';
import {formatDateTimeCI, formatFCFA} from '../domain/format';
import {CertifiedStatement, Depot, Sale} from '../domain/models';

export interface ExportReportSummary {
  period: 'daily' | 'weekly' | 'monthly';
  period_start_label?: string;
  period_end_label?: string;
  sales_count: number;
  revenue_excl_deposit: number;
  deposits_charged: number;
  cogs: number;
  gross_margin: number;
  expenses_total: number;
  commissions_total: number;
  losses_cost: number;
  net_profit: number;
  expenses_by_category: Record<string, number>;
  payment_breakdown: Record<string, number>;
  products_breakdown: {name: string; qty: number; revenue: number; margin: number}[];
}

function pdfSafe(text: string): string {
  return text
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/[’‘]/g, "'")
    .replace(/[«»]/g, '"')
    .replace(/[—–]/g, '-');
}

@Injectable({providedIn: 'root'})
export class ExportService {
  async downloadSaleReceiptPdf(sale: Sale, depot: Depot | null): Promise<void> {
    const {jsPDF} = await import('jspdf');
    const doc = new jsPDF({unit: 'mm', format: [80, 180]});
    let y = 10;
    const line = (text: string, size = 9, bold = false) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.setFontSize(size);
      doc.text(pdfSafe(text), 6, y);
      y += size * 0.52 + 1.5;
    };

    line(depot?.name || 'DepotFlow', 12, true);
    if (depot?.city) line(`${depot.city} - ${depot.address}`, 8);
    if (depot?.phone) line(`Tél : ${depot.phone}`, 8);
    line('------------------------------------------', 8);
    line(`Reçu : ${sale.number}`, 10, true);
    line(`Date : ${formatDateTimeCI(sale.date)}`, 8);
    line(`Client : ${sale.customer_name || 'Client comptoir'}`, 8);
    line(`Canal : ${sale.channel === 'delivery' ? 'Livraison' : 'Comptoir'}`, 8);
    line('------------------------------------------', 8);

    for (const item of sale.items ?? []) {
      line(`${item.quantity}x ${item.product_name || 'Produit'}`, 8.5, true);
      line(
        `   ${formatFCFA(item.unit_price)} | Vides: ${item.empties_returned} | Consigne: ${formatFCFA(item.deposits_charged)}`,
        7.5,
      );
      line(`   Total ligne : ${formatFCFA(item.line_total)}`, 8);
    }

    line('------------------------------------------', 8);
    line(`Sous-total : ${formatFCFA(sale.subtotal)}`, 8.5);
    if (sale.discount > 0) line(`Remise : -${formatFCFA(sale.discount)}`, 8.5);
    if (sale.deposit_total > 0) line(`Consignes : ${formatFCFA(sale.deposit_total)}`, 8.5);
    line(`TOTAL À PAYER : ${formatFCFA(sale.total_due)}`, 10, true);
    line(`Montant payé : ${formatFCFA(sale.paid_amount)}`, 9);
    const rest = Math.max(0, sale.total_due - sale.paid_amount);
    if (rest > 0) {
      line(`RESTE DÛ (CRÉDIT) : ${formatFCFA(rest)}`, 9, true);
    }
    line('------------------------------------------', 8);
    line('Merci de votre confiance !', 8);

    doc.save(`recu-${sale.number}.pdf`);
  }

  async downloadReportPdf(params: {
    depotName: string;
    periodLabel: string;
    summary: ExportReportSummary;
  }): Promise<void> {
    const {jsPDF} = await import('jspdf');
    const doc = new jsPDF({unit: 'mm', format: 'a4'});
    let y = 18;
    const add = (text: string, size = 10, bold = false) => {
      if (y > 275) {
        doc.addPage();
        y = 18;
      }
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.setFontSize(size);
      doc.text(pdfSafe(text), 16, y);
      y += size * 0.55 + 2;
    };

    const s = params.summary;
    const rangeLabel =
      s.period_start_label && s.period_end_label
        ? `${s.period_start_label} au ${s.period_end_label}`
        : params.periodLabel;

    add(`DepotFlow - Rapport financier (${params.periodLabel})`, 15, true);
    add(`Dépôt : ${params.depotName}`, 10);
    add(`Période : ${rangeLabel} | Généré le : ${formatDateTimeCI(new Date())}`, 9);
    y += 4;

    add('1. Synthèse financière', 12, true);
    add(`Nombre de ventes validées : ${s.sales_count}`);
    add(`Chiffre d'affaires (hors consignes) : ${formatFCFA(s.revenue_excl_deposit)}`);
    add(`Coût d'achat (COGS) : ${formatFCFA(s.cogs)}`);
    add(`Marge brute : ${formatFCFA(s.gross_margin)}`);
    add(`Consignes facturées (hors CA) : ${formatFCFA(s.deposits_charged)}`);
    add(`Dépenses : ${formatFCFA(s.expenses_total)}`);
    add(`Commissions livreurs : ${formatFCFA(s.commissions_total)}`);
    add(`Pertes valorisées : ${formatFCFA(s.losses_cost)}`);
    add(`BÉNÉFICE NET ESTIMÉ : ${formatFCFA(s.net_profit)}`, 11, true);
    y += 4;

    add('2. Encaissements par mode de paiement', 12, true);
    add(`Espèces : ${formatFCFA(s.payment_breakdown['cash'] ?? 0)}`);
    add(`Mobile Money : ${formatFCFA(s.payment_breakdown['mobile_money'] ?? 0)}`);
    add(`Banque : ${formatFCFA(s.payment_breakdown['bank'] ?? 0)}`);
    add(`Autre : ${formatFCFA(s.payment_breakdown['other'] ?? 0)}`);
    y += 4;

    add('3. Répartition des dépenses par catégorie', 12, true);
    for (const [cat, amount] of Object.entries(s.expenses_by_category)) {
      add(`${cat.charAt(0).toUpperCase() + cat.slice(1)} : ${formatFCFA(amount)}`, 9.5);
    }
    y += 4;

    add('4. Rentabilité par produit', 12, true);
    if (s.products_breakdown.length === 0) {
      add('Aucune vente enregistrée sur la période.', 9.5);
    } else {
      for (const p of s.products_breakdown) {
        add(
          `${p.name} - Qté: ${p.qty} | CA: ${formatFCFA(p.revenue)} | Marge: ${formatFCFA(p.margin)}`,
          9.5,
        );
      }
    }

    doc.save(`rapport-depotflow-${s.period}.pdf`);
  }

  async exportExcel(
    filename: string,
    sheets: {name: string; rows: Record<string, unknown>[]}[],
  ): Promise<void> {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    for (const s of sheets) {
      const ws = XLSX.utils.json_to_sheet(s.rows);
      XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31));
    }
    XLSX.writeFile(wb, `${filename}.xlsx`);
  }

  async parseSpreadsheetFile(file: File): Promise<Record<string, unknown>[]> {
    const XLSX = await import('xlsx');
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, {type: 'array'});
    const firstSheet = wb.SheetNames[0];
    if (!firstSheet) return [];
    const ws = wb.Sheets[firstSheet];
    return XLSX.utils.sheet_to_json<Record<string, unknown>>(ws);
  }

  async generateQrDataUrl(text: string): Promise<string> {
    if (typeof window === 'undefined') return '';
    const QRCode = await import('qrcode');
    return QRCode.toDataURL(text, {
      width: 240,
      margin: 1,
      errorCorrectionLevel: 'M',
    });
  }

  async downloadCertifiedStatementPdf(
    statement: CertifiedStatement,
    verifyUrl: string,
  ): Promise<void> {
    if (typeof window === 'undefined') return;
    const [{jsPDF}, qrDataUrl] = await Promise.all([
      import('jspdf'),
      this.generateQrDataUrl(verifyUrl),
    ]);

    // compress: false preserves clear readable PDF streams for verifiable text/figure checks
    const doc = new jsPDF({unit: 'mm', format: 'a4', compress: false});
    const pageWidth = 210;
    const leftMargin = 14;
    const contentWidth = pageWidth - leftMargin * 2;
    let y = 16;

    const ensureSpace = (neededMm: number) => {
      if (y + neededMm > 272) {
        doc.addPage();
        y = 16;
      }
    };

    const addLine = (
      text: string,
      size = 9.5,
      bold = false,
      x = leftMargin,
      maxWidth = contentWidth,
    ) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.setFontSize(size);
      const wrapped = doc.splitTextToSize(pdfSafe(text), maxWidth) as string[];
      for (const lineStr of wrapped) {
        ensureSpace(size * 0.52 + 2);
        doc.text(lineStr, x, y);
        y += size * 0.48 + 1.6;
      }
    };

    const addSectionTitle = (title: string) => {
      ensureSpace(12);
      y += 2;
      doc.setDrawColor(203, 213, 225);
      doc.line(leftMargin, y, pageWidth - leftMargin, y);
      y += 4.5;
      addLine(title, 11, true);
    };

    // Header + QR Code on top-right
    if (qrDataUrl) {
      doc.addImage(qrDataUrl, 'PNG', pageWidth - leftMargin - 30, 13, 30, 30);
    }

    addLine(`DEPOTFLOW - RELEVÉ DE REVENUS CERTIFIÉ (${statement.period_months} MOIS)`, 13, true, leftMargin, contentWidth - 34);
    addLine(`Référence : ${statement.reference_number} | Code : ${statement.verification_code}`, 9.5, true, leftMargin, contentWidth - 34);
    addLine(`Dépôt : ${statement.depot_name} (${statement.depot_city})`, 9.5, false, leftMargin, contentWidth - 34);
    if (statement.depot_address || statement.depot_phone) {
      addLine(`${statement.depot_address} | Tél : ${statement.depot_phone}`, 8.5, false, leftMargin, contentWidth - 34);
    }
    addLine(
      `Période : Du ${statement.period_start_label} au ${statement.period_end_label}`,
      9,
      false,
      leftMargin,
      contentWidth - 34,
    );
    addLine(
      `Émis le : ${formatDateTimeCI(statement.created_at)} | Statut : ${statement.status === 'revoked' ? 'RÉVOQUÉ' : 'ACTIF'}`,
      9,
      true,
      leftMargin,
      contentWidth - 34,
    );

    if (y < 46) y = 46;

    // Prominent Disclaimer Box
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(148, 163, 184);
    doc.rect(leftMargin, y, contentWidth, 12, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(pdfSafe(statement.disclaimer), leftMargin + 3, y + 5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text(
      pdfSafe(`Vérification publique : ${verifyUrl}`),
      leftMargin + 3,
      y + 9.5,
      {maxWidth: contentWidth - 6},
    );
    y += 15;

    // 1. Synthèse financière globale
    const t = statement.totals;
    addSectionTitle('1. Synthèse financière globale');
    addLine(`Nombre de ventes validées : ${t.sales_count}`, 9.5);
    addLine(`CA hors consignes : ${formatFCFA(t.revenue_excl_deposit)}`, 9.5, true);
    addLine(`Coût d'achat (COGS) : ${formatFCFA(t.cogs)}`, 9.5);
    addLine(`Marge brute : ${formatFCFA(t.gross_margin)}`, 9.5, true);
    addLine(`Consignes facturées (hors CA) : ${formatFCFA(t.deposits_charged)}`, 9.5);
    addLine(`Dépenses : ${formatFCFA(t.expenses_total)}`, 9.5);
    addLine(`Commissions livreurs : ${formatFCFA(t.commissions_total)}`, 9.5);
    addLine(`Pertes valorisées : ${formatFCFA(t.losses_cost)}`, 9.5);
    addLine(`Bénéfice net estimé : ${formatFCFA(t.net_profit)}`, 10.5, true);

    // 2. Paragraphe de synthèse IA relu avant génération
    addSectionTitle('2. Synthèse analytique (relue et validée avant émission)');
    addLine(statement.ai_summary, 9.5);
    addLine(
      `Relu et validé par : ${statement.ai_reviewed_by} le ${formatDateTimeCI(statement.ai_reviewed_at)}`,
      8,
    );

    // 3. Encaissements par mode de paiement
    addSectionTitle('3. Encaissements par mode de paiement');
    addLine(
      `Espèces : ${formatFCFA(t.cash_collected)} | Mobile Money : ${formatFCFA(t.mobile_money_collected)} | Banque : ${formatFCFA(t.bank_collected)} | Autre : ${formatFCFA(t.other_collected)}`,
      9,
    );

    // 4. Dépenses par catégorie
    addSectionTitle('4. Dépenses par catégorie');
    const expParts = Object.entries(t.expenses_by_category).map(
      ([cat, amt]) => `${cat.charAt(0).toUpperCase() + cat.slice(1)} : ${formatFCFA(amt)}`,
    );
    addLine(expParts.join(' | '), 8.5);

    // 5. Détail mensuel
    addSectionTitle(`5. Détail mensuel (${statement.period_months} mois)`);
    for (const m of statement.monthly_breakdown) {
      const charges = m.expenses_total + m.commissions_total + m.losses_cost;
      addLine(
        `${m.month_label} - Ventes: ${m.sales_count} | CA: ${formatFCFA(m.revenue_excl_deposit)} | Marge: ${formatFCFA(m.gross_margin)} | Charges: ${formatFCFA(charges)} | Net: ${formatFCFA(m.net_profit)}`,
        8.5,
      );
    }

    // 6. Top produits
    addSectionTitle('6. Performance produits (hors consignes)');
    if (t.products_breakdown.length === 0) {
      addLine('Aucune vente enregistrée sur la période.', 8.5);
    } else {
      for (const p of t.products_breakdown.slice(0, 12)) {
        addLine(
          `${p.name} - Qté: ${p.qty} | CA: ${formatFCFA(p.revenue)} | Marge: ${formatFCFA(p.margin)}`,
          8.5,
        );
      }
    }

    // 7. Situation agrégée sans donnée personnelle client
    addSectionTitle('7. Situation agrégée des comptes (aucune donnée client)');
    addLine(
      `Total créances clients : ${formatFCFA(t.customer_debts_total)} | Total consignes détenues : ${formatFCFA(t.deposits_held_total)} | Total dettes fournisseurs : ${formatFCFA(t.supplier_debts_total)}`,
      8.5,
    );

    // 8. Empreinte SHA-256 et vérification
    addSectionTitle('8. Intégrité cryptographique & vérification');
    addLine(`Empreinte SHA-256 : ${statement.sha256_hash}`, 8.5, true);
    addLine(`URL publique : ${verifyUrl}`, 8);
    addLine(statement.disclaimer, 8.5, true);

    // Add page footers with disclaimer
    const pageCount = doc.getNumberOfPages();
    for (let i = 1; i <= pageCount; i += 1) {
      doc.setPage(i);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.text(
        pdfSafe(
          `${statement.reference_number} | SHA-256: ${statement.sha256_hash.slice(0, 24)}... | non certifié par un expert-comptable | Page ${i}/${pageCount}`,
        ),
        leftMargin,
        288,
      );
    }

    doc.save(`releve-certifie-${statement.reference_number}-${statement.period_months}m.pdf`);
  }
}
