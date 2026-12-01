import {
  ChangeDetectionStrategy,
  Component,
  ErrorHandler,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {RouterLink} from '@angular/router';
import {formatDateTimeCI} from '../../core/domain/format';
import {ErrorLog, ErrorSeverity, SystemHealthSummary} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';
import {ObservedTestError} from '../../core/services/error-handler';
import {NotificationService} from '../../core/services/notifications';
import {ToastService} from '../../core/services/toast';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatCard} from '../../shared/components/stat-card';
import {StatusBadge, StatusTone} from '../../shared/components/status-badge';

type HealthFilter = 'all' | 'unresolved' | ErrorSeverity;

@Component({
  selector: 'app-system-health-page',
  imports: [RouterLink, MatIconModule, StatCard, StatusBadge, SkeletonLoader, ErrorState, EmptyState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Santé du système
          </h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            Suivi d'erreurs anonymisé (Sentry + ErrorLog de secours) · Zéro donnée personnelle transmise
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            [disabled]="testingUi()"
            (click)="triggerIntentionalUiError()"
            class="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 px-3 py-2 min-h-[42px] text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-50"
          >
            <mat-icon class="!text-[17px] !w-[17px] !h-[17px] text-[#D95B00]">bug_report</mat-icon>
            <span>{{ testingUi() ? 'Envoi...' : 'Provoquer erreur UI test (avec PII)' }}</span>
          </button>
          <button
            type="button"
            [disabled]="testingServer()"
            (click)="triggerIntentionalServerError()"
            class="inline-flex items-center gap-1.5 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white px-3 py-2 min-h-[42px] text-xs font-semibold disabled:opacity-50"
          >
            <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">science</mat-icon>
            <span>{{ testingServer() ? 'Simulation...' : 'Provoquer erreur serveur test' }}</span>
          </button>
          <button
            type="button"
            [disabled]="loading()"
            (click)="loadHealth()"
            aria-label="Actualiser la santé du système"
            class="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 px-3 py-2 min-h-[42px] text-xs font-semibold"
          >
            <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">refresh</mat-icon>
            <span class="hidden sm:inline">Actualiser</span>
          </button>
        </div>
      </div>

      @if (loading()) {
        <app-skeleton-loader mode="cards" [count]="4" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadHealth()" />
      } @else if (health()) {
        @let h = health()!;

        <!-- KPI Strip -->
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <app-stat-card
            label="Erreurs (24h)"
            [value]="String(h.errors_24h)"
            [subtext]="'État global : ' + globalStatusLabel(h.status)"
            icon="monitor_heart"
            [valueClass]="h.errors_24h > 5 ? 'text-[#DC2626]' : 'text-slate-900 dark:text-white'"
          />
          <app-stat-card
            label="Non résolues"
            [value]="String(h.unresolved_errors)"
            [subtext]="h.unresolved_errors === 0 ? 'Aucune anomalie ouverte' : 'À examiner dans le journal'"
            icon="error_outline"
            [valueClass]="h.unresolved_errors > 0 ? 'text-[#D95B00]' : 'text-[#16A34A]'"
          />
          <app-stat-card
            label="Données PII masquées"
            [value]="String(h.pii_fields_redacted_total)"
            subtext="Emails, téléphones et jetons filtrés"
            icon="verified_user"
            valueClass="text-[#0B5FFF]"
          />
          <app-stat-card
            label="Collecteur actif"
            [value]="h.sentry_configured ? 'Sentry + Local' : 'ErrorLog'"
            [subtext]="h.sentry_configured ? 'Envoi HTTPS filtré actif' : 'Fallback local (SENTRY_DSN optionnel)'"
            icon="hub"
          />
        </div>

        <!-- Runtime & Integrity Strip -->
        <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
          <div>
            <div class="text-slate-500 dark:text-slate-400">Disponibilité serveur</div>
            <div class="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-white">
              {{ formatUptime(h.uptime_seconds) }}
            </div>
          </div>
          <div>
            <div class="text-slate-500 dark:text-slate-400">Mémoire Node (RSS)</div>
            <div class="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-white">
              {{ h.node_memory_mb }} Mo
            </div>
          </div>
          <div>
            <div class="text-slate-500 dark:text-slate-400">Base opérationnelle</div>
            <div class="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-white">
              {{ h.db_counts.sales }} ventes · {{ h.db_counts.products }} produits
            </div>
          </div>
          <div class="flex items-center justify-between gap-2">
            <div>
              <div class="text-slate-500 dark:text-slate-400">Dernier test restauration</div>
              <div class="mt-1">
                <app-status-badge
                  [label]="restoreLabel(h.last_restore_test_status)"
                  [tone]="restoreTone(h.last_restore_test_status)"
                />
              </div>
            </div>
            <a
              routerLink="/backups"
              class="text-xs font-semibold text-[#0B5FFF] hover:underline whitespace-nowrap"
            >
              Voir
            </a>
          </div>
        </div>

        <!-- Filter Tabs -->
        <div class="flex flex-wrap items-center gap-1.5">
          @for (tab of filterTabs; track tab.key) {
            <button
              type="button"
              (click)="activeFilter.set(tab.key)"
              class="px-3 py-1.5 rounded-xl text-xs font-semibold min-h-[36px] border transition-colors"
              [class]="
                activeFilter() === tab.key
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
              "
            >
              {{ tab.label }}
            </button>
          }
        </div>

        <!-- ErrorLog Feed -->
        @if (filteredErrors().length === 0) {
          <app-empty-state
            icon="check_circle_outline"
            title="Aucune erreur dans cette vue"
            description="Les incidents frontend et backend nettoyés de toute donnée personnelle apparaîtront ici."
          />
        } @else {
          <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
            @for (err of filteredErrors(); track err.id) {
              <div class="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3" [class.opacity-65]="err.resolved">
                <div class="space-y-1.5 min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <app-status-badge [label]="severityLabel(err.severity)" [tone]="severityTone(err.severity)" />
                    <app-status-badge [label]="err.source === 'frontend' ? 'Interface' : 'Serveur'" tone="neutral" />
                    <span class="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">{{ err.error_code }}</span>
                    @if (err.scrubbed_fields_count > 0) {
                      <app-status-badge
                        [label]="err.scrubbed_fields_count + ' PII masquée(s)'"
                        tone="info"
                      />
                    }
                    <app-status-badge
                      [label]="err.external_tracker_status === 'sent' ? 'Sentry' : 'ErrorLog local'"
                      [tone]="err.external_tracker_status === 'sent' ? 'success' : 'neutral'"
                    />
                  </div>
                  <p class="text-sm text-slate-800 dark:text-slate-100 break-words font-medium">
                    {{ err.message }}
                  </p>
                  <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    <span>{{ formatDateTime(err.occurred_at) }}</span>
                    <span>Route : {{ err.route }}</span>
                    <span>Acteur : {{ err.actor_hash }} ({{ err.role }})</span>
                    <span>{{ err.device_summary }}</span>
                  </div>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    (click)="toggleResolve(err)"
                    class="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 min-h-[38px] text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">
                      {{ err.resolved ? 'replay' : 'task_alt' }}
                    </mat-icon>
                    <span>{{ err.resolved ? 'Rouvrir' : 'Résoudre' }}</span>
                  </button>
                </div>
              </div>
            }
          </div>
        }
      }
    </div>
  `,
})
export class SystemHealthPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly errorHandler = inject(ErrorHandler);
  private readonly toast = inject(ToastService);
  private readonly notifSvc = inject(NotificationService);

  readonly String = String;
  readonly loading = signal(true);
  readonly testingUi = signal(false);
  readonly testingServer = signal(false);
  readonly errorMsg = signal('');
  readonly health = signal<SystemHealthSummary | null>(null);
  readonly activeFilter = signal<HealthFilter>('all');

  readonly filterTabs: {key: HealthFilter; label: string}[] = [
    {key: 'all', label: 'Toutes'},
    {key: 'unresolved', label: 'Non résolues'},
    {key: 'fatal', label: 'Critiques'},
    {key: 'error', label: 'Erreurs'},
    {key: 'warning', label: 'Avertissements'},
  ];

  readonly filteredErrors = computed(() => {
    const items = this.health()?.items ?? [];
    const f = this.activeFilter();
    if (f === 'unresolved') return items.filter((e) => !e.resolved);
    if (f === 'fatal' || f === 'error' || f === 'warning') {
      return items.filter((e) => e.severity === f);
    }
    return items;
  });

  ngOnInit(): void {
    void this.loadHealth();
  }

  async loadHealth(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const data = await this.api.get<SystemHealthSummary>('/observability/health');
      this.health.set(data);
    } catch (err) {
      this.errorMsg.set(
        err instanceof AppApiError ? err.message : 'Impossible de charger la santé du système.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  async triggerIntentionalUiError(): Promise<void> {
    if (this.testingUi()) return;
    this.testingUi.set(true);
    try {
      const sample = new ObservedTestError(
        'Test erreur UI volontaire — client.demo@depotflow.ci tel +225 07 88 99 00 11 token Bearer secret_demo_998877',
      );
      this.errorHandler.handleError(sample);
      await new Promise((resolve) => setTimeout(resolve, 400));
      await this.loadHealth();
      this.toast.success(
        'Erreur UI capturée et nettoyée',
        'L\'incident est visible dans ErrorLog sans aucune donnée personnelle.',
      );
    } finally {
      this.testingUi.set(false);
    }
  }

  async triggerIntentionalServerError(): Promise<void> {
    if (this.testingServer()) return;
    this.testingServer.set(true);
    try {
      await this.api.post<ErrorLog>('/observability/errors/simulate', {
        source: 'backend',
        severity: 'error',
        error_code: 'INTENTIONAL_TEST_ERROR',
      });
      await this.loadHealth();
      void this.notifSvc.refreshUnread();
      this.toast.success(
        'Erreur serveur simulée',
        'Toutes les données personnelles ont été masquées avant enregistrement.',
      );
    } catch (err) {
      this.toast.error(
        'Simulation impossible',
        err instanceof AppApiError ? err.message : 'Erreur serveur.',
      );
    } finally {
      this.testingServer.set(false);
    }
  }

  async toggleResolve(entry: ErrorLog): Promise<void> {
    try {
      const updated = await this.api.patch<ErrorLog>(`/observability/errors/${entry.id}/resolve`, {
        resolved: !entry.resolved,
      });
      this.health.update((cur) => {
        if (!cur) return cur;
        const nextItems = cur.items.map((item) => (item.id === updated.id ? updated : item));
        return {
          ...cur,
          items: nextItems,
          unresolved_errors: nextItems.filter((i) => !i.resolved).length,
        };
      });
      this.toast.success(updated.resolved ? 'Erreur marquée résolue' : 'Erreur rouverte');
    } catch (err) {
      this.toast.error(
        'Action impossible',
        err instanceof AppApiError ? err.message : 'Erreur serveur.',
      );
    }
  }

  globalStatusLabel(status: SystemHealthSummary['status']): string {
    if (status === 'critical') return 'Critique';
    if (status === 'degraded') return 'Dégradé';
    return 'Sain';
  }

  severityLabel(sev: ErrorSeverity): string {
    if (sev === 'fatal') return 'Critique';
    if (sev === 'warning') return 'Avertissement';
    return 'Erreur';
  }

  severityTone(sev: ErrorSeverity): StatusTone {
    if (sev === 'fatal') return 'danger';
    if (sev === 'warning') return 'warning';
    return 'info';
  }

  restoreLabel(status: SystemHealthSummary['last_restore_test_status']): string {
    if (status === 'passed') return 'Réussi';
    if (status === 'failed') return 'Échec';
    return 'Non testé';
  }

  restoreTone(status: SystemHealthSummary['last_restore_test_status']): StatusTone {
    if (status === 'passed') return 'success';
    if (status === 'failed') return 'danger';
    return 'neutral';
  }

  formatUptime(sec: number): string {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (h > 0) return `${h} h ${String(m).padStart(2, '0')} min`;
    return `${m} min ${sec % 60} s`;
  }

  formatDateTime(iso: string): string {
    return formatDateTimeCI(iso);
  }
}
