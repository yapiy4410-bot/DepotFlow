import {DOCUMENT} from '@angular/common';
import {ChangeDetectionStrategy, Component, OnInit, computed, inject, signal} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {formatDateTimeCI} from '../../core/domain/format';
import {
  BackupCadence,
  BackupCenterSummary,
  BackupRun,
  RestoreTestStatus,
} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';
import {NotificationService} from '../../core/services/notifications';
import {ToastService} from '../../core/services/toast';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatCard} from '../../shared/components/stat-card';
import {StatusBadge, StatusTone} from '../../shared/components/status-badge';

type CadenceFilter = 'all' | BackupCadence;

@Component({
  selector: 'app-backups-page',
  imports: [MatIconModule, StatCard, StatusBadge, SkeletonLoader, ErrorState, EmptyState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Sauvegardes &amp; restauration
          </h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            Snapshots quotidiens, hebdomadaires et mensuels avec test de restauration hebdomadaire automatique
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            [disabled]="runningCadence() !== null"
            (click)="runBackup('daily')"
            class="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 px-3 py-2 min-h-[40px] text-xs font-semibold disabled:opacity-50"
          >
            <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">today</mat-icon>
            <span>{{ runningCadence() === 'daily' ? 'Exécution...' : 'Quotidienne' }}</span>
          </button>
          <button
            type="button"
            [disabled]="runningCadence() !== null"
            (click)="runBackup('weekly')"
            class="inline-flex items-center gap-1.5 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white px-3 py-2 min-h-[40px] text-xs font-semibold disabled:opacity-50"
          >
            <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">verified</mat-icon>
            <span>{{ runningCadence() === 'weekly' ? 'Exécution...' : 'Hebdo (+ test auto)' }}</span>
          </button>
          <button
            type="button"
            [disabled]="runningCadence() !== null"
            (click)="runBackup('monthly')"
            class="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 px-3 py-2 min-h-[40px] text-xs font-semibold disabled:opacity-50"
          >
            <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">calendar_month</mat-icon>
            <span>{{ runningCadence() === 'monthly' ? 'Exécution...' : 'Mensuelle' }}</span>
          </button>
        </div>
      </div>

      @if (loading()) {
        <app-skeleton-loader mode="cards" [count]="4" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadBackups()" />
      } @else if (summary()) {
        @let s = summary()!;

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <app-stat-card
            label="Dernière quotidienne"
            [value]="s.last_daily ? s.last_daily.period_key : 'Aucune'"
            [subtext]="s.last_daily ? formatBytes(s.last_daily.size_bytes) : 'En attente'"
            icon="today"
          />
          <app-stat-card
            label="Dernière hebdomadaire"
            [value]="s.last_weekly ? s.last_weekly.period_key : 'Aucune'"
            [subtext]="s.last_weekly ? restoreLabel(s.last_weekly.restore_test_status) : 'En attente'"
            icon="date_range"
          />
          <app-stat-card
            label="Dernière mensuelle"
            [value]="s.last_monthly ? s.last_monthly.period_key : 'Aucune'"
            [subtext]="s.last_monthly ? formatBytes(s.last_monthly.size_bytes) : 'En attente'"
            icon="calendar_month"
          />
          <app-stat-card
            label="Tests restauration"
            [value]="s.restore_tests_passed + ' / ' + (s.restore_tests_passed + s.restore_tests_failed)"
            [subtext]="s.restore_tests_failed > 0 ? s.restore_tests_failed + ' échec(s) détecté(s)' : 'Intégrité vérifiée'"
            icon="restore"
            [valueClass]="s.restore_tests_failed > 0 ? 'text-[#DC2626]' : 'text-[#16A34A]'"
          />
        </div>

        <!-- Sandbox Restore Test Controls -->
        <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div class="space-y-1">
            <div class="text-sm font-semibold text-slate-900 dark:text-white">
              Vérification de restauration en bac à sable isolé
            </div>
            <p class="text-xs text-slate-500 dark:text-slate-400">
              Vérifie l'empreinte SHA-256, l'intégrité des tables et l'absence de stock négatif. Un échec déclenche une alerte immédiate au propriétaire.
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              [disabled]="testingRestore() || s.items.length === 0"
              (click)="testLatestRestore(false)"
              class="inline-flex items-center gap-1.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white px-3.5 py-2 min-h-[42px] text-xs font-semibold disabled:opacity-50"
            >
              <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">play_circle</mat-icon>
              <span>Tester la restauration</span>
            </button>
            <button
              type="button"
              [disabled]="testingRestore() || s.items.length === 0"
              (click)="testLatestRestore(true)"
              class="inline-flex items-center gap-1.5 rounded-xl border border-[#DC2626]/40 text-[#DC2626] hover:bg-[#DC2626]/8 px-3.5 py-2 min-h-[42px] text-xs font-semibold disabled:opacity-50"
            >
              <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">warning_amber</mat-icon>
              <span>Simuler un échec de restauration</span>
            </button>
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

        @if (filteredRuns().length === 0) {
          <app-empty-state
            icon="backup"
            title="Aucune sauvegarde pour ce filtre"
            description="Déclenchez une sauvegarde manuelle ci-dessus pour générer un snapshot vérifiable."
          />
        } @else {
          <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
            @for (run of filteredRuns(); track run.id) {
              <div class="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div class="space-y-1.5 min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <app-status-badge [label]="cadenceLabel(run.cadence)" tone="info" />
                    <span class="font-mono text-xs font-semibold text-slate-900 dark:text-white">{{ run.period_key }}</span>
                    <app-status-badge
                      [label]="run.triggered_by === 'scheduled' ? 'Planifiée' : 'Manuelle'"
                      tone="neutral"
                    />
                    <app-status-badge
                      [label]="'Restauration : ' + restoreLabel(run.restore_test_status)"
                      [tone]="restoreTone(run.restore_test_status)"
                    />
                  </div>
                  @if (run.restore_test_details) {
                    <p class="text-xs text-slate-600 dark:text-slate-300">{{ run.restore_test_details }}</p>
                  }
                  <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    <span>{{ formatDateTime(run.created_at) }}</span>
                    <span>Taille : {{ formatBytes(run.size_bytes) }}</span>
                    <span>SHA-256 : {{ run.checksum_sha256.slice(0, 14) }}…</span>
                    <span>{{ run.counts.sales }} ventes · {{ run.counts.products }} produits · {{ run.counts.customers }} clients</span>
                  </div>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    [disabled]="testingRestore()"
                    (click)="testRunRestore(run.id, false)"
                    class="inline-flex items-center gap-1 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 min-h-[38px] text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">verified</mat-icon>
                    <span>Tester</span>
                  </button>
                  <button
                    type="button"
                    (click)="downloadBackupJson(run)"
                    class="inline-flex items-center gap-1 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 min-h-[38px] text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">download</mat-icon>
                    <span>JSON</span>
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
export class BackupsPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  private readonly notifSvc = inject(NotificationService);
  private readonly doc = inject(DOCUMENT);

  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly summary = signal<BackupCenterSummary | null>(null);
  readonly activeFilter = signal<CadenceFilter>('all');
  readonly runningCadence = signal<BackupCadence | null>(null);
  readonly testingRestore = signal(false);

  readonly filterTabs: {key: CadenceFilter; label: string}[] = [
    {key: 'all', label: 'Toutes'},
    {key: 'daily', label: 'Quotidiennes'},
    {key: 'weekly', label: 'Hebdomadaires'},
    {key: 'monthly', label: 'Mensuelles'},
  ];

  readonly filteredRuns = computed(() => {
    const items = this.summary()?.items ?? [];
    const f = this.activeFilter();
    if (f === 'all') return items;
    return items.filter((r) => r.cadence === f);
  });

  ngOnInit(): void {
    void this.loadBackups();
  }

  async loadBackups(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const data = await this.api.get<BackupCenterSummary>('/observability/backups');
      this.summary.set(data);
    } catch (err) {
      this.errorMsg.set(
        err instanceof AppApiError ? err.message : 'Impossible de charger les sauvegardes.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  async runBackup(cadence: BackupCadence): Promise<void> {
    if (this.runningCadence()) return;
    this.runningCadence.set(cadence);
    try {
      const run = await this.api.post<BackupRun>('/observability/backups/run', {cadence});
      await this.loadBackups();
      this.toast.success(
        `Sauvegarde ${this.cadenceLabel(cadence).toLowerCase()} créée`,
        cadence === 'weekly'
          ? `Test de restauration automatique : ${this.restoreLabel(run.restore_test_status)}.`
          : `Empreinte SHA-256 : ${run.checksum_sha256.slice(0, 12)}…`,
      );
    } catch (err) {
      this.toast.error(
        'Sauvegarde impossible',
        err instanceof AppApiError ? err.message : 'Erreur serveur.',
      );
    } finally {
      this.runningCadence.set(null);
    }
  }

  async testLatestRestore(simulateFailure: boolean): Promise<void> {
    const latest = this.summary()?.items[0];
    if (!latest) return;
    await this.testRunRestore(latest.id, simulateFailure);
  }

  async testRunRestore(runId: string, simulateFailure: boolean): Promise<void> {
    if (this.testingRestore()) return;
    this.testingRestore.set(true);
    try {
      const res = await this.api.post<BackupRun>(`/observability/backups/${runId}/test-restore`, {
        simulate_failure: simulateFailure,
      });
      await this.loadBackups();
      void this.notifSvc.refreshUnread();
      if (res.restore_test_status === 'passed') {
        this.toast.success('Restauration vérifiée', res.restore_test_details || 'Archive intègre.');
      } else {
        this.toast.error(
          'Échec du test de restauration',
          'Une alerte prioritaire vient d\'être créée pour le propriétaire.',
        );
      }
    } catch (err) {
      this.toast.error(
        'Test impossible',
        err instanceof AppApiError ? err.message : 'Erreur serveur.',
      );
    } finally {
      this.testingRestore.set(false);
    }
  }

  async downloadBackupJson(run: BackupRun): Promise<void> {
    try {
      const payload = await this.api.get<unknown>(`/observability/backups/${run.id}/download`);
      const blob = new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json'});
      const url = URL.createObjectURL(blob);
      const a = this.doc.createElement('a');
      a.href = url;
      a.download = `depotflow-backup-${run.cadence}-${run.period_key}.json`;
      a.click();
      URL.revokeObjectURL(url);
      this.toast.success('Snapshot téléchargé');
    } catch (err) {
      this.toast.error(
        'Téléchargement impossible',
        err instanceof AppApiError ? err.message : 'Archive indisponible.',
      );
    }
  }

  cadenceLabel(cadence: BackupCadence): string {
    if (cadence === 'daily') return 'Quotidienne';
    if (cadence === 'monthly') return 'Mensuelle';
    return 'Hebdomadaire';
  }

  restoreLabel(status: RestoreTestStatus): string {
    if (status === 'passed') return 'Réussi';
    if (status === 'failed') return 'Échec';
    return 'Non testé';
  }

  restoreTone(status: RestoreTestStatus): StatusTone {
    if (status === 'passed') return 'success';
    if (status === 'failed') return 'danger';
    return 'neutral';
  }

  formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} o`;
    return `${(bytes / 1024).toFixed(1)} Ko`;
  }

  formatDateTime(iso: string): string {
    return formatDateTimeCI(iso);
  }
}
