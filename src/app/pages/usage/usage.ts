import {ChangeDetectionStrategy, Component, OnInit, computed, inject, signal} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {formatDateTimeCI} from '../../core/domain/format';
import {Role, UsageEventName, UsageSummary} from '../../core/domain/models';
import {getRoleLabelFR} from '../../core/domain/permissions';
import {ApiService, AppApiError} from '../../core/services/api';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatCard} from '../../shared/components/stat-card';
import {StatusBadge} from '../../shared/components/status-badge';

@Component({
  selector: 'app-usage-page',
  imports: [MatIconModule, StatCard, StatusBadge, SkeletonLoader, ErrorState, EmptyState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Statistiques d'usage anonymisées
          </h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            Entonnoir de Nouvelle vente et temps moyen d'encaissement · Identifiants anonymisés
          </p>
        </div>
        <div class="flex items-center gap-2">
          <div class="inline-flex rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1">
            <button
              type="button"
              (click)="changeDays(7)"
              class="px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors"
              [class]="days() === 7 ? 'bg-[#0B5FFF] text-white' : 'text-slate-600 dark:text-slate-300'"
            >
              7 jours
            </button>
            <button
              type="button"
              (click)="changeDays(30)"
              class="px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors"
              [class]="days() === 30 ? 'bg-[#0B5FFF] text-white' : 'text-slate-600 dark:text-slate-300'"
            >
              30 jours
            </button>
          </div>
          <button
            type="button"
            [disabled]="loading()"
            (click)="loadUsage()"
            aria-label="Actualiser les statistiques d'usage"
            class="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 px-3 py-2 min-h-[38px] text-xs font-semibold"
          >
            <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">refresh</mat-icon>
            <span class="hidden sm:inline">Actualiser</span>
          </button>
        </div>
      </div>

      @if (loading()) {
        <app-skeleton-loader mode="cards" [count]="4" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadUsage()" />
      } @else if (summary()) {
        @let u = summary()!;
        @let f = u.new_sale_funnel;

        <!-- KPI Strip -->
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <app-stat-card
            label="Temps moyen d'une vente"
            [value]="formatDurationSec(f.avg_sale_duration_ms)"
            [subtext]="'Objectif < 20 s · ' + f.under_20s_pct + '% sous 20 s'"
            icon="timer"
            [valueClass]="f.avg_sale_duration_ms > 0 && f.avg_sale_duration_ms <= 20000 ? 'text-[#16A34A]' : 'text-[#0B5FFF]'"
          />
          <app-stat-card
            label="Taux de complétion"
            [value]="f.completion_rate_pct + '%'"
            [subtext]="f.completed + ' ventes validées / ' + f.starts + ' ouvertures'"
            icon="filter_alt"
            valueClass="text-[#0B5FFF]"
          />
          <app-stat-card
            label="Événements anonymisés"
            [value]="String(u.total_events)"
            [subtext]="'Sur les ' + u.days + ' derniers jours'"
            icon="insights"
          />
          <app-stat-card
            label="Sessions anonymes"
            [value]="String(u.unique_anon_sessions)"
            subtext="Sans nom, email ni téléphone"
            icon="shield"
          />
        </div>

        <!-- New Sale Funnel Breakdown -->
        <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 class="text-base font-bold text-slate-900 dark:text-white">
                Entonnoir « Nouvelle vente »
              </h2>
              <p class="text-xs text-slate-500 dark:text-slate-400">
                Parcours du premier affichage jusqu'à la validation finale
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
              <span>Médiane : <strong>{{ formatDurationSec(f.median_sale_duration_ms) }}</strong></span>
              <span>P95 : <strong>{{ formatDurationSec(f.p95_sale_duration_ms) }}</strong></span>
              <span>Abandons : <strong class="text-[#D95B00]">{{ f.abandoned }}</strong></span>
            </div>
          </div>

          <div class="space-y-3">
            @for (step of funnelSteps(); track step.label) {
              <div class="space-y-1">
                <div class="flex items-center justify-between text-xs">
                  <span class="font-semibold text-slate-800 dark:text-slate-200">{{ step.label }}</span>
                  <span class="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {{ step.count }} ({{ step.pct }}%)
                  </span>
                </div>
                <div class="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    class="h-full rounded-full transition-all duration-300"
                    [class]="step.colorClass"
                    [style.width.%]="step.pct"
                  ></div>
                </div>
              </div>
            }
          </div>
        </div>

        <!-- Top Screens & Role Usage -->
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
            <h2 class="text-sm font-bold text-slate-900 dark:text-white">Écrans les plus consultés</h2>
            @if (u.top_screens.length === 0) {
              <app-empty-state
                icon="visibility"
                title="Aucune vue enregistrée"
                description="Naviguez dans DepotFlow pour alimenter les statistiques d'écrans."
              />
            } @else {
              <div class="divide-y divide-slate-100 dark:divide-slate-800">
                @for (sc of u.top_screens; track sc.screen) {
                  <div class="py-2.5 flex items-center justify-between text-xs">
                    <span class="font-mono text-slate-700 dark:text-slate-200">{{ sc.screen }}</span>
                    <span class="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">{{ sc.views }} vues</span>
                  </div>
                }
              </div>
            }
          </div>

          <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
            <h2 class="text-sm font-bold text-slate-900 dark:text-white">Activité par rôle</h2>
            @if (u.events_by_role.length === 0) {
              <app-empty-state
                icon="group"
                title="Aucune activité par rôle"
                description="Les interactions anonymisées par rôle apparaîtront ici."
              />
            } @else {
              <div class="divide-y divide-slate-100 dark:divide-slate-800">
                @for (item of u.events_by_role; track item.role) {
                  <div class="py-2.5 flex items-center justify-between text-xs">
                    <span class="font-medium text-slate-800 dark:text-slate-200">{{ roleLabel(item.role) }}</span>
                    <span class="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">{{ item.count }} actions</span>
                  </div>
                }
              </div>
            }
          </div>
        </div>

        <!-- Recent Anonymized Events -->
        <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div class="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
            <h2 class="text-sm font-bold text-slate-900 dark:text-white">Flux récent anonymisé</h2>
          </div>
          @if (u.recent_events.length === 0) {
            <div class="p-6 text-center text-xs text-slate-500">Aucun événement récent.</div>
          } @else {
            <div class="divide-y divide-slate-100 dark:divide-slate-800">
              @for (ev of u.recent_events; track ev.id) {
                <div class="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div class="flex flex-wrap items-center gap-2">
                    <app-status-badge [label]="eventLabel(ev.event_name)" tone="neutral" />
                    <span class="font-mono text-slate-600 dark:text-slate-300">{{ ev.screen }}</span>
                    <span class="font-mono text-slate-400">{{ ev.session_anon_id }}</span>
                  </div>
                  <div class="flex items-center gap-3 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    @if (ev.duration_ms !== null) {
                      <span class="text-[#0B5FFF] font-semibold">{{ formatDurationSec(ev.duration_ms) }}</span>
                    }
                    <span>{{ formatDateTime(ev.occurred_at) }}</span>
                  </div>
                </div>
              }
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class UsagePage implements OnInit {
  private readonly api = inject(ApiService);

  readonly String = String;
  readonly days = signal<7 | 30>(7);
  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly summary = signal<UsageSummary | null>(null);

  readonly funnelSteps = computed(() => {
    const f = this.summary()?.new_sale_funnel;
    if (!f) return [];
    const base = Math.max(f.starts, f.product_added, f.payment_chosen, f.completed, 1);
    const pct = (n: number) => Math.min(100, Math.round((n / base) * 100));
    return [
      {label: '1. Ouverture écran Nouvelle vente', count: f.starts, pct: pct(f.starts), colorClass: 'bg-slate-600 dark:bg-slate-400'},
      {label: '2. Premier produit ajouté', count: f.product_added, pct: pct(f.product_added), colorClass: 'bg-[#0B5FFF]'},
      {label: '3. Mode de règlement choisi', count: f.payment_chosen, pct: pct(f.payment_chosen), colorClass: 'bg-[#0B5FFF]'},
      {label: '4. Vente validée', count: f.completed, pct: pct(f.completed), colorClass: 'bg-[#16A34A]'},
    ];
  });

  ngOnInit(): void {
    void this.loadUsage();
  }

  changeDays(next: 7 | 30): void {
    if (this.days() === next) return;
    this.days.set(next);
    void this.loadUsage();
  }

  async loadUsage(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const data = await this.api.get<UsageSummary>(`/observability/usage?days=${this.days()}`);
      this.summary.set(data);
    } catch (err) {
      this.errorMsg.set(
        err instanceof AppApiError ? err.message : 'Impossible de charger les statistiques d\'usage.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  formatDurationSec(ms: number): string {
    if (!ms || ms <= 0) return '0,0 s';
    return `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
  }

  roleLabel(role: Role): string {
    return getRoleLabelFR(role);
  }

  eventLabel(name: UsageEventName): string {
    switch (name) {
      case 'page_view':
        return 'Vue écran';
      case 'sale_funnel_start':
        return 'Vente ouverte';
      case 'sale_funnel_product_added':
        return 'Produit ajouté';
      case 'sale_funnel_customer_selected':
        return 'Client choisi';
      case 'sale_funnel_payment_chosen':
        return 'Paiement choisi';
      case 'sale_funnel_completed':
        return 'Vente validée';
      case 'sale_funnel_abandoned':
        return 'Vente abandonnée';
      case 'offline_sale_queued':
        return 'Vente hors ligne';
      case 'offline_sale_synced':
        return 'Sync hors ligne';
      case 'export_generated':
        return 'Export';
      case 'ai_query':
        return 'Requête IA';
    }
  }

  formatDateTime(iso: string): string {
    return formatDateTimeCI(iso);
  }
}
