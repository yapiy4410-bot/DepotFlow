import {isPlatformBrowser} from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  PLATFORM_ID,
  inject,
  signal,
} from '@angular/core';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {RouterLink} from '@angular/router';
import {formatDateTimeCI, formatFCFA} from '../../core/domain/format';
import {
  CertifiedStatement,
  CertifiedStatementMonthRow,
  CertifiedStatementPeriodMonths,
  CertifiedStatementSummaryTotals,
} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';
import {ExportService} from '../../core/services/export';
import {ToastService} from '../../core/services/toast';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatCard} from '../../shared/components/stat-card';
import {StatusBadge} from '../../shared/components/status-badge';

interface StatementPreviewResponse {
  depot_name: string;
  depot_city: string;
  depot_address: string;
  depot_phone: string;
  period_months: CertifiedStatementPeriodMonths;
  period_start_label: string;
  period_end_label: string;
  disclaimer: string;
  totals: CertifiedStatementSummaryTotals;
  monthly_breakdown: CertifiedStatementMonthRow[];
}

@Component({
  selector: 'app-certified-statements-page',
  imports: [
    ReactiveFormsModule,
    MatIconModule,
    RouterLink,
    StatCard,
    StatusBadge,
    SkeletonLoader,
    ErrorState,
    EmptyState,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-6">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Relevés de revenus certifiés
          </h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            Document officiel sur 6 ou 12 mois avec empreinte SHA-256, QR code de vérification publique et synthèse IA relue (réservé au propriétaire)
          </p>
        </div>

        <div class="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 self-start sm:self-auto">
          <button
            type="button"
            (click)="selectMonths(6)"
            class="px-3.5 py-2 rounded-lg text-xs font-semibold min-h-[40px]"
            [class]="months() === 6 ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'"
          >
            6 mois
          </button>
          <button
            type="button"
            (click)="selectMonths(12)"
            class="px-3.5 py-2 rounded-lg text-xs font-semibold min-h-[40px]"
            [class]="months() === 12 ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'"
          >
            12 mois
          </button>
        </div>
      </div>

      <!-- Legal Disclaimer Notice -->
      <div class="rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 p-3.5 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
        <mat-icon class="!text-[18px] !w-[18px] !h-[18px] shrink-0 text-[#D95B00] mt-0.5">verified_user</mat-icon>
        <div>
          <strong>Mention obligatoire sur le document :</strong>
          Document généré automatiquement par DepotFlow — non certifié par un expert-comptable. Aucune donnée personnelle client n'est exposée sur le relevé ou sa page publique de vérification.
        </div>
      </div>

      @if (loading()) {
        <app-skeleton-loader mode="cards" [count]="4" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadAll()" />
      } @else if (preview()) {
        <!-- Summary KPI Strip (100% matching Reports formula) -->
        <div class="grid grid-cols-1 min-[380px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <app-stat-card
            [label]="'CA hors consignes (' + months() + ' mois)'"
            [value]="fcfa(preview()!.totals.revenue_excl_deposit)"
            [subtext]="preview()!.totals.sales_count + ' vente(s) · Du ' + preview()!.period_start_label + ' au ' + preview()!.period_end_label"
          />
          <app-stat-card
            label="Marge brute"
            [value]="fcfa(preview()!.totals.gross_margin)"
            [subtext]="'COGS : ' + fcfa(preview()!.totals.cogs)"
            valueClass="text-[#0B5FFF] dark:text-[#60A5FA]"
          />
          <app-stat-card
            label="Charges totales"
            [value]="fcfa(preview()!.totals.expenses_total + preview()!.totals.commissions_total + preview()!.totals.losses_cost)"
            [subtext]="'Dép. ' + fcfa(preview()!.totals.expenses_total) + ' · Liv. ' + fcfa(preview()!.totals.commissions_total)"
            valueClass="text-[#D95B00]"
          />
          <app-stat-card
            label="Bénéfice net estimé"
            [value]="fcfa(preview()!.totals.net_profit)"
            [subtext]="'Consignes hors CA : ' + fcfa(preview()!.totals.deposits_charged)"
            [valueClass]="preview()!.totals.net_profit >= 0 ? 'text-[#16A34A] dark:text-[#4ADE80]' : 'text-[#DC2626]'"
          />
        </div>

        <!-- Step 1 & 2: AI Synthesis Review + Issue Action -->
        <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 class="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <mat-icon class="text-[#0B5FFF] !text-[20px] !w-[20px] !h-[20px]">auto_awesome</mat-icon>
                <span>Paragraphe de synthèse IA à relire avant génération</span>
              </h2>
              <p class="text-xs text-slate-500 dark:text-slate-400">
                Générez la synthèse chiffrée par l'IA, ajustez-la si besoin, puis confirmez votre relecture pour sceller le relevé (SHA-256 + QR code).
              </p>
            </div>
            <button
              type="button"
              [disabled]="generatingDraft()"
              (click)="generateAiDraft()"
              class="inline-flex items-center justify-center gap-2 rounded-xl border border-[#0B5FFF]/40 bg-[#0B5FFF]/10 text-[#0B5FFF] dark:text-[#60A5FA] hover:bg-[#0B5FFF]/15 px-4 py-2.5 min-h-[44px] text-xs font-semibold disabled:opacity-50 shrink-0"
            >
              <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">psychology</mat-icon>
              <span>{{ generatingDraft() ? 'Rédaction IA...' : 'Générer la synthèse IA à relire' }}</span>
            </button>
          </div>

          <div>
            <label for="cert-ai-summary" class="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Paragraphe de synthèse analytique (modifiable avant validation) *
            </label>
            <textarea
              id="cert-ai-summary"
              rows="4"
              [formControl]="aiSummaryCtrl"
              placeholder="Cliquez sur « Générer la synthèse IA à relire » ou saisissez votre synthèse financière..."
              class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3.5 text-sm leading-relaxed"
            ></textarea>
          </div>

          <label class="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none min-h-[40px]">
            <input
              type="checkbox"
              [formControl]="reviewedCtrl"
              class="mt-0.5 w-5 h-5 rounded border-slate-300 text-[#0B5FFF]"
            />
            <span>
              <strong>Confirmation de relecture :</strong> je certifie avoir relu ce paragraphe de synthèse et vérifié les totaux ci-dessous avant la signature SHA-256 et la génération du PDF.
            </span>
          </label>

          <div class="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              [disabled]="issuing() || !reviewedCtrl.value || aiSummaryCtrl.value.trim().length < 20"
              (click)="issueStatement()"
              class="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white px-5 py-2.5 min-h-[44px] text-sm font-semibold disabled:opacity-50"
            >
              <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">verified</mat-icon>
              <span>{{ issuing() ? 'Signature & émission...' : 'Émettre le relevé certifié & télécharger PDF' }}</span>
            </button>
          </div>
        </div>

        <!-- Monthly Breakdown & Aggregates Preview -->
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div class="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div class="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-sm font-bold">
              Détail mensuel ({{ months() }} mois)
            </div>

            <div class="sm:hidden divide-y divide-slate-100 dark:divide-slate-800">
              @for (m of preview()!.monthly_breakdown; track m.month_key) {
                <div class="p-3.5 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <div class="font-bold capitalize text-slate-900 dark:text-white">{{ m.month_label }}</div>
                    <div class="text-slate-500 mt-0.5">{{ m.sales_count }} vente(s) · CA {{ fcfa(m.revenue_excl_deposit) }}</div>
                  </div>
                  <div class="text-right">
                    <div class="text-[11px] text-slate-400">Net</div>
                    <div class="font-mono font-bold" [class]="m.net_profit >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'">
                      {{ fcfa(m.net_profit) }}
                    </div>
                  </div>
                </div>
              }
            </div>

            <div class="hidden sm:block overflow-x-auto touch-scroll">
              <table class="w-full text-left border-collapse text-xs">
                <thead>
                  <tr class="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-slate-500 font-semibold">
                    <th class="py-2.5 px-3">Mois</th>
                    <th class="py-2.5 px-3 text-right">Ventes</th>
                    <th class="py-2.5 px-3 text-right">CA hors cons.</th>
                    <th class="py-2.5 px-3 text-right">Marge brute</th>
                    <th class="py-2.5 px-3 text-right">Charges</th>
                    <th class="py-2.5 px-3 text-right">Bénéfice net</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
                  @for (m of preview()!.monthly_breakdown; track m.month_key) {
                    <tr>
                      <td class="py-2 px-3 font-medium capitalize">{{ m.month_label }}</td>
                      <td class="py-2 px-3 text-right font-mono">{{ m.sales_count }}</td>
                      <td class="py-2 px-3 text-right font-mono">{{ fcfa(m.revenue_excl_deposit) }}</td>
                      <td class="py-2 px-3 text-right font-mono text-[#0B5FFF]">{{ fcfa(m.gross_margin) }}</td>
                      <td class="py-2 px-3 text-right font-mono text-[#D95B00]">
                        {{ fcfa(m.expenses_total + m.commissions_total + m.losses_cost) }}
                      </td>
                      <td
                        class="py-2 px-3 text-right font-mono font-bold"
                        [class]="m.net_profit >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'"
                      >
                        {{ fcfa(m.net_profit) }}
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </div>

          <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 text-xs">
            <h3 class="text-sm font-bold text-slate-900 dark:text-white">
              Encaissements & situation agrégée
            </h3>
            <dl class="space-y-1.5">
              <div class="flex justify-between gap-2">
                <dt class="text-slate-500">Espèces</dt>
                <dd class="font-mono font-semibold">{{ fcfa(preview()!.totals.cash_collected) }}</dd>
              </div>
              <div class="flex justify-between gap-2">
                <dt class="text-slate-500">Mobile Money</dt>
                <dd class="font-mono font-semibold">{{ fcfa(preview()!.totals.mobile_money_collected) }}</dd>
              </div>
              <div class="flex justify-between gap-2">
                <dt class="text-slate-500">Banque</dt>
                <dd class="font-mono font-semibold">{{ fcfa(preview()!.totals.bank_collected) }}</dd>
              </div>
              <div class="flex justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <dt class="text-slate-500">Créances clients (total agrégé)</dt>
                <dd class="font-mono font-semibold">{{ fcfa(preview()!.totals.customer_debts_total) }}</dd>
              </div>
              <div class="flex justify-between gap-2">
                <dt class="text-slate-500">Consignes détenues</dt>
                <dd class="font-mono font-semibold">{{ fcfa(preview()!.totals.deposits_held_total) }}</dd>
              </div>
              <div class="flex justify-between gap-2">
                <dt class="text-slate-500">Dettes fournisseurs</dt>
                <dd class="font-mono font-semibold">{{ fcfa(preview()!.totals.supplier_debts_total) }}</dd>
              </div>
            </dl>
          </div>
        </div>

        <!-- History of Issued Certified Statements -->
        <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-base font-bold text-slate-900 dark:text-white">
              Historique des relevés émis ({{ statements().length }})
            </h2>
            <a
              routerLink="/verify"
              class="text-xs font-semibold text-[#0B5FFF] hover:underline inline-flex items-center gap-1"
            >
              <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">qr_code_scanner</mat-icon>
              <span>Page publique de vérification</span>
            </a>
          </div>

          @if (statements().length === 0) {
            <app-empty-state
              icon="verified"
              title="Aucun relevé certifié émis"
              description="Relisez la synthèse IA ci-dessus puis cliquez sur « Émettre le relevé certifié » pour générer votre premier PDF signé."
            />
          } @else {
            <div class="space-y-3">
              @for (st of statements(); track st.id) {
                <div class="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                  <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div class="min-w-0 space-y-1">
                      <div class="flex flex-wrap items-center gap-2">
                        <span class="font-mono font-bold text-sm text-slate-900 dark:text-white">
                          {{ st.reference_number }}
                        </span>
                        <span class="text-xs font-mono text-slate-500">
                          {{ st.verification_code }}
                        </span>
                        <app-status-badge
                          [label]="st.status === 'revoked' ? 'Révoqué' : 'Actif'"
                          [tone]="st.status === 'revoked' ? 'danger' : 'success'"
                        />
                        <span class="text-xs rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 font-medium">
                          {{ st.period_months }} mois
                        </span>
                      </div>
                      <div class="text-xs text-slate-500">
                        Du {{ st.period_start_label }} au {{ st.period_end_label }} · Émis le {{ formatDateTime(st.created_at) }}
                      </div>
                      <div class="text-xs text-slate-700 dark:text-slate-300">
                        CA : <strong class="font-mono">{{ fcfa(st.totals.revenue_excl_deposit) }}</strong> ·
                        Bénéfice net : <strong class="font-mono">{{ fcfa(st.totals.net_profit) }}</strong>
                      </div>
                      <div class="text-[11px] font-mono text-slate-500 break-all">
                        SHA-256 : {{ st.sha256_hash }}
                      </div>
                      @if (st.status === 'revoked' && st.revoke_reason) {
                        <div class="text-xs text-[#DC2626] font-medium">
                          Révoqué le {{ formatDateTime(st.revoked_at) }} — Motif : {{ st.revoke_reason }}
                        </div>
                      }
                    </div>

                    <div class="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        (click)="downloadPdf(st)"
                        class="inline-flex items-center gap-1.5 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white px-3.5 py-2 min-h-[40px] text-xs font-semibold"
                      >
                        <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">picture_as_pdf</mat-icon>
                        <span>PDF</span>
                      </button>

                      <a
                        [routerLink]="['/verify', st.verification_code]"
                        [queryParams]="{h: st.sha256_hash}"
                        class="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 min-h-[40px] text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">open_in_new</mat-icon>
                        <span>Vérifier</span>
                      </a>

                      <button
                        type="button"
                        (click)="openQrModal(st)"
                        class="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 min-h-[40px] text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">qr_code_2</mat-icon>
                        <span>QR</span>
                      </button>

                      @if (st.status === 'active') {
                        <button
                          type="button"
                          (click)="openRevokeModal(st)"
                          class="inline-flex items-center gap-1.5 rounded-xl border border-[#DC2626]/40 text-[#DC2626] px-3 py-2 min-h-[40px] text-xs font-semibold hover:bg-[#DC2626]/5"
                        >
                          <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">block</mat-icon>
                          <span>Révoquer</span>
                        </button>
                      }
                    </div>
                  </div>
                </div>
              }
            </div>
          }
        </div>
      }

      <!-- QR Code Modal -->
      @if (qrTarget()) {
        <div class="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-y-auto touch-scroll p-4 px-safe py-safe">
          <button
            type="button"
            aria-label="Fermer le QR code"
            (click)="qrTarget.set(null)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <div class="my-auto relative z-10 w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 text-center shadow-xl">
            <h3 class="text-base font-bold">{{ qrTarget()!.reference_number }}</h3>
            <p class="text-xs text-slate-500">
              Scannez ce QR code pour vérifier l'authenticité du relevé sur la page publique.
            </p>
            @if (qrPreviewUrl()) {
              <img
                [src]="qrPreviewUrl()"
                alt="QR code de vérification"
                class="w-48 h-48 mx-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white p-2"
              />
            }
            <div class="text-[11px] font-mono text-slate-500 break-all">
              {{ buildVerifyUrl(qrTarget()!) }}
            </div>
            <button
              type="button"
              (click)="qrTarget.set(null)"
              class="w-full rounded-xl bg-[#0B5FFF] text-white font-semibold py-2.5 min-h-[44px] text-sm"
            >
              Fermer
            </button>
          </div>
        </div>
      }

      <!-- Revoke Modal -->
      @if (revokeTarget()) {
        <div class="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-y-auto touch-scroll p-4 px-safe py-safe">
          <button
            type="button"
            aria-label="Fermer la révocation"
            (click)="revokeTarget.set(null)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <div class="my-auto relative z-10 w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 shadow-xl">
            <h3 class="text-base font-bold text-[#DC2626]">
              Révoquer le relevé {{ revokeTarget()!.reference_number }}
            </h3>
            <p class="text-xs text-slate-500">
              Une fois révoqué, toute vérification via le QR code ou le code affichera le statut <strong>« Révoqué »</strong>.
            </p>
            <div>
              <label for="revoke-reason-input" class="block text-xs font-medium mb-1">Motif de révocation *</label>
              <input
                id="revoke-reason-input"
                type="text"
                [formControl]="revokeReasonCtrl"
                placeholder="Ex. Correction comptable, erreur de saisie, nouveau relevé émis..."
                class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent"
              />
            </div>
            <div class="flex justify-end gap-2">
              <button
                type="button"
                (click)="revokeTarget.set(null)"
                class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm"
              >
                Annuler
              </button>
              <button
                type="button"
                [disabled]="revoking() || revokeReasonCtrl.value.trim().length < 5"
                (click)="confirmRevoke()"
                class="rounded-xl bg-[#DC2626] text-white font-semibold px-4 py-2.5 min-h-[44px] text-sm disabled:opacity-50"
              >
                {{ revoking() ? 'Révocation...' : 'Confirmer la révocation' }}
              </button>
            </div>
          </div>
        </div>
      }
    </div>
  `,
})
export class CertifiedStatementsPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly exportSvc = inject(ExportService);
  private readonly toast = inject(ToastService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly months = signal<CertifiedStatementPeriodMonths>(6);
  readonly preview = signal<StatementPreviewResponse | null>(null);
  readonly statements = signal<CertifiedStatement[]>([]);

  readonly generatingDraft = signal(false);
  readonly issuing = signal(false);
  readonly revoking = signal(false);

  readonly aiSummaryCtrl = new FormControl('', {nonNullable: true});
  readonly reviewedCtrl = new FormControl(false, {nonNullable: true});

  readonly qrTarget = signal<CertifiedStatement | null>(null);
  readonly qrPreviewUrl = signal('');

  readonly revokeTarget = signal<CertifiedStatement | null>(null);
  readonly revokeReasonCtrl = new FormControl('', {nonNullable: true});

  ngOnInit(): void {
    void this.loadAll();
  }

  selectMonths(m: CertifiedStatementPeriodMonths): void {
    if (this.months() === m) return;
    this.months.set(m);
    this.reviewedCtrl.setValue(false);
    this.aiSummaryCtrl.setValue('');
    void this.loadAll();
  }

  async loadAll(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const [prevRes, histRes] = await Promise.all([
        this.api.get<StatementPreviewResponse>(
          `/certified-statements/preview?months=${this.months()}`,
        ),
        this.api.get<{items: CertifiedStatement[]}>('/certified-statements'),
      ]);
      this.preview.set(prevRes);
      this.statements.set(histRes.items);
    } catch (err) {
      this.errorMsg.set(
        err instanceof AppApiError
          ? err.message
          : 'Impossible de charger les relevés certifiés.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  async generateAiDraft(): Promise<void> {
    if (this.generatingDraft()) return;
    this.generatingDraft.set(true);
    this.reviewedCtrl.setValue(false);
    try {
      const res = await this.api.post<{ai_summary: string}>('/certified-statements/ai-draft', {
        period_months: this.months(),
      });
      this.aiSummaryCtrl.setValue(res.ai_summary || '');
      this.toast.success('Synthèse IA prête', 'Relisez et cochez la confirmation avant génération.');
    } catch (err) {
      this.toast.error(
        'Synthèse IA indisponible',
        err instanceof AppApiError ? err.message : 'Veuillez réessayer.',
      );
    } finally {
      this.generatingDraft.set(false);
    }
  }

  async issueStatement(): Promise<void> {
    if (this.issuing() || !this.reviewedCtrl.value) return;
    this.issuing.set(true);
    try {
      const created = await this.api.post<CertifiedStatement>('/certified-statements', {
        period_months: this.months(),
        ai_summary: this.aiSummaryCtrl.value.trim(),
        reviewed_confirmed: true,
      });
      this.statements.update((list) => [created, ...list]);
      this.reviewedCtrl.setValue(false);
      this.toast.success('Relevé certifié émis', `${created.reference_number} signé (SHA-256).`);
      await this.downloadPdf(created);
    } catch (err) {
      this.toast.error(
        'Émission impossible',
        err instanceof AppApiError ? err.message : 'Erreur lors de la génération.',
      );
    } finally {
      this.issuing.set(false);
    }
  }

  buildVerifyUrl(st: CertifiedStatement): string {
    const origin = isPlatformBrowser(this.platformId) ? window.location.origin : '';
    return `${origin}/verify/${st.verification_code}?h=${st.sha256_hash}`;
  }

  async downloadPdf(st: CertifiedStatement): Promise<void> {
    await this.exportSvc.downloadCertifiedStatementPdf(st, this.buildVerifyUrl(st));
    this.toast.success('PDF relevé certifié téléchargé');
  }

  async openQrModal(st: CertifiedStatement): Promise<void> {
    this.qrTarget.set(st);
    this.qrPreviewUrl.set('');
    const dataUrl = await this.exportSvc.generateQrDataUrl(this.buildVerifyUrl(st));
    this.qrPreviewUrl.set(dataUrl);
  }

  openRevokeModal(st: CertifiedStatement): void {
    this.revokeReasonCtrl.setValue('');
    this.revokeTarget.set(st);
  }

  async confirmRevoke(): Promise<void> {
    const target = this.revokeTarget();
    if (!target || this.revoking()) return;
    this.revoking.set(true);
    try {
      const updated = await this.api.post<CertifiedStatement>(
        `/certified-statements/${target.id}/revoke`,
        {reason: this.revokeReasonCtrl.value.trim()},
      );
      this.statements.update((list) => list.map((s) => (s.id === updated.id ? updated : s)));
      this.revokeTarget.set(null);
      this.toast.info('Relevé révoqué', `${updated.reference_number} est désormais marqué Révoqué.`);
    } catch (err) {
      this.toast.error(
        'Révocation impossible',
        err instanceof AppApiError ? err.message : 'Erreur lors de la révocation.',
      );
    } finally {
      this.revoking.set(false);
    }
  }

  fcfa(v: number): string {
    return formatFCFA(v);
  }

  formatDateTime(iso: string | null): string {
    return formatDateTimeCI(iso);
  }
}
