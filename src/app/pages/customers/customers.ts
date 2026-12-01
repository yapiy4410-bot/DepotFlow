import {ChangeDetectionStrategy, Component, OnInit, computed, inject, signal} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {ActivatedRoute} from '@angular/router';
import {buildWhatsAppLink, formatDateTimeCI, formatFCFA} from '../../core/domain/format';
import {CreditRiskLevel, Customer, DepositRecord, MobileProvider, Payment, PaymentMethod, Sale} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';
import {AuthService} from '../../core/services/auth';
import {OfflineService} from '../../core/services/offline';
import {ToastService} from '../../core/services/toast';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatusBadge} from '../../shared/components/status-badge';

@Component({
  selector: 'app-customers-page',
  imports: [ReactiveFormsModule, MatIconModule, SkeletonLoader, ErrorState, EmptyState, StatusBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Clients & crédits
          </h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            Total dettes en cours : <span class="font-mono font-bold text-[#D95B00]">{{ fcfa(totalDebt()) }}</span>
          </p>
        </div>
        <button
          type="button"
          (click)="createOpen.set(true)"
          class="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white text-sm font-semibold px-4 py-2.5 min-h-[44px]"
        >
          <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">person_add</mat-icon>
          <span>Nouveau client</span>
        </button>
      </div>

      <!-- Search & Debtor Filter -->
      <div class="flex flex-col sm:flex-row gap-2.5">
        <div class="flex-1 relative">
          <mat-icon class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 !text-[19px] !w-[19px] !h-[19px]">search</mat-icon>
          <input
            type="text"
            [formControl]="searchCtrl"
            placeholder="Nom, téléphone ou quartier..."
            class="w-full pl-10 pr-3 py-2.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
          />
        </div>
        <button
          type="button"
          (click)="debtorsOnly.set(!debtorsOnly())"
          class="inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-2.5 min-h-[44px] text-sm font-semibold transition-colors whitespace-nowrap"
          [class]="debtorsOnly() ? 'border-[#FF7A1A] bg-[#FF7A1A]/12 text-[#D95B00]' : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'"
        >
          <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">account_balance_wallet</mat-icon>
          <span>Débiteurs uniquement</span>
        </button>
      </div>

      @if (loading()) {
        <app-skeleton-loader mode="list" [count]="6" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadCustomers()" />
      } @else if (filteredCustomers().length === 0) {
        <app-empty-state
          icon="people"
          title="Aucun client trouvé"
          description="Ajoutez vos clients réguliers (particuliers, maquis, restaurants) pour suivre leurs crédits et consignes."
          actionLabel="Ajouter un client"
          (action)="createOpen.set(true)"
        />
      } @else {
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          @for (c of filteredCustomers(); track c.id) {
            <div
              class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3 hover:border-[#0B5FFF]/50 transition-colors"
            >
              <button
                type="button"
                (click)="openDetail(c)"
                class="flex items-start justify-between gap-2 text-left w-full"
              >
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <h3 class="text-sm font-bold text-slate-900 dark:text-white truncate">{{ c.name }}</h3>
                    @if (c.is_blocked) {
                      <app-status-badge label="Crédit bloqué" tone="danger" />
                    }
                    @if (c.credit_score) {
                      <app-status-badge
                        [label]="c.credit_score.risk_label"
                        [tone]="riskTone(c.credit_score.risk_level)"
                      />
                    }
                  </div>
                  <div class="text-xs text-slate-500 mt-0.5">
                    {{ typeLabel(c.type) }} · {{ c.neighborhood || 'Abengourou' }} · {{ c.phone }}
                  </div>
                </div>
                <div class="text-right shrink-0">
                  <div
                    class="text-sm font-mono font-bold tabular-nums"
                    [class]="c.balance_due > 0 ? 'text-[#D95B00] dark:text-[#FF9248]' : 'text-[#16A34A]'"
                  >
                    {{ c.balance_due > 0 ? fcfa(c.balance_due) : 'À jour' }}
                  </div>
                  @if (c.deposits_held > 0) {
                    <div class="text-[11px] text-slate-500 font-mono">Consignes : {{ fcfa(c.deposits_held) }}</div>
                  }
                </div>
              </button>

              @if (c.balance_due > 0) {
                <div class="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    (click)="openPayModal(c)"
                    class="flex-1 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white text-xs font-semibold py-2 px-3 min-h-[40px]"
                  >
                    Encaisser
                  </button>
                  <a
                    [href]="whatsAppReminder(c)"
                    target="_blank"
                    rel="noopener"
                    class="rounded-xl border border-[#16A34A]/40 text-[#15803D] dark:text-[#4ADE80] text-xs font-semibold py-2 px-3 min-h-[40px] inline-flex items-center gap-1.5"
                  >
                    <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">chat</mat-icon>
                    <span>Relancer WhatsApp</span>
                  </a>
                </div>
              }
            </div>
          }
        </div>
      }

      <!-- Customer Detail Modal -->
      @if (detailCustomer()) {
        <div class="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4">
          <button
            type="button"
            aria-label="Fermer la fiche client"
            (click)="detailCustomer.set(null)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <div class="relative z-10 w-full max-w-xl rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:pb-6 space-y-4 max-h-[90dvh] overflow-y-auto touch-scroll">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <h3 class="text-lg font-bold">{{ detailCustomer()!.name }}</h3>
                <p class="text-xs text-slate-500">{{ detailCustomer()!.phone }} · {{ detailCustomer()!.address }}, {{ detailCustomer()!.neighborhood }}</p>
              </div>
              <button type="button" aria-label="Fermer" (click)="detailCustomer.set(null)" class="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800">
                <mat-icon>close</mat-icon>
              </button>
            </div>

            <div class="grid grid-cols-3 gap-2 text-center">
              <div class="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
                <div class="text-[11px] text-slate-500">Solde dû</div>
                <div class="text-sm font-mono font-bold text-[#D95B00]">{{ fcfa(detailCustomer()!.balance_due) }}</div>
              </div>
              <div class="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
                <div class="text-[11px] text-slate-500">Plafond</div>
                <div class="text-sm font-mono font-bold">{{ fcfa(detailCustomer()!.credit_limit) }}</div>
              </div>
              <div class="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
                <div class="text-[11px] text-slate-500">Consignes</div>
                <div class="text-sm font-mono font-bold">{{ fcfa(detailCustomer()!.deposits_held) }}</div>
              </div>
            </div>

            @if (detailCustomer()!.credit_score) {
              @let cs = detailCustomer()!.credit_score!;
              <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5 space-y-2.5">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <span class="text-xs font-bold text-slate-700 dark:text-slate-200">
                      Risque de crédit
                    </span>
                    <app-status-badge [label]="cs.risk_label" [tone]="riskTone(cs.risk_level)" />
                  </div>
                  @if (!cs.restricted && cs.score !== undefined && auth.can('view_credit_details')) {
                    <span class="text-xs font-mono font-bold text-slate-900 dark:text-white">
                      Score : {{ cs.score }} / 100
                    </span>
                  }
                </div>

                @if (!cs.restricted && cs.factors && cs.factors.length > 0 && auth.can('view_credit_details')) {
                  <div class="space-y-1.5">
                    @for (f of cs.factors; track f.key) {
                      <div class="flex items-start justify-between gap-2 text-xs">
                        <div class="min-w-0">
                          <span class="font-semibold text-slate-800 dark:text-slate-200">{{ f.label }} :</span>
                          <span class="text-slate-600 dark:text-slate-400"> {{ f.detail }}</span>
                        </div>
                        <span
                          class="shrink-0 text-[11px] font-semibold"
                          [class]="f.impact === 'positive' ? 'text-[#16A34A]' : f.impact === 'negative' ? 'text-[#DC2626]' : 'text-slate-500'"
                        >
                          {{ f.impact === 'positive' ? 'Favorable' : f.impact === 'negative' ? 'Vigilance' : 'Neutre' }}
                        </span>
                      </div>
                    }
                  </div>

                  @if (cs.suggested_credit_limit !== undefined) {
                    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-700/80">
                      <div class="text-xs text-slate-600 dark:text-slate-300">
                        Plafond suggéré : <strong class="font-mono text-slate-900 dark:text-white">{{ fcfa(cs.suggested_credit_limit) }}</strong>
                      </div>
                      @if (cs.suggested_credit_limit !== detailCustomer()!.credit_limit) {
                        <button
                          type="button"
                          [disabled]="applyingLimit()"
                          (click)="applySuggestedLimit(detailCustomer()!)"
                          class="rounded-lg bg-[#0B5FFF] hover:bg-[#094ED4] text-white text-xs font-semibold px-3 py-2 min-h-[40px] disabled:opacity-50"
                        >
                          {{ applyingLimit() ? 'Application...' : 'Appliquer ce plafond' }}
                        </button>
                      }
                    </div>
                  }
                }
                <div class="text-[11px] text-slate-500">
                  Indicateur informatif : ne bloque jamais une vente à lui seul.
                </div>
              </div>
            }

            <div class="flex flex-wrap gap-2">
              @if (detailCustomer()!.balance_due > 0) {
                <button
                  type="button"
                  (click)="openPayModal(detailCustomer()!)"
                  class="rounded-xl bg-[#0B5FFF] text-white text-xs font-semibold px-4 py-2 min-h-[40px]"
                >
                  Encaisser une dette
                </button>
                <a
                  [href]="whatsAppReminder(detailCustomer()!)"
                  target="_blank"
                  rel="noopener"
                  class="rounded-xl bg-[#16A34A] text-white text-xs font-semibold px-4 py-2 min-h-[40px] inline-flex items-center gap-1.5"
                >
                  Relance WhatsApp
                </a>
              }
              <button
                type="button"
                (click)="toggleBlock(detailCustomer()!)"
                class="rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold px-4 py-2 min-h-[40px]"
              >
                {{ detailCustomer()!.is_blocked ? 'Débloquer le crédit' : 'Bloquer le crédit' }}
              </button>
            </div>

            <div class="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3">
              <h4 class="text-xs font-semibold text-slate-500">Historique récent</h4>
              @if (detailLoading()) {
                <app-skeleton-loader mode="list" [count]="3" />
              } @else {
                @for (s of detailSales(); track s.id) {
                  <div class="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 dark:border-slate-800">
                    <div>
                      <span class="font-mono font-semibold">{{ s.number }}</span> · {{ formatDateTime(s.date) }}
                    </div>
                    <div class="font-mono">
                      {{ fcfa(s.total_due) }} (payé {{ fcfa(s.paid_amount) }})
                    </div>
                  </div>
                }
                @for (p of detailPayments(); track p.id) {
                  <div class="flex items-center justify-between text-xs py-1.5 text-[#16A34A]">
                    <span>Paiement ({{ p.method }}) · {{ formatDateTime(p.date) }}</span>
                    <span class="font-mono font-semibold">+{{ fcfa(p.amount) }}</span>
                  </div>
                }
              }
            </div>
          </div>
        </div>
      }

      <!-- Debt Payment Modal -->
      @if (payTarget()) {
        <div class="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-y-auto touch-scroll p-4 px-safe py-safe">
          <button
            type="button"
            aria-label="Fermer la fenêtre d'encaissement"
            (click)="payTarget.set(null)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <form
            [formGroup]="payForm"
            (ngSubmit)="submitDebtPayment()"
            class="my-auto relative z-10 w-full max-w-md max-h-[90dvh] overflow-y-auto touch-scroll rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4"
          >
            <h3 class="text-base font-bold">Encaisser : {{ payTarget()!.name }}</h3>
            <p class="text-xs text-slate-500">Dette totale actuelle : <strong class="font-mono text-[#D95B00]">{{ fcfa(payTarget()!.balance_due) }}</strong></p>

            <div>
              <label for="pay-amount-input" class="block text-xs font-medium mb-1">Montant encaissé (FCFA) *</label>
              <input id="pay-amount-input" type="number" formControlName="amount" min="100" [max]="payTarget()!.balance_due" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-h-[44px] text-sm font-mono font-bold" />
            </div>

            <div class="grid grid-cols-2 gap-3">
              <div>
                <label for="pay-method-select" class="block text-xs font-medium mb-1">Mode</label>
                <select id="pay-method-select" formControlName="method" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-h-[44px] text-sm">
                  <option value="cash">Espèces</option>
                  <option value="mobile_money">Mobile Money</option>
                  <option value="bank">Virement / Chèque</option>
                </select>
              </div>
              <div>
                <label for="pay-reference-input" class="block text-xs font-medium mb-1">Référence</label>
                <input id="pay-reference-input" type="text" formControlName="reference" placeholder="Optionnel" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-h-[44px] text-sm" />
              </div>
            </div>

            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="payTarget.set(null)" class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm">Annuler</button>
              <button type="submit" [disabled]="saving() || payForm.invalid" class="rounded-xl bg-[#16A34A] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm">
                {{ saving() ? 'Validation...' : "Valider l'encaissement" }}
              </button>
            </div>
          </form>
        </div>
      }

      <!-- Create Customer Modal -->
      @if (createOpen()) {
        <div class="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-y-auto touch-scroll p-4 px-safe py-safe">
          <button
            type="button"
            aria-label="Fermer la création de client"
            (click)="createOpen.set(false)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <form
            [formGroup]="createForm"
            (ngSubmit)="submitCreateCustomer()"
            class="my-auto relative z-10 w-full max-w-md max-h-[90dvh] overflow-y-auto touch-scroll rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-3.5"
          >
            <h3 class="text-base font-bold">Nouveau client</h3>
            <input type="text" formControlName="name" placeholder="Nom ou enseigne *" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
            <input type="tel" formControlName="phone" placeholder="Téléphone (10 chiffres, ex. 07 12 34 56 78) *" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
            <div class="grid grid-cols-2 gap-3">
              <select formControlName="type" class="rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2.5 min-h-[44px] text-sm bg-white dark:bg-slate-950">
                <option value="individual">Particulier</option>
                <option value="restaurant">Maquis / Restaurant</option>
                <option value="business">Entreprise</option>
              </select>
              <input type="text" formControlName="neighborhood" placeholder="Quartier" class="rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2.5 min-h-[44px] text-sm bg-transparent" />
            </div>
            <input type="text" formControlName="address" placeholder="Adresse / repère" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent" />
            <div>
              <label for="customer-credit-limit" class="block text-xs text-slate-500 mb-1">Plafond de crédit (FCFA)</label>
              <input id="customer-credit-limit" type="number" formControlName="credit_limit" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm font-mono bg-transparent" />
            </div>
            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="createOpen.set(false)" class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm">Annuler</button>
              <button type="submit" [disabled]="saving() || createForm.invalid" class="rounded-xl bg-[#0B5FFF] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm">
                {{ saving() ? 'Création...' : 'Enregistrer' }}
              </button>
            </div>
          </form>
        </div>
      }
    </div>
  `,
})
export class CustomersPage implements OnInit {
  private readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  private readonly offline = inject(OfflineService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);

  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly saving = signal(false);
  readonly applyingLimit = signal(false);
  readonly customers = signal<Customer[]>([]);
  readonly debtorsOnly = signal(false);
  readonly searchQuery = signal('');

  readonly detailCustomer = signal<Customer | null>(null);
  readonly detailLoading = signal(false);
  readonly detailSales = signal<Sale[]>([]);
  readonly detailPayments = signal<Payment[]>([]);
  readonly detailDeposits = signal<DepositRecord[]>([]);

  readonly payTarget = signal<Customer | null>(null);
  readonly createOpen = signal(false);

  readonly searchCtrl = new FormControl('', {nonNullable: true});
  readonly payForm = new FormGroup({
    amount: new FormControl(0, {nonNullable: true, validators: [Validators.required, Validators.min(1)]}),
    method: new FormControl<PaymentMethod>('cash', {nonNullable: true}),
    mobile_provider: new FormControl<MobileProvider>('orange', {nonNullable: true}),
    reference: new FormControl('', {nonNullable: true}),
  });

  readonly createForm = new FormGroup({
    name: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    phone: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    type: new FormControl<Customer['type']>('individual', {nonNullable: true}),
    neighborhood: new FormControl('Commerce', {nonNullable: true}),
    address: new FormControl('', {nonNullable: true}),
    credit_limit: new FormControl(25000, {nonNullable: true}),
  });

  readonly totalDebt = computed(() =>
    this.customers().reduce((acc, c) => acc + c.balance_due, 0),
  );

  readonly filteredCustomers = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const dOnly = this.debtorsOnly();
    return this.customers().filter((c) => {
      if (dOnly && c.balance_due <= 0) return false;
      if (q) {
        return `${c.name} ${c.phone} ${c.neighborhood}`.toLowerCase().includes(q);
      }
      return true;
    });
  });

  constructor() {
    this.searchCtrl.valueChanges.subscribe((v) => this.searchQuery.set(v));
  }

  ngOnInit(): void {
    const qp = this.route.snapshot.queryParamMap.get('debtors');
    if (qp === '1') this.debtorsOnly.set(true);
    void this.loadCustomers();
  }

  async loadCustomers(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const res = await this.api.get<{items: Customer[]}>('/customers');
      this.customers.set(res.items);
      this.offline.cacheCustomers(res.items);
    } catch (err) {
      const cached = this.offline.getCachedCustomers();
      if (cached.length > 0) {
        this.customers.set(cached);
        this.toast.warning('Mode hors ligne', 'Liste clients chargée depuis le cache.');
      } else {
        this.errorMsg.set(
          err instanceof AppApiError ? err.message : 'Erreur lors du chargement des clients.',
        );
      }
    } finally {
      this.loading.set(false);
    }
  }

  async openDetail(c: Customer): Promise<void> {
    this.detailCustomer.set(c);
    this.detailLoading.set(true);
    try {
      const res = await this.api.get<{
        customer: Customer;
        sales: Sale[];
        payments: Payment[];
        deposits: DepositRecord[];
      }>(`/customers/${c.id}/history`);
      this.detailCustomer.set(res.customer);
      this.detailSales.set(res.sales);
      this.detailPayments.set(res.payments);
      this.detailDeposits.set(res.deposits);
    } catch {
      this.detailSales.set([]);
    } finally {
      this.detailLoading.set(false);
    }
  }

  openPayModal(c: Customer): void {
    this.detailCustomer.set(null);
    this.payTarget.set(c);
    this.payForm.reset({
      amount: c.balance_due,
      method: 'cash',
      mobile_provider: 'orange',
      reference: '',
    });
  }

  async submitDebtPayment(): Promise<void> {
    const target = this.payTarget();
    if (!target || this.payForm.invalid) return;
    this.saving.set(true);
    try {
      const v = this.payForm.getRawValue();
      const res = await this.api.post<{customer: Customer; settled_sales: string[]}>(
        `/customers/${target.id}/payments`,
        v,
      );
      this.toast.success(
        'Encaissement enregistré',
        `Nouveau solde : ${formatFCFA(res.customer.balance_due)}`,
      );
      this.payTarget.set(null);
      void this.loadCustomers();
    } catch (err) {
      this.toast.error('Erreur encaissement', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.saving.set(false);
    }
  }

  async applySuggestedLimit(c: Customer): Promise<void> {
    this.applyingLimit.set(true);
    try {
      const updated = await this.api.post<Customer>(`/customers/${c.id}/apply-credit-limit`, {});
      this.detailCustomer.set(updated);
      this.toast.success('Plafond mis à jour', `Nouveau plafond : ${formatFCFA(updated.credit_limit)}`);
      void this.loadCustomers();
    } catch (err) {
      this.toast.error('Application impossible', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.applyingLimit.set(false);
    }
  }

  async toggleBlock(c: Customer): Promise<void> {
    try {
      const updated = await this.api.patch<Customer>(`/customers/${c.id}`, {
        is_blocked: !c.is_blocked,
      });
      this.detailCustomer.set(updated);
      this.toast.success(updated.is_blocked ? 'Crédit bloqué' : 'Crédit débloqué');
      void this.loadCustomers();
    } catch (err) {
      this.toast.error('Modification impossible', err instanceof Error ? err.message : 'Erreur');
    }
  }

  async submitCreateCustomer(): Promise<void> {
    if (this.createForm.invalid) return;
    this.saving.set(true);
    try {
      await this.api.post('/customers', this.createForm.getRawValue());
      this.toast.success('Client créé avec succès');
      this.createOpen.set(false);
      this.createForm.reset({
        name: '',
        phone: '',
        type: 'individual',
        neighborhood: 'Commerce',
        address: '',
        credit_limit: 25000,
      });
      void this.loadCustomers();
    } catch (err) {
      this.toast.error('Erreur', err instanceof Error ? err.message : 'Numéro invalide');
    } finally {
      this.saving.set(false);
    }
  }

  whatsAppReminder(c: Customer): string {
    const msg = `Bonjour ${c.name}, petit rappel amical de ${this.auth.depot()?.name || 'DepotFlow'} : votre solde en cours s'élève à ${formatFCFA(c.balance_due)}. Merci de passer régulariser ou de nous contacter. Bonne journée !`;
    return buildWhatsAppLink(c.phone, msg);
  }

  typeLabel(t: Customer['type']): string {
    switch (t) {
      case 'restaurant':
        return 'Maquis / Restaurant';
      case 'business':
        return 'Entreprise';
      default:
        return 'Particulier';
    }
  }

  riskTone(level: CreditRiskLevel): 'success' | 'warning' | 'danger' {
    switch (level) {
      case 'low':
        return 'success';
      case 'medium':
        return 'warning';
      case 'high':
        return 'danger';
    }
  }

  fcfa(v: number): string {
    return formatFCFA(v);
  }

  formatDateTime(iso: string): string {
    return formatDateTimeCI(iso);
  }
}
