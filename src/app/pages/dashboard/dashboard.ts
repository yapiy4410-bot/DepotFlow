import {ChangeDetectionStrategy, Component, OnInit, computed, inject, signal} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {RouterLink} from '@angular/router';
import {formatDateCI, formatFCFA} from '../../core/domain/format';
import {DashboardStats, Product} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';
import {AuthService} from '../../core/services/auth';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {MoneyText} from '../../shared/components/money-text';
import {ProductPictogram} from '../../shared/components/product-pictogram';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatCard} from '../../shared/components/stat-card';
import {StatusBadge} from '../../shared/components/status-badge';

@Component({
  selector: 'app-dashboard-page',
  imports: [
    RouterLink,
    MatIconModule,
    StatCard,
    SkeletonLoader,
    ErrorState,
    EmptyState,
    StatusBadge,
    ProductPictogram,
    MoneyText,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-6">
      <!-- Page Header -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Tableau de bord
          </h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            {{ auth.depot()?.name }} · Situation en temps réel ({{ todayLabel }})
          </p>
        </div>

        <div class="flex items-center gap-2">
          <div class="inline-flex items-center rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
            <button
              type="button"
              (click)="switchDays(7)"
              class="px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors min-h-[40px]"
              [class]="days() === 7 ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'"
            >
              7 jours
            </button>
            <button
              type="button"
              (click)="switchDays(30)"
              class="px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors min-h-[40px]"
              [class]="days() === 30 ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'"
            >
              30 jours
            </button>
          </div>

          <button
            type="button"
            (click)="loadData()"
            aria-label="Actualiser le tableau de bord"
            class="inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 w-11 h-11 text-slate-600 dark:text-slate-300"
          >
            <mat-icon class="!text-[19px] !w-[19px] !h-[19px]">refresh</mat-icon>
          </button>
        </div>
      </div>

      @if (loading()) {
        <app-skeleton-loader mode="cards" [count]="4" />
        <app-skeleton-loader mode="list" [count]="5" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadData()" />
      } @else if (!stats()) {
        <app-empty-state
          icon="point_of_sale"
          title="Aucune activité enregistrée"
          description="Enregistrez votre première vente au comptoir pour voir vos indicateurs en temps réel."
          actionLabel="Nouvelle vente"
        />
      } @else {
        <!-- KPI Cards Row -->
        <div class="grid grid-cols-1 min-[380px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <app-stat-card
            label="Ventes du jour"
            [value]="fcfa(stats()!.today_sales_total)"
            [subtext]="stats()!.today_sales_count + ' vente(s) validée(s)'"
            icon="shopping_bag"
          />

          <app-stat-card
            label="Encaissé aujourd'hui"
            [value]="fcfa(stats()!.today_cash_collected)"
            [subtext]="stats()!.open_cash_session ? 'Caisse ouverte' : 'Aucune caisse ouverte'"
            icon="payments"
            valueClass="text-[#0B5FFF] dark:text-[#60A5FA]"
          />

          <a routerLink="/customers" [queryParams]="{debtors: '1'}" class="block hover:opacity-95 transition-opacity">
            <app-stat-card
              label="Dettes clients en cours"
              [value]="fcfa(stats()!.total_customer_debt)"
              [subtext]="stats()!.debtors_count + ' client(s) débiteur(s) · Voir →'"
              icon="account_balance_wallet"
              [valueClass]="stats()!.total_customer_debt > 0 ? 'text-[#D95B00] dark:text-[#FF9248]' : 'text-slate-900 dark:text-slate-100'"
            />
          </a>

          @if (stats()!.today_estimated_profit !== null) {
            <app-stat-card
              label="Bénéfice net (jour)"
              [value]="fcfa(stats()!.today_estimated_profit!)"
              subtext="Marge brute − dépenses − commissions − pertes"
              icon="trending_up"
              [valueClass]="stats()!.today_estimated_profit! >= 0 ? 'text-[#16A34A] dark:text-[#4ADE80]' : 'text-[#DC2626]'"
            />
          } @else {
            <app-stat-card
              label="Consignes détenues"
              [value]="fcfa(stats()!.total_deposits_held)"
              subtext="Bouteilles non encore rendues"
              icon="sync_alt"
            />
          }
        </div>

        @if (stats()!.today_profit_breakdown) {
          <!-- Section 5 Net Profit Formula Strip + Consignes -->
          <section class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
              <span class="font-semibold text-slate-700 dark:text-slate-200">Calcul bénéfice net du jour :</span>
              <span>
                Marge brute <app-money-text [amount]="stats()!.today_profit_breakdown!.gross_margin" size="xs" tone="success" [bold]="true" />
              </span>
              <span class="text-slate-400">−</span>
              <span>
                Dépenses <app-money-text [amount]="stats()!.today_profit_breakdown!.expenses" size="xs" tone="danger" [bold]="true" />
              </span>
              <span class="text-slate-400">−</span>
              <span>
                Commissions <app-money-text [amount]="stats()!.today_profit_breakdown!.commissions" size="xs" tone="warning" [bold]="true" />
              </span>
              <span class="text-slate-400">−</span>
              <span>
                Pertes <app-money-text [amount]="stats()!.today_profit_breakdown!.losses" size="xs" tone="danger" [bold]="true" />
              </span>
              <span class="text-slate-400">=</span>
              <span>
                <app-money-text
                  [amount]="stats()!.today_profit_breakdown!.net_profit"
                  size="sm"
                  [tone]="stats()!.today_profit_breakdown!.net_profit >= 0 ? 'success' : 'danger'"
                  [bold]="true"
                />
              </span>
            </div>

            <a routerLink="/deposits" class="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#0B5FFF] shrink-0">
              <mat-icon class="!text-[16px] !w-[16px] !h-[16px] text-slate-400">sync_alt</mat-icon>
              <span>Consignes détenues :</span>
              <app-money-text [amount]="stats()!.total_deposits_held" size="xs" [bold]="true" />
            </a>
          </section>
        }

        <!-- Chart + Alerts & AI Split -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          <!-- Sales Chart -->
          <section class="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col justify-between gap-4">
            <div class="flex items-center justify-between gap-2">
              <div>
                <h2 class="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Évolution des ventes ({{ days() }} jours)
                </h2>
                <p class="text-xs text-slate-500 dark:text-slate-400">
                  Ventes facturées en FCFA · Total période : <span class="font-mono font-semibold text-slate-700 dark:text-slate-200">{{ fcfa(periodTotalSales()) }}</span>
                </p>
              </div>
              @if (auth.can('view_reports')) {
                <a routerLink="/reports" class="text-xs font-semibold text-[#0B5FFF] hover:underline whitespace-nowrap">
                  Rapports détaillés →
                </a>
              }
            </div>

            <div class="w-full overflow-x-auto">
              <div class="min-w-[320px] h-48 flex items-end gap-1.5 pt-4 pb-1">
                @for (pt of stats()!.daily_series; track pt.date) {
                  <div class="flex-1 flex flex-col items-center gap-1.5 h-full justify-end group">
                    <div class="w-full flex items-end justify-center h-36 relative">
                      <div
                        class="w-full max-w-[28px] rounded-t-md bg-[#0B5FFF]/85 hover:bg-[#0B5FFF] transition-all"
                        [style.height.%]="barHeightPct(pt.sales_total)"
                        [title]="pt.label + ' : ' + fcfa(pt.sales_total)"
                      ></div>
                    </div>
                    @if (days() === 7 || $index % 5 === 0 || $last) {
                      <span class="text-[10px] font-mono text-slate-400 dark:text-slate-500 whitespace-nowrap">{{ pt.label }}</span>
                    } @else {
                      <span class="text-[10px] text-transparent select-none">.</span>
                    }
                  </div>
                }
              </div>
            </div>
          </section>

          <!-- Active Alerts & AI Summary -->
          <section class="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col justify-between gap-4">
            <div class="space-y-3">
              <div class="flex items-center justify-between">
                <h2 class="text-base font-semibold text-slate-900 dark:text-slate-100">Alertes actives</h2>
                <a routerLink="/notifications" class="text-xs font-semibold text-[#0B5FFF] hover:underline">
                  Tout voir ({{ stats()!.unread_notifications }})
                </a>
              </div>

              @if (stats()!.low_stock_products.length === 0) {
                <div class="rounded-xl bg-[#16A34A]/8 border border-[#16A34A]/20 p-3 text-xs text-[#15803D] dark:text-[#4ADE80] flex items-center gap-2">
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">check_circle</mat-icon>
                  <span>Tous les stocks sont au-dessus du seuil d'alerte.</span>
                </div>
              } @else {
                <div class="space-y-2">
                  @for (p of stats()!.low_stock_products.slice(0, 4); track p.id) {
                    <a
                      routerLink="/stock"
                      class="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/60"
                    >
                      <div class="min-w-0">
                        <div class="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">{{ p.name }}</div>
                        <div class="text-[11px] text-slate-500">Seuil : {{ p.low_stock_threshold }}</div>
                      </div>
                      <app-status-badge
                        [label]="p.qty_full === 0 ? 'Rupture (0)' : p.qty_full + ' restant(s)'"
                        [tone]="p.qty_full === 0 ? 'danger' : 'warning'"
                      />
                    </a>
                  }
                </div>
              }
            </div>

            @if (auth.can('use_ai_assistant')) {
              <div class="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2">
                <div class="flex items-center justify-between">
                  <span class="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <mat-icon class="!text-[16px] !w-[16px] !h-[16px] text-[#0B5FFF]">auto_awesome</mat-icon>
                    <span>Résumé Assistant IA</span>
                  </span>
                  <a routerLink="/assistant" class="text-xs font-semibold text-[#0B5FFF] hover:underline">Ouvrir →</a>
                </div>
                @if (stats()!.recent_ai_report) {
                  <p class="text-xs text-slate-600 dark:text-slate-300 line-clamp-3">
                    {{ stats()!.recent_ai_report!.summary }}
                  </p>
                } @else {
                  <p class="text-xs text-slate-500 dark:text-slate-400">
                    Lancez une analyse IA hebdomadaire pour détecter les ruptures et clients à relancer.
                  </p>
                }
              </div>
            }
          </section>
        </div>

        <!-- Stock Gauges + Top Products + Top Debtors -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <!-- Stock Gauges -->
          <section class="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
            <div class="flex items-center justify-between">
              <h2 class="text-base font-semibold text-slate-900 dark:text-slate-100">Niveaux de stock</h2>
              <a routerLink="/stock" class="text-xs font-semibold text-[#0B5FFF] hover:underline">Gérer le stock →</a>
            </div>
            <div class="space-y-3">
              @for (prod of products().slice(0, 6); track prod.id) {
                <div class="space-y-1">
                  <div class="flex items-center justify-between gap-2 text-xs">
                    <span class="font-medium text-slate-800 dark:text-slate-200 truncate">{{ prod.name }}</span>
                    <span class="font-mono tabular-nums text-slate-600 dark:text-slate-400 shrink-0">
                      {{ prod.qty_full }} pleins · {{ prod.qty_empty }} vides
                    </span>
                  </div>
                  <div class="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      class="h-full rounded-full transition-all"
                      [class]="stockBarColor(prod)"
                      [style.width.%]="stockPercent(prod)"
                    ></div>
                  </div>
                </div>
              }
            </div>
          </section>

          <!-- Top Products -->
          <section class="lg:col-span-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
            <h2 class="text-base font-semibold text-slate-900 dark:text-slate-100">Top produits (30 j)</h2>
            <div class="divide-y divide-slate-100 dark:divide-slate-800">
              @for (tp of stats()!.top_products; track tp.product_id) {
                <div class="py-2.5 flex items-center gap-2.5">
                  <app-product-pictogram [category]="tp.category" size="sm" />
                  <div class="min-w-0 flex-1">
                    <div class="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">{{ tp.name }}</div>
                    <div class="text-[11px] text-slate-500 font-mono tabular-nums">{{ tp.qty_sold }} vendu(s) · {{ fcfa(tp.revenue) }}</div>
                  </div>
                </div>
              }
            </div>
          </section>

          <!-- Top Debtors -->
          <section class="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
            <div class="flex items-center justify-between">
              <h2 class="text-base font-semibold text-slate-900 dark:text-slate-100">Principaux débiteurs</h2>
              <a routerLink="/customers" [queryParams]="{debtors: '1'}" class="text-xs font-semibold text-[#0B5FFF] hover:underline">Encaisser →</a>
            </div>
            @if (stats()!.top_debtors.length === 0) {
              <p class="text-xs text-slate-500 py-4">Aucune dette client en cours.</p>
            } @else {
              <div class="divide-y divide-slate-100 dark:divide-slate-800">
                @for (c of stats()!.top_debtors; track c.id) {
                  <div class="py-2.5 flex items-center justify-between gap-3">
                    <div class="min-w-0">
                      <div class="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">{{ c.name }}</div>
                      <div class="text-[11px] text-slate-500 truncate">{{ c.neighborhood }} · {{ c.phone }}</div>
                    </div>
                    <div class="text-xs font-mono font-bold tabular-nums text-[#D95B00] dark:text-[#FF9248] shrink-0">
                      {{ fcfa(c.balance_due) }}
                    </div>
                  </div>
                }
              </div>
            }
          </section>
        </div>
      }
    </div>
  `,
})
export class DashboardPage implements OnInit {
  readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);

  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly days = signal<7 | 30>(7);
  readonly stats = signal<DashboardStats | null>(null);
  readonly products = signal<Product[]>([]);
  readonly todayLabel = formatDateCI(new Date());

  readonly periodTotalSales = computed(() =>
    (this.stats()?.daily_series ?? []).reduce((acc, p) => acc + p.sales_total, 0),
  );

  private readonly maxDailySale = computed(() => {
    const vals = (this.stats()?.daily_series ?? []).map((p) => p.sales_total);
    return Math.max(1, ...vals);
  });

  ngOnInit(): void {
    void this.loadData();
  }

  switchDays(d: 7 | 30): void {
    if (this.days() === d) return;
    this.days.set(d);
    void this.loadData();
  }

  async loadData(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const [statsRes, prodRes] = await Promise.all([
        this.api.get<DashboardStats>(`/dashboard?days=${this.days()}`),
        this.api.get<{items: Product[]}>('/products'),
      ]);
      this.stats.set(statsRes);
      this.products.set(prodRes.items);
    } catch (err) {
      this.errorMsg.set(
        err instanceof AppApiError ? err.message : 'Erreur lors du chargement du tableau de bord.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  fcfa(v: number): string {
    return formatFCFA(v);
  }

  barHeightPct(val: number): number {
    if (val <= 0) return 4;
    return Math.max(8, Math.round((val / this.maxDailySale()) * 100));
  }

  stockPercent(p: Product): number {
    const ref = Math.max(p.low_stock_threshold * 4, 25);
    return Math.min(100, Math.max(4, Math.round((p.qty_full / ref) * 100)));
  }

  stockBarColor(p: Product): string {
    if (p.qty_full === 0) return 'bg-[#DC2626]';
    if (p.qty_full <= p.low_stock_threshold) return 'bg-[#F59E0B]';
    return p.category === 'water' ? 'bg-[#06B6D4]' : 'bg-[#16A34A]';
  }
}
