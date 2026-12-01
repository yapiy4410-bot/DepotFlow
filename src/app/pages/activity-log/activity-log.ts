import {ChangeDetectionStrategy, Component, OnInit, inject, signal} from '@angular/core';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {formatDateTimeCI} from '../../core/domain/format';
import {AuditLog} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';
import {ExportService} from '../../core/services/export';
import {ToastService} from '../../core/services/toast';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';

@Component({
  selector: 'app-activity-log-page',
  imports: [ReactiveFormsModule, MatIconModule, SkeletonLoader, ErrorState, EmptyState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Journal d'activité (Audit)
          </h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            Traçabilité immuable des actions sensibles (réservé au propriétaire) · {{ totalCount() }} entrée(s)
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            (click)="loadLogs()"
            class="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 min-h-[40px] text-xs font-semibold"
          >
            <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">refresh</mat-icon>
            <span>Actualiser</span>
          </button>
          @if (logs().length > 0) {
            <button
              type="button"
              (click)="exportLogs()"
              class="inline-flex items-center gap-1.5 rounded-xl bg-[#16A34A] text-white px-3.5 py-2 min-h-[40px] text-xs font-semibold"
            >
              <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">table_view</mat-icon>
              <span>Exporter Excel</span>
            </button>
          }
        </div>
      </div>

      <!-- Filters -->
      <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
        <div class="sm:col-span-2">
          <label for="audit-search" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            Rechercher (action, utilisateur, identifiant)
          </label>
          <input
            id="audit-search"
            type="text"
            [formControl]="searchCtrl"
            (keydown.enter)="loadLogs()"
            placeholder="Ex. CANCEL_SALE, ADJUST_STOCK, owner@..."
            class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 min-h-[42px] text-sm"
          />
        </div>
        <div>
          <label for="audit-entity" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            Entité
          </label>
          <div class="flex gap-2">
            <select
              id="audit-entity"
              [formControl]="entityCtrl"
              (change)="loadLogs()"
              class="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 min-h-[42px] text-sm"
            >
              <option value="">Toutes</option>
              @for (ent of entities; track ent) {
                <option [value]="ent">{{ ent }}</option>
              }
            </select>
            <button
              type="button"
              (click)="loadLogs()"
              class="rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-3.5 py-2 min-h-[42px] text-xs font-semibold"
            >
              Filtrer
            </button>
          </div>
        </div>
      </div>

      @if (loading()) {
        <app-skeleton-loader mode="list" [count]="6" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadLogs()" />
      } @else if (logs().length === 0) {
        <app-empty-state
          icon="history"
          title="Aucune entrée dans le journal"
          description="Toutes les actions sensibles (ventes, annulations, ajustements, clôtures, changements de rôle) seront enregistrées ici."
        />
      } @else {
        <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
          @for (log of logs(); track log.id) {
            <div class="p-4 space-y-2">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <div class="text-sm font-semibold text-slate-900 dark:text-white">
                  {{ log.action }} · <span class="text-slate-500 font-normal">{{ log.entity }} ({{ log.entity_id }})</span>
                </div>
                <div class="text-xs font-mono text-slate-500">{{ formatDateTime(log.date) }}</div>
              </div>
              <div class="text-xs text-slate-500">
                Par <strong>{{ log.user_email }}</strong> · {{ log.device }}
              </div>
              @if (log.before || log.after) {
                <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                  @if (log.before) {
                    <div>
                      <div class="text-[11px] font-semibold text-slate-500 mb-1">Avant</div>
                      <pre class="text-[11px] font-mono bg-slate-50 dark:bg-slate-950 rounded-lg p-2.5 overflow-x-auto text-slate-700 dark:text-slate-300">{{ formatJson(log.before) }}</pre>
                    </div>
                  }
                  @if (log.after) {
                    <div>
                      <div class="text-[11px] font-semibold text-slate-500 mb-1">Après</div>
                      <pre class="text-[11px] font-mono bg-slate-50 dark:bg-slate-950 rounded-lg p-2.5 overflow-x-auto text-slate-700 dark:text-slate-300">{{ formatJson(log.after) }}</pre>
                    </div>
                  }
                </div>
              }
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class ActivityLogPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly exportSvc = inject(ExportService);
  private readonly toast = inject(ToastService);

  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly logs = signal<AuditLog[]>([]);
  readonly totalCount = signal(0);

  readonly searchCtrl = new FormControl('', {nonNullable: true});
  readonly entityCtrl = new FormControl('', {nonNullable: true});

  readonly entities = [
    'Sale',
    'Product',
    'Customer',
    'DepositRecord',
    'Delivery',
    'Restock',
    'Expense',
    'CashSession',
    'Depot',
    'Membership',
    'AIReport',
    'products',
    'customers',
  ];

  ngOnInit(): void {
    void this.loadLogs();
  }

  async loadLogs(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const params = new URLSearchParams({limit: '150'});
      const q = this.searchCtrl.value.trim();
      const ent = this.entityCtrl.value.trim();
      if (q) params.set('q', q);
      if (ent) params.set('entity', ent);
      const res = await this.api.get<{items: AuditLog[]; total?: number}>(
        `/audit-logs?${params.toString()}`,
      );
      this.logs.set(res.items);
      this.totalCount.set(res.total ?? res.items.length);
    } catch (err) {
      this.errorMsg.set(
        err instanceof AppApiError ? err.message : 'Erreur lors du chargement du journal.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  exportLogs(): void {
    void this.exportSvc.exportExcel('depotflow-journal-audit', [
      {
        name: 'Audit',
        rows: this.logs().map((l) => ({
          Date: formatDateTimeCI(l.date),
          Utilisateur: l.user_email,
          Action: l.action,
          Entité: l.entity,
          Référence: l.entity_id,
          Appareil: l.device,
          Détails_Après: l.after ? JSON.stringify(l.after) : '',
        })),
      },
    ]);
    this.toast.success('Journal exporté en Excel');
  }

  formatDateTime(iso: string): string {
    return formatDateTimeCI(iso);
  }

  formatJson(val: unknown): string {
    try {
      return JSON.stringify(val, null, 2);
    } catch {
      return '';
    }
  }
}
