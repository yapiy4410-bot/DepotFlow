import {ChangeDetectionStrategy, Component, OnInit, inject, signal} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {RouterLink} from '@angular/router';
import {formatFCFA} from '../../core/domain/format';
import {ApiService, AppApiError} from '../../core/services/api';
import {AuthService} from '../../core/services/auth';
import {ExportReportSummary, ExportService} from '../../core/services/export';
import {ToastService} from '../../core/services/toast';
import {ErrorState} from '../../shared/components/error-state';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatCard} from '../../shared/components/stat-card';

interface ImportFeedback {
  entity: 'products' | 'customers';
  imported_count: number;
  skipped_count: number;
  errors: string[];
}

@Component({
  selector: 'app-reports-page',
  imports: [MatIconModule, RouterLink, StatCard, SkeletonLoader, ErrorState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-6">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Rapports & exports
          </h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            Marges réelles (hors consignes), exports PDF / Excel fidèles et import de données
            @if (summary()?.period_start_label && summary()?.period_end_label) {
              <span> · Du {{ summary()!.period_start_label }} au {{ summary()!.period_end_label }}</span>
            }
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <div class="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
            @for (p of periodTabs; track p.key) {
              <button
                type="button"
                (click)="changePeriod(p.key)"
                class="px-3 py-2 rounded-lg text-xs font-semibold min-h-[40px]"
                [class]="period() === p.key ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'"
              >
                {{ p.label }}
              </button>
            }
          </div>

          @if (summary() && auth.can('export_reports')) {
            <button
              type="button"
              (click)="exportPdf()"
              class="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 min-h-[40px] text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">picture_as_pdf</mat-icon>
              <span>PDF</span>
            </button>
            <button
              type="button"
              (click)="exportExcel()"
              class="rounded-xl bg-[#16A34A] text-white px-3.5 py-2 min-h-[40px] text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">table_view</mat-icon>
              <span>Excel (.xlsx)</span>
            </button>
          }
          @if (auth.can('manage_certified_statements')) {
            <a
              routerLink="/certified-statements"
              class="rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white px-3.5 py-2 min-h-[40px] text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">verified</mat-icon>
              <span>Relevé certifié</span>
            </a>
          }
        </div>
      </div>

      @if (loading()) {
        <app-skeleton-loader mode="cards" [count]="4" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadReport()" />
      } @else if (summary()) {
        <!-- Section 1: KPI Cards + Detailed Financial Synthesis -->
        <div class="grid grid-cols-1 min-[380px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <app-stat-card
            label="CA hors consignes"
            [value]="fcfa(summary()!.revenue_excl_deposit)"
            [subtext]="summary()!.sales_count + ' vente(s) validée(s)'"
          />
          <app-stat-card
            label="Marge brute"
            [value]="fcfa(summary()!.gross_margin)"
            [subtext]="'Coût d’achat : ' + fcfa(summary()!.cogs)"
            valueClass="text-[#0B5FFF]"
          />
          <app-stat-card
            label="Charges & commissions"
            [value]="fcfa(summary()!.expenses_total + summary()!.commissions_total + summary()!.losses_cost)"
            [subtext]="'Dépenses ' + fcfa(summary()!.expenses_total) + ' · Liv. ' + fcfa(summary()!.commissions_total)"
            valueClass="text-[#D95B00]"
          />
          <app-stat-card
            label="Bénéfice net estimé"
            [value]="fcfa(summary()!.net_profit)"
            [subtext]="'Consignes exclues : ' + fcfa(summary()!.deposits_charged)"
            [valueClass]="summary()!.net_profit >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'"
          />
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <!-- Detailed 1:1 Financial Breakdown -->
          <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5">
            <h2 class="text-sm font-bold text-slate-900 dark:text-white">
              1. Synthèse financière
            </h2>
            <dl class="space-y-1.5 text-xs">
              <div class="flex justify-between gap-2">
                <dt class="text-slate-500">Ventes validées</dt>
                <dd class="font-mono font-semibold">{{ summary()!.sales_count }}</dd>
              </div>
              <div class="flex justify-between gap-2">
                <dt class="text-slate-500">CA hors consignes</dt>
                <dd class="font-mono font-semibold">{{ fcfa(summary()!.revenue_excl_deposit) }}</dd>
              </div>
              <div class="flex justify-between gap-2">
                <dt class="text-slate-500">Coût d'achat (COGS)</dt>
                <dd class="font-mono">{{ fcfa(summary()!.cogs) }}</dd>
              </div>
              <div class="flex justify-between gap-2">
                <dt class="text-slate-500">Marge brute</dt>
                <dd class="font-mono font-semibold text-[#0B5FFF]">{{ fcfa(summary()!.gross_margin) }}</dd>
              </div>
              <div class="flex justify-between gap-2">
                <dt class="text-slate-500">Consignes facturées (hors CA)</dt>
                <dd class="font-mono">{{ fcfa(summary()!.deposits_charged) }}</dd>
              </div>
              <div class="flex justify-between gap-2">
                <dt class="text-slate-500">Dépenses</dt>
                <dd class="font-mono text-[#D95B00]">-{{ fcfa(summary()!.expenses_total) }}</dd>
              </div>
              <div class="flex justify-between gap-2">
                <dt class="text-slate-500">Commissions livreurs</dt>
                <dd class="font-mono text-[#D95B00]">-{{ fcfa(summary()!.commissions_total) }}</dd>
              </div>
              <div class="flex justify-between gap-2">
                <dt class="text-slate-500">Pertes valorisées</dt>
                <dd class="font-mono text-[#DC2626]">-{{ fcfa(summary()!.losses_cost) }}</dd>
              </div>
              <div class="flex justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-sm">
                <dt class="font-bold">Bénéfice net estimé</dt>
                <dd class="font-mono font-bold" [class]="summary()!.net_profit >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'">
                  {{ fcfa(summary()!.net_profit) }}
                </dd>
              </div>
            </dl>
          </div>

          <!-- Section 2: Payment Breakdown -->
          <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5">
            <h2 class="text-sm font-bold text-slate-900 dark:text-white">
              2. Encaissements par mode de paiement
            </h2>
            <dl class="space-y-2 text-xs">
              <div class="flex justify-between gap-2">
                <dt class="text-slate-500">Espèces</dt>
                <dd class="font-mono font-semibold">{{ fcfa(summary()!.payment_breakdown['cash']) }}</dd>
              </div>
              <div class="flex justify-between gap-2">
                <dt class="text-slate-500">Mobile Money</dt>
                <dd class="font-mono font-semibold">{{ fcfa(summary()!.payment_breakdown['mobile_money']) }}</dd>
              </div>
              <div class="flex justify-between gap-2">
                <dt class="text-slate-500">Banque</dt>
                <dd class="font-mono font-semibold">{{ fcfa(summary()!.payment_breakdown['bank']) }}</dd>
              </div>
              <div class="flex justify-between gap-2">
                <dt class="text-slate-500">Autre</dt>
                <dd class="font-mono font-semibold">{{ fcfa(summary()!.payment_breakdown['other']) }}</dd>
              </div>
            </dl>
          </div>

          <!-- Section 3: Expenses by Category -->
          <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5">
            <h2 class="text-sm font-bold text-slate-900 dark:text-white">
              3. Dépenses par catégorie
            </h2>
            <dl class="space-y-2 text-xs">
              @for (entry of expenseEntries(); track entry.key) {
                <div class="flex justify-between gap-2">
                  <dt class="text-slate-500 capitalize">{{ entry.key }}</dt>
                  <dd class="font-mono font-semibold">{{ fcfa(entry.amount) }}</dd>
                </div>
              }
            </dl>
          </div>
        </div>

        <!-- Section 4: Products Performance (Mobile Cards + Tablet/Desktop Table) -->
        <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div class="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-sm font-bold">
            4. Rentabilité par produit
          </div>

          <div class="sm:hidden divide-y divide-slate-100 dark:divide-slate-800">
            @if (summary()!.products_breakdown.length === 0) {
              <div class="py-6 px-4 text-center text-xs text-slate-500">
                Aucune vente enregistrée sur cette période.
              </div>
            } @else {
              @for (p of summary()!.products_breakdown; track p.name) {
                <div class="p-4 flex items-center justify-between gap-3">
                  <div class="min-w-0">
                    <div class="font-semibold text-sm text-slate-900 dark:text-white truncate">{{ p.name }}</div>
                    <div class="text-xs text-slate-500 font-mono mt-0.5">
                      Qté : {{ p.qty }} · CA : {{ fcfa(p.revenue) }}
                    </div>
                  </div>
                  <div class="text-right shrink-0">
                    <div class="text-[11px] text-slate-400">Marge</div>
                    <div class="font-mono font-bold text-sm text-[#16A34A]">{{ fcfa(p.margin) }}</div>
                  </div>
                </div>
              }
            }
          </div>

          <div class="hidden sm:block overflow-x-auto touch-scroll">
            <table class="w-full text-left border-collapse text-sm">
              <thead>
                <tr class="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 bg-slate-50/70 dark:bg-slate-800/40">
                  <th class="py-2.5 px-4">Produit</th>
                  <th class="py-2.5 px-4 text-right">Quantité</th>
                  <th class="py-2.5 px-4 text-right">Chiffre d'affaires</th>
                  <th class="py-2.5 px-4 text-right">Marge brute</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
                @if (summary()!.products_breakdown.length === 0) {
                  <tr>
                    <td colspan="4" class="py-6 px-4 text-center text-xs text-slate-500">
                      Aucune vente enregistrée sur cette période.
                    </td>
                  </tr>
                } @else {
                  @for (p of summary()!.products_breakdown; track p.name) {
                    <tr>
                      <td class="py-2.5 px-4 font-medium">{{ p.name }}</td>
                      <td class="py-2.5 px-4 text-right font-mono">{{ p.qty }}</td>
                      <td class="py-2.5 px-4 text-right font-mono">{{ fcfa(p.revenue) }}</td>
                      <td class="py-2.5 px-4 text-right font-mono font-semibold text-[#16A34A]">{{ fcfa(p.margin) }}</td>
                    </tr>
                  }
                }
              </tbody>
            </table>
          </div>
        </div>

        <!-- Bulk Import Section -->
        @if (auth.can('import_data')) {
          <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div>
              <h2 class="text-base font-bold">Importer des produits ou clients (Excel / CSV)</h2>
              <p class="text-xs text-slate-500 mt-1">
                Colonnes produits : <code>name, category (gas/water/accessory), brand, size, sale_price, cost_price, deposit_amount, qty_full, qty_empty</code>.
                Colonnes clients : <code>name, phone (10 chiffres CI), type, neighborhood, address, credit_limit</code>.
              </p>
            </div>

            <div class="flex flex-wrap items-center gap-3">
              <label class="inline-flex items-center gap-2 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white px-4 py-2.5 min-h-[44px] text-xs font-semibold cursor-pointer">
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">upload_file</mat-icon>
                <span>{{ importing() ? 'Import en cours...' : 'Importer Produits (.xlsx / .csv)' }}</span>
                <input type="file" accept=".xlsx,.xls,.csv" [disabled]="importing()" class="hidden" (change)="handleImport('products', $event)" />
              </label>

              <label class="inline-flex items-center gap-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-4 py-2.5 min-h-[44px] text-xs font-semibold cursor-pointer">
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">upload_file</mat-icon>
                <span>{{ importing() ? 'Import en cours...' : 'Importer Clients (.xlsx / .csv)' }}</span>
                <input type="file" accept=".xlsx,.xls,.csv" [disabled]="importing()" class="hidden" (change)="handleImport('customers', $event)" />
              </label>

              <button
                type="button"
                (click)="downloadTemplate('products')"
                class="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">download</mat-icon>
                <span>Modèle Produits (.xlsx)</span>
              </button>

              <button
                type="button"
                (click)="downloadTemplate('customers')"
                class="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">download</mat-icon>
                <span>Modèle Clients (.xlsx)</span>
              </button>
            </div>

            @if (importFeedback()) {
              <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5 space-y-1.5 text-xs">
                <div class="font-semibold text-slate-900 dark:text-white">
                  Résultat import ({{ importFeedback()!.entity === 'products' ? 'Produits' : 'Clients' }}) :
                  <span class="text-[#16A34A]">{{ importFeedback()!.imported_count }} importé(s)</span>
                  @if (importFeedback()!.skipped_count > 0) {
                    · <span class="text-[#D95B00]">{{ importFeedback()!.skipped_count }} ignoré(s)</span>
                  }
                </div>
                @if (importFeedback()!.errors.length > 0) {
                  <ul class="list-disc pl-5 space-y-0.5 text-slate-600 dark:text-slate-300">
                    @for (errLine of importFeedback()!.errors; track errLine) {
                      <li>{{ errLine }}</li>
                    }
                  </ul>
                }
              </div>
            }
          </div>
        }
      }
    </div>
  `,
})
export class ReportsPage implements OnInit {
  private readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  private readonly exportSvc = inject(ExportService);
  private readonly toast = inject(ToastService);

  readonly loading = signal(true);
  readonly importing = signal(false);
  readonly errorMsg = signal('');
  readonly period = signal<'daily' | 'weekly' | 'monthly'>('weekly');
  readonly summary = signal<ExportReportSummary | null>(null);
  readonly importFeedback = signal<ImportFeedback | null>(null);

  readonly periodTabs: {key: 'daily' | 'weekly' | 'monthly'; label: string}[] = [
    {key: 'daily', label: 'Journalier'},
    {key: 'weekly', label: 'Hebdo (7 j)'},
    {key: 'monthly', label: 'Mensuel (30 j)'},
  ];

  ngOnInit(): void {
    void this.loadReport();
  }

  changePeriod(p: 'daily' | 'weekly' | 'monthly'): void {
    this.period.set(p);
    void this.loadReport();
  }

  expenseEntries(): {key: string; amount: number}[] {
    const s = this.summary();
    if (!s) return [];
    return Object.entries(s.expenses_by_category).map(([key, amount]) => ({key, amount}));
  }

  async loadReport(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const res = await this.api.get<ExportReportSummary>(`/reports/summary?period=${this.period()}`);
      this.summary.set(res);
    } catch (err) {
      this.errorMsg.set(
        err instanceof AppApiError ? err.message : 'Erreur lors du chargement du rapport.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  exportPdf(): void {
    const s = this.summary();
    if (!s) return;
    const label = this.periodTabs.find((t) => t.key === this.period())?.label ?? 'Hebdo';
    void this.exportSvc.downloadReportPdf({
      depotName: this.auth.depot()?.name || 'DepotFlow',
      periodLabel: label,
      summary: s,
    });
    this.toast.success('Rapport PDF généré');
  }

  exportExcel(): void {
    const s = this.summary();
    if (!s) return;
    const label = this.periodTabs.find((t) => t.key === this.period())?.label ?? s.period;
    void this.exportSvc.exportExcel(`depotflow-rapport-${this.period()}`, [
      {
        name: 'Synthèse',
        rows: [
          {
            Période: label,
            Début: s.period_start_label ?? '',
            Fin: s.period_end_label ?? '',
            Ventes_Validées: s.sales_count,
            CA_Hors_Consignes_FCFA: s.revenue_excl_deposit,
            COGS_FCFA: s.cogs,
            Marge_Brute_FCFA: s.gross_margin,
            Consignes_Facturées_FCFA: s.deposits_charged,
            Dépenses_FCFA: s.expenses_total,
            Commissions_Livreurs_FCFA: s.commissions_total,
            Pertes_Valorisées_FCFA: s.losses_cost,
            Bénéfice_Net_Estimé_FCFA: s.net_profit,
          },
        ],
      },
      {
        name: 'Paiements',
        rows: [
          {Mode: 'Espèces', Montant_FCFA: s.payment_breakdown['cash'] ?? 0},
          {Mode: 'Mobile Money', Montant_FCFA: s.payment_breakdown['mobile_money'] ?? 0},
          {Mode: 'Banque', Montant_FCFA: s.payment_breakdown['bank'] ?? 0},
          {Mode: 'Autre', Montant_FCFA: s.payment_breakdown['other'] ?? 0},
        ],
      },
      {
        name: 'Dépenses',
        rows: Object.entries(s.expenses_by_category).map(([cat, amount]) => ({
          Catégorie: cat,
          Montant_FCFA: amount,
        })),
      },
      {
        name: 'Produits',
        rows: s.products_breakdown.map((p) => ({
          Produit: p.name,
          Quantité: p.qty,
          CA_FCFA: p.revenue,
          Marge_Brute_FCFA: p.margin,
        })),
      },
    ]);
    this.toast.success('Export Excel téléchargé');
  }

  downloadTemplate(entity: 'products' | 'customers'): void {
    if (entity === 'products') {
      void this.exportSvc.exportExcel('modele-import-produits', [
        {
          name: 'Produits',
          rows: [
            {
              name: 'Gaz Oryx 12.5 kg',
              category: 'gas',
              brand: 'Oryx',
              size: '12.5 kg',
              sale_price: 6500,
              cost_price: 5300,
              deposit_amount: 15000,
              qty_full: 20,
              qty_empty: 5,
            },
          ],
        },
      ]);
    } else {
      void this.exportSvc.exportExcel('modele-import-clients', [
        {
          name: 'Clients',
          rows: [
            {
              name: 'Maquis Le Palmier',
              phone: '0708091011',
              type: 'restaurant',
              neighborhood: 'Commerce',
              address: 'Rue des Jardins',
              credit_limit: 50000,
            },
          ],
        },
      ]);
    }
    this.toast.success('Modèle Excel téléchargé');
  }

  async handleImport(entity: 'products' | 'customers', event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file || this.importing()) return;
    this.importing.set(true);
    try {
      const rows = await this.exportSvc.parseSpreadsheetFile(file);
      const res = await this.api.post<{
        imported_count: number;
        skipped_count: number;
        errors: string[];
      }>('/import', {entity, rows});
      this.importFeedback.set({
        entity,
        imported_count: res.imported_count,
        skipped_count: res.skipped_count ?? 0,
        errors: res.errors ?? [],
      });
      this.toast.success(
        'Import terminé',
        `${res.imported_count} importé(s), ${res.skipped_count ?? 0} ignoré(s).`,
      );
    } catch (err) {
      this.toast.error('Échec import', err instanceof Error ? err.message : 'Format invalide.');
    } finally {
      this.importing.set(false);
      input.value = '';
    }
  }

  fcfa(v: number): string {
    return formatFCFA(v);
  }
}
