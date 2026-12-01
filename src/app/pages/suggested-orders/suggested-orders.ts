import {isPlatformBrowser} from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  PLATFORM_ID,
  computed,
  inject,
  signal,
} from '@angular/core';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {RouterLink} from '@angular/router';
import {buildWhatsAppLink, formatDateTimeCI, formatFCFA} from '../../core/domain/format';
import {
  ForecastOverview,
  StockForecast,
  Supplier,
  SupplierOrderDraft,
} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';
import {ToastService} from '../../core/services/toast';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatusBadge} from '../../shared/components/status-badge';

type ForecastFilter = 'recommended' | 'urgent' | 'unreliable' | 'all';

@Component({
  selector: 'app-suggested-orders-page',
  imports: [
    ReactiveFormsModule,
    MatIconModule,
    RouterLink,
    SkeletonLoader,
    ErrorState,
    EmptyState,
    StatusBadge,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Commandes suggérées & prévisions
          </h1>
          <p class="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Recalcul nocturne automatique · Quantités ajustées selon les vides disponibles · Validation humaine requise avant envoi
            @if (overview()?.last_computed_at) {
              <span> · Dernier calcul : <span class="font-mono">{{ formatDateTime(overview()!.last_computed_at!) }}</span></span>
            }
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2 shrink-0">
          <a
            routerLink="/restocks"
            class="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2 min-h-[42px] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">local_mall</mat-icon>
            <span>Approvisionnements</span>
          </a>
          <button
            type="button"
            [disabled]="recomputing()"
            (click)="recompute()"
            class="inline-flex items-center gap-1.5 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white px-4 py-2 min-h-[42px] text-xs sm:text-sm font-semibold disabled:opacity-50 whitespace-nowrap"
          >
            <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">refresh</mat-icon>
            <span>{{ recomputing() ? 'Recalcul...' : 'Recalculer' }}</span>
          </button>
        </div>
      </div>

      @if (loading()) {
        <app-skeleton-loader mode="cards" [count]="4" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadAll()" />
      } @else {
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div class="text-xs text-slate-500 dark:text-slate-400">Ruptures critiques</div>
            <div class="mt-1 text-xl font-mono font-bold tabular-nums text-[#DC2626]">
              {{ overview()?.critical_count ?? 0 }}
            </div>
            <div class="text-[11px] text-slate-500 mt-0.5">Seuil atteint ou &le; 3 j</div>
          </div>
          <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div class="text-xs text-slate-500 dark:text-slate-400">À commander bientôt</div>
            <div class="mt-1 text-xl font-mono font-bold tabular-nums text-[#D97706]">
              {{ overview()?.soon_count ?? 0 }}
            </div>
            <div class="text-[11px] text-slate-500 mt-0.5">Autonomie &le; 7 jours</div>
          </div>
          <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div class="text-xs text-slate-500 dark:text-slate-400">Estimations peu fiables</div>
            <div class="mt-1 text-xl font-mono font-bold tabular-nums text-slate-900 dark:text-white">
              {{ overview()?.unreliable_count ?? 0 }}
            </div>
            <div class="text-[11px] text-slate-500 mt-0.5">&lt; 14 jours de données</div>
          </div>
          <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div class="text-xs text-slate-500 dark:text-slate-400">Budget suggéré</div>
            <div class="mt-1 text-xl font-mono font-bold tabular-nums text-[#0B5FFF]">
              {{ fcfa(overview()?.total_estimated_cost ?? 0) }}
            </div>
            <div class="text-[11px] text-slate-500 mt-0.5 font-mono">
              {{ overview()?.total_suggested_units ?? 0 }} unité(s)
            </div>
          </div>
        </div>

        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div class="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 self-start">
            @for (tab of filterTabs; track tab.key) {
              <button
                type="button"
                (click)="filterTab.set(tab.key)"
                class="px-3 py-1.5 rounded-lg text-xs font-semibold min-h-[36px] transition-colors whitespace-nowrap"
                [class]="filterTab() === tab.key ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'"
              >
                {{ tab.label }}
              </button>
            }
          </div>
          <div class="relative w-full sm:w-72">
            <mat-icon class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 !text-[18px] !w-[18px] !h-[18px]">search</mat-icon>
            <input
              type="text"
              [formControl]="searchCtrl"
              placeholder="Filtrer un produit..."
              class="w-full pl-9 pr-3 py-2 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs sm:text-sm"
            />
          </div>
        </div>

        <div class="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <div class="xl:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div class="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div class="text-sm font-bold text-slate-900 dark:text-white">
                Prévisions par produit ({{ filteredForecasts().length }})
              </div>
              <button
                type="button"
                (click)="selectAllSuggested()"
                class="text-xs font-semibold text-[#0B5FFF] hover:underline whitespace-nowrap"
              >
                Sélectionner les suggestions
              </button>
            </div>

            @if (filteredForecasts().length === 0) {
              <div class="p-6">
                <app-empty-state
                  icon="inventory_2"
                  title="Aucune prévision dans ce filtre"
                  description="Changez d'onglet ou recalculez les prévisions."
                />
              </div>
            } @else {
              <div class="divide-y divide-slate-100 dark:divide-slate-800">
                @for (f of filteredForecasts(); track f.product_id) {
                  @let checked = isSelected(f.product_id);
                  @let qtyVal = getOrderQty(f);
                  <div class="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                    <div class="flex items-start gap-3 min-w-0">
                      <input
                        type="checkbox"
                        [id]="'sel-' + f.product_id"
                        [checked]="checked"
                        (change)="toggleSelect(f, $event)"
                        class="mt-1 w-4 h-4 rounded border-slate-300 text-[#0B5FFF] focus:ring-[#0B5FFF]"
                      />
                      <div class="min-w-0 space-y-1">
                        <div class="flex flex-wrap items-center gap-1.5">
                          <label [for]="'sel-' + f.product_id" class="text-sm font-bold text-slate-900 dark:text-white cursor-pointer">
                            {{ f.product_name }}
                          </label>
                          @if (f.risk_status === 'critical') {
                            <app-status-badge label="Critique" tone="danger" />
                          } @else if (f.risk_status === 'soon') {
                            <app-status-badge label="Sous 7 j" tone="warning" />
                          } @else {
                            <app-status-badge label="Normal" tone="neutral" />
                          }
                          @if (!f.is_reliable) {
                            <app-status-badge [label]="'Estimation peu fiable (' + f.data_days + ' j)'" tone="warning" />
                          }
                        </div>

                        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                          <span>
                            Pleins : <strong class="font-mono text-slate-800 dark:text-slate-200">{{ f.qty_full }}</strong>
                            (seuil {{ f.low_stock_threshold }})
                          </span>
                          <span>
                            Vides dispo : <strong class="font-mono text-slate-800 dark:text-slate-200">{{ f.qty_empty }}</strong>
                          </span>
                          <span>
                            Cadence : <strong class="font-mono">{{ f.daily_velocity }}</strong> / j
                          </span>
                          <span>
                            Rupture :
                            <strong class="font-mono">
                              {{ f.days_until_stockout !== null ? f.days_until_stockout + ' j' : 'N/D' }}
                            </strong>
                          </span>
                        </div>

                        @if (f.is_returnable && qtyVal > 0) {
                          <div class="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                            Échange vides : {{ minVal(qtyVal, f.qty_empty) }}
                            @if (qtyVal > f.qty_empty) {
                              <span class="text-[#D97706]"> · +{{ qtyVal - f.qty_empty }} fût(s)/bouteille(s) sans vide</span>
                            }
                          </div>
                        }
                      </div>
                    </div>

                    <div class="flex items-center justify-between sm:justify-end gap-3 shrink-0 pl-7 sm:pl-0">
                      <div class="text-right">
                        <label [for]="'qty-' + f.product_id" class="block text-[11px] text-slate-500">Qté à commander</label>
                        <input
                          [id]="'qty-' + f.product_id"
                          type="number"
                          min="0"
                          [value]="qtyVal"
                          (input)="onQtyChange(f, $event)"
                          class="w-24 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-right text-sm font-mono font-bold tabular-nums"
                        />
                      </div>
                      <div class="text-right min-w-[92px]">
                        <div class="text-[11px] text-slate-500">Coût estimé</div>
                        <div class="text-xs font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {{ fcfa(estimateLineCost(f, qtyVal)) }}
                        </div>
                      </div>
                    </div>
                  </div>
                }
              </div>
            }
          </div>

          <div class="xl:col-span-5 space-y-4">
            <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
              <div class="flex items-center justify-between gap-2">
                <h2 class="text-base font-bold text-slate-900 dark:text-white">
                  Bon de commande IA
                </h2>
                <span class="text-xs font-mono text-slate-500">
                  {{ selectedLines().length }} produit(s)
                </span>
              </div>

              <div>
                <label for="order-supplier-select" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Fournisseur destinataire *
                </label>
                <select
                  id="order-supplier-select"
                  [formControl]="supplierCtrl"
                  class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 min-h-[44px] text-sm"
                >
                  @for (s of suppliers(); track s.id) {
                    <option [value]="s.id">{{ s.name }} ({{ s.phone || 'Sans tél.' }})</option>
                  }
                </select>
              </div>

              @if (selectedLines().length > 0) {
                <div class="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3 space-y-1.5 text-xs">
                  <div class="flex justify-between">
                    <span class="text-slate-500">Total unités commandées</span>
                    <span class="font-mono font-bold">{{ selectedTotalUnits() }}</span>
                  </div>
                  <div class="flex justify-between">
                    <span class="text-slate-500">Vides disponibles à échanger</span>
                    <span class="font-mono font-bold">{{ selectedTotalEmpties() }}</span>
                  </div>
                  <div class="flex justify-between border-t border-slate-200 dark:border-slate-700 pt-1.5">
                    <span class="font-semibold text-slate-700 dark:text-slate-200">Total estimé</span>
                    <span class="font-mono font-bold text-[#0B5FFF]">{{ fcfa(selectedTotalCost()) }}</span>
                  </div>
                </div>
              }

              @if (aiErrorMsg()) {
                <div class="rounded-xl border border-[#DC2626]/30 bg-[#DC2626]/8 p-3 text-xs text-[#B91C1C] dark:text-[#FCA5A5] flex items-start gap-2">
                  <mat-icon class="!text-[16px] !w-[16px] !h-[16px] shrink-0 mt-0.5">error_outline</mat-icon>
                  <span>{{ aiErrorMsg() }}</span>
                </div>
              }

              <button
                type="button"
                [disabled]="generating() || selectedLines().length === 0 || !supplierCtrl.value"
                (click)="generateAiDraft()"
                class="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white font-semibold py-2.5 px-4 min-h-[44px] text-sm disabled:opacity-45"
              >
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">auto_awesome</mat-icon>
                <span>{{ generating() ? 'Rédaction du brouillon...' : 'Générer le message commande (IA)' }}</span>
              </button>

              <p class="text-[11px] text-slate-500 dark:text-slate-400">
                Le message reste à l'état de brouillon et ne cite que les chiffres exacts du bon. Aucun envoi n'a lieu sans votre validation explicite ci-dessous.
              </p>
            </div>

            @if (activeDraft()) {
              @let draft = activeDraft()!;
              <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3.5">
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <div class="text-sm font-bold text-slate-900 dark:text-white">
                      {{ draft.supplier_name }}
                    </div>
                    <div class="text-xs text-slate-500 font-mono">
                      {{ draft.total_units }} unités · {{ draft.total_empties_to_send }} vides · {{ fcfa(draft.estimated_total_cost) }}
                    </div>
                  </div>
                  @if (draft.status === 'draft') {
                    <app-status-badge label="À valider" tone="warning" />
                  } @else if (draft.status === 'sent') {
                    <app-status-badge label="Validée et envoyée" tone="success" />
                  } @else {
                    <app-status-badge label="Réceptionnée" tone="info" />
                  }
                </div>

                <div>
                  <label for="draft-message-box" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Message généré (modifiable avant validation)
                  </label>
                  <textarea
                    id="draft-message-box"
                    rows="7"
                    [formControl]="draftMessageCtrl"
                    [readonly]="draft.status !== 'draft'"
                    class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs sm:text-sm leading-relaxed"
                  ></textarea>
                </div>

                @if (draft.status === 'draft') {
                  <div class="flex flex-col sm:flex-row gap-2">
                    <button
                      type="button"
                      [disabled]="approving()"
                      (click)="approveAndSend(draft, 'manual')"
                      class="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-semibold py-2.5 px-4 min-h-[44px] text-xs sm:text-sm disabled:opacity-50"
                    >
                      <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">check_circle</mat-icon>
                      <span>{{ approving() ? 'Validation...' : 'Valider et envoyer' }}</span>
                    </button>
                    <button
                      type="button"
                      (click)="copyMessage()"
                      class="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-xs font-semibold"
                    >
                      <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">content_copy</mat-icon>
                      <span>Copier</span>
                    </button>
                  </div>
                } @else {
                  <div class="text-xs text-slate-500 dark:text-slate-400">
                    Validée par <strong>{{ draft.approved_by }}</strong> le {{ formatDateTime(draft.approved_at || draft.updated_at) }}.
                  </div>
                  <div class="flex flex-wrap gap-2">
                    @if (draft.supplier_phone) {
                      <a
                        [href]="whatsAppOrderLink(draft)"
                        target="_blank"
                        rel="noopener"
                        class="inline-flex items-center gap-1.5 rounded-xl bg-[#16A34A] text-white font-semibold px-3.5 py-2 min-h-[40px] text-xs"
                      >
                        <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">chat</mat-icon>
                        <span>Envoyer sur WhatsApp</span>
                      </a>
                    }
                    <button
                      type="button"
                      (click)="copyMessage()"
                      class="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 min-h-[40px] text-xs font-semibold"
                    >
                      <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">content_copy</mat-icon>
                      <span>Copier le texte</span>
                    </button>
                    @if (draft.status === 'sent') {
                      <button
                        type="button"
                        [disabled]="converting()"
                        (click)="convertToRestock(draft)"
                        class="inline-flex items-center gap-1.5 rounded-xl bg-[#0B5FFF] text-white font-semibold px-3.5 py-2 min-h-[40px] text-xs disabled:opacity-50"
                      >
                        <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">inventory</mat-icon>
                        <span>{{ converting() ? 'Réception...' : 'Réceptionner en stock' }}</span>
                      </button>
                    }
                  </div>
                }
              </div>
            }

            @if (orderDrafts().length > 0) {
              <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div class="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-bold uppercase tracking-wide text-slate-500">
                  Historique des commandes générées
                </div>
                <div class="divide-y divide-slate-100 dark:divide-slate-800">
                  @for (ord of orderDrafts().slice(0, 6); track ord.id) {
                    <button
                      type="button"
                      (click)="selectDraft(ord)"
                      class="w-full px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                    >
                      <div class="min-w-0">
                        <div class="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {{ ord.supplier_name }}
                        </div>
                        <div class="text-[11px] text-slate-500 font-mono">
                          {{ ord.total_units }} u · {{ ord.total_empties_to_send }} vides · {{ fcfa(ord.estimated_total_cost) }}
                        </div>
                      </div>
                      @if (ord.status === 'draft') {
                        <app-status-badge label="Brouillon" tone="warning" />
                      } @else if (ord.status === 'sent') {
                        <app-status-badge label="Envoyée" tone="success" />
                      } @else {
                        <app-status-badge label="Réceptionnée" tone="info" />
                      }
                    </button>
                  }
                </div>
              </div>
            }
          </div>
        </div>
      }
    </div>
  `,
})
export class SuggestedOrdersPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly aiErrorMsg = signal('');
  readonly recomputing = signal(false);
  readonly generating = signal(false);
  readonly approving = signal(false);
  readonly converting = signal(false);

  readonly overview = signal<ForecastOverview | null>(null);
  readonly suppliers = signal<Supplier[]>([]);
  readonly orderDrafts = signal<SupplierOrderDraft[]>([]);
  readonly activeDraft = signal<SupplierOrderDraft | null>(null);

  readonly filterTab = signal<ForecastFilter>('recommended');
  readonly searchQuery = signal('');
  readonly selectedIds = signal<Set<string>>(new Set());
  readonly customQtys = signal<Map<string, number>>(new Map());

  readonly searchCtrl = new FormControl('', {nonNullable: true});
  readonly supplierCtrl = new FormControl('', {nonNullable: true});
  readonly draftMessageCtrl = new FormControl('', {nonNullable: true});

  readonly filterTabs: {key: ForecastFilter; label: string}[] = [
    {key: 'recommended', label: 'À commander'},
    {key: 'urgent', label: 'Critiques / proches'},
    {key: 'unreliable', label: 'Peu fiables (< 14 j)'},
    {key: 'all', label: 'Tous'},
  ];

  readonly filteredForecasts = computed(() => {
    const items = this.overview()?.items ?? [];
    const tab = this.filterTab();
    const q = this.searchQuery().trim().toLowerCase();
    return items.filter((f) => {
      if (tab === 'recommended' && f.suggested_qty <= 0 && f.risk_status === 'ok') return false;
      if (tab === 'urgent' && f.risk_status === 'ok') return false;
      if (tab === 'unreliable' && f.is_reliable) return false;
      if (q && !`${f.product_name} ${f.brand} ${f.size}`.toLowerCase().includes(q)) return false;
      return true;
    });
  });

  readonly selectedLines = computed(() => {
    const items = this.overview()?.items ?? [];
    const sel = this.selectedIds();
    return items
      .filter((f) => sel.has(f.product_id) && this.getOrderQty(f) > 0)
      .map((f) => {
        const qty = this.getOrderQty(f);
        const emptiesToSend = f.is_returnable ? Math.min(qty, f.qty_empty) : 0;
        const cost = this.estimateLineCost(f, qty);
        return {
          product_id: f.product_id,
          qty_to_order: qty,
          empties_to_send: emptiesToSend,
          cost,
        };
      });
  });

  readonly selectedTotalUnits = computed(() =>
    this.selectedLines().reduce((a, l) => a + l.qty_to_order, 0),
  );
  readonly selectedTotalEmpties = computed(() =>
    this.selectedLines().reduce((a, l) => a + l.empties_to_send, 0),
  );
  readonly selectedTotalCost = computed(() =>
    this.selectedLines().reduce((a, l) => a + l.cost, 0),
  );

  constructor() {
    this.searchCtrl.valueChanges.subscribe((v) => this.searchQuery.set(v));
  }

  ngOnInit(): void {
    void this.loadAll();
  }

  async loadAll(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const [fcRes, supRes, ordRes] = await Promise.all([
        this.api.get<ForecastOverview>('/forecasts'),
        this.api.get<{items: Supplier[]}>('/suppliers'),
        this.api.get<{items: SupplierOrderDraft[]}>('/forecasts/orders'),
      ]);
      this.overview.set(fcRes);
      this.suppliers.set(supRes.items);
      if (supRes.items.length > 0 && !this.supplierCtrl.value) {
        this.supplierCtrl.setValue(supRes.items[0].id);
      }
      this.orderDrafts.set(ordRes.items);
      if (ordRes.items.length > 0 && !this.activeDraft()) {
        this.selectDraft(ordRes.items[0]);
      }
      this.initSelectionFromForecasts(fcRes.items);
    } catch (err) {
      this.errorMsg.set(
        err instanceof AppApiError ? err.message : 'Erreur lors du chargement des prévisions.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  private initSelectionFromForecasts(items: StockForecast[]): void {
    const next = new Set<string>();
    for (const f of items) {
      if (f.suggested_qty > 0) {
        next.add(f.product_id);
      }
    }
    this.selectedIds.set(next);
  }

  async recompute(): Promise<void> {
    this.recomputing.set(true);
    try {
      const res = await this.api.post<ForecastOverview>('/forecasts/recompute', {});
      this.overview.set(res);
      this.customQtys.set(new Map());
      this.initSelectionFromForecasts(res.items);
      this.toast.success('Prévisions recalculées');
    } catch (err) {
      this.toast.error('Recalcul impossible', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.recomputing.set(false);
    }
  }

  isSelected(productId: string): boolean {
    return this.selectedIds().has(productId);
  }

  getOrderQty(f: StockForecast): number {
    const map = this.customQtys();
    return map.has(f.product_id) ? map.get(f.product_id)! : f.suggested_qty;
  }

  toggleSelect(f: StockForecast, ev: Event): void {
    const checked = Boolean((ev.target as HTMLInputElement | null)?.checked);
    const next = new Set(this.selectedIds());
    if (checked) {
      next.add(f.product_id);
      if (this.getOrderQty(f) <= 0) {
        const qMap = new Map(this.customQtys());
        qMap.set(f.product_id, Math.max(1, f.low_stock_threshold));
        this.customQtys.set(qMap);
      }
    } else {
      next.delete(f.product_id);
    }
    this.selectedIds.set(next);
  }

  onQtyChange(f: StockForecast, ev: Event): void {
    const val = Math.max(0, Math.round(Number((ev.target as HTMLInputElement | null)?.value) || 0));
    const qMap = new Map(this.customQtys());
    qMap.set(f.product_id, val);
    this.customQtys.set(qMap);

    const sel = new Set(this.selectedIds());
    if (val > 0) sel.add(f.product_id);
    else sel.delete(f.product_id);
    this.selectedIds.set(sel);
  }

  selectAllSuggested(): void {
    const items = this.overview()?.items ?? [];
    this.initSelectionFromForecasts(items);
  }

  estimateLineCost(f: StockForecast, qty: number): number {
    if (qty <= 0) return 0;
    const empties = f.is_returnable ? Math.min(qty, f.qty_empty) : 0;
    const newShells = f.is_returnable ? Math.max(0, qty - empties) : 0;
    return qty * f.cost_price + newShells * f.deposit_amount;
  }

  async generateAiDraft(): Promise<void> {
    if (this.selectedLines().length === 0 || !this.supplierCtrl.value) return;
    this.generating.set(true);
    this.aiErrorMsg.set('');
    try {
      const draft = await this.api.post<SupplierOrderDraft>('/forecasts/orders/generate', {
        supplier_id: this.supplierCtrl.value,
        items: this.selectedLines().map((l) => ({
          product_id: l.product_id,
          qty_to_order: l.qty_to_order,
          empties_to_send: l.empties_to_send,
        })),
      });
      this.orderDrafts.update((list) => [draft, ...list]);
      this.selectDraft(draft);
      this.toast.success(
        'Brouillon généré',
        'Relisez et validez le message avant tout envoi.',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur lors de la génération IA.';
      this.aiErrorMsg.set(msg);
      this.toast.error('Génération IA impossible', msg);
    } finally {
      this.generating.set(false);
    }
  }

  selectDraft(draft: SupplierOrderDraft): void {
    this.activeDraft.set(draft);
    this.draftMessageCtrl.setValue(draft.ai_message);
  }

  async approveAndSend(
    draft: SupplierOrderDraft,
    channel: 'whatsapp' | 'manual',
  ): Promise<void> {
    this.approving.set(true);
    try {
      const updated = await this.api.post<SupplierOrderDraft>(
        `/forecasts/orders/${draft.id}/send`,
        {
          ai_message: this.draftMessageCtrl.value,
          sent_channel: channel,
        },
      );
      this.activeDraft.set(updated);
      this.orderDrafts.update((list) =>
        list.map((item) => (item.id === updated.id ? updated : item)),
      );
      this.toast.success('Commande validée et marquée envoyée');
    } catch (err) {
      this.toast.error('Validation impossible', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.approving.set(false);
    }
  }

  async convertToRestock(draft: SupplierOrderDraft): Promise<void> {
    this.converting.set(true);
    try {
      const res = await this.api.post<{order: SupplierOrderDraft}>(
        `/forecasts/orders/${draft.id}/convert-restock`,
        {},
      );
      this.activeDraft.set(res.order);
      this.orderDrafts.update((list) =>
        list.map((item) => (item.id === res.order.id ? res.order : item)),
      );
      this.toast.success('Approvisionnement réceptionné et stock mis à jour');
      void this.recompute();
    } catch (err) {
      this.toast.error('Réception impossible', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.converting.set(false);
    }
  }

  async copyMessage(): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      await navigator.clipboard.writeText(this.draftMessageCtrl.value);
      this.toast.success('Message copié dans le presse-papier');
    } catch {
      this.toast.warning('Copie manuelle requise');
    }
  }

  whatsAppOrderLink(draft: SupplierOrderDraft): string {
    return buildWhatsAppLink(draft.supplier_phone, this.draftMessageCtrl.value || draft.ai_message);
  }

  minVal(a: number, b: number): number {
    return Math.min(a, b);
  }

  fcfa(v: number): string {
    return formatFCFA(v);
  }

  formatDateTime(iso: string): string {
    return formatDateTimeCI(iso);
  }
}
