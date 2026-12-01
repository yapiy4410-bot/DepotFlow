import {ChangeDetectionStrategy, Component, OnInit, computed, inject, signal} from '@angular/core';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {formatDateCI, formatFCFA} from '../../core/domain/format';
import {DepositRecord} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';
import {AuthService} from '../../core/services/auth';
import {ToastService} from '../../core/services/toast';
import {ConfirmDialog} from '../../shared/components/confirm-dialog';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {MoneyText} from '../../shared/components/money-text';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatCard} from '../../shared/components/stat-card';
import {StatusBadge} from '../../shared/components/status-badge';

type DepositMode = 'refund_cash' | 'deduct_debt' | 'return_only';

@Component({
  selector: 'app-deposits-page',
  imports: [
    ReactiveFormsModule,
    MatIconModule,
    SkeletonLoader,
    ErrorState,
    EmptyState,
    StatusBadge,
    StatCard,
    MoneyText,
    ConfirmDialog,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Consignes bouteilles
          </h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            Suivi des emballages consignés et retours clients
          </p>
        </div>

        <div class="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 self-start">
          <button
            type="button"
            (click)="filterStatus.set('held')"
            class="px-3 py-1.5 rounded-lg text-xs font-semibold min-h-[36px]"
            [class]="filterStatus() === 'held' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'"
          >
            En cours ({{ heldCount() }})
          </button>
          <button
            type="button"
            (click)="filterStatus.set('closed')"
            class="px-3 py-1.5 rounded-lg text-xs font-semibold min-h-[36px]"
            [class]="filterStatus() === 'closed' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'"
          >
            Remboursées / rendues ({{ closedCount() }})
          </button>
        </div>
      </div>

      @if (!loading() && !errorMsg() && deposits().length > 0) {
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <app-stat-card
            label="Consignes détenues (dette dépôt)"
            [value]="fcfa(heldTotal())"
            [subtext]="heldCount() + ' dossier(s) en cours'"
            icon="savings"
            valueClass="text-[#D97706] dark:text-[#FBBF24]"
          />
          <app-stat-card
            label="Emballages en circulation"
            [value]="heldUnits() + ' unité(s)'"
            subtext="À restituer par les clients"
            icon="propane_tank"
          />
          <app-stat-card
            label="Consignes clôturées"
            [value]="String(closedCount())"
            [subtext]="fcfa(closedTotal()) + ' régularisés'"
            icon="task_alt"
            valueClass="text-[#16A34A] dark:text-[#4ADE80]"
          />
        </div>
      }

      @if (!loading() && !errorMsg() && deposits().length > 0) {
        <div class="relative max-w-md">
          <mat-icon class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 !text-[18px] !w-[18px] !h-[18px]">search</mat-icon>
          <input
            id="deposits-search-input"
            type="text"
            [formControl]="searchCtrl"
            aria-label="Rechercher une consigne par client ou produit"
            placeholder="Rechercher client ou produit consigné..."
            class="w-full pl-9 pr-3 py-2.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
          />
        </div>
      }

      @if (loading()) {
        <app-skeleton-loader mode="list" [count]="5" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadDeposits()" />
      } @else if (visibleDeposits().length === 0) {
        <app-empty-state
          icon="sync_alt"
          title="Aucune consigne dans cette vue"
          description="Les consignes facturées lors des ventes sans échange de bouteille vide apparaîtront ici."
        />
      } @else {
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          @for (d of visibleDeposits(); track d.id) {
            <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="text-sm font-bold text-slate-900 dark:text-white truncate">
                    {{ d.customer_name || 'Client comptoir' }}
                  </div>
                  <div class="text-xs text-slate-500 mt-0.5">
                    {{ d.quantity }}× {{ d.product_name }} · {{ formatDate(d.created_at) }}
                  </div>
                  @if (d.returned_at) {
                    <div class="text-[11px] text-slate-400 mt-0.5">
                      Traité le {{ formatDate(d.returned_at) }}
                    </div>
                  }
                </div>
                <div class="text-right shrink-0 space-y-1">
                  <div>
                    <app-money-text [amount]="d.amount" size="sm" [bold]="true" />
                  </div>
                  <app-status-badge
                    [label]="d.status === 'held' ? 'Détenue' : d.status === 'refunded' ? 'Remboursée' : 'Rendue'"
                    [tone]="d.status === 'held' ? 'warning' : 'success'"
                  />
                </div>
              </div>

              @if (d.status === 'held' && auth.can('manage_deposits')) {
                <div class="flex flex-wrap gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    (click)="askProcessReturn(d, 'refund_cash')"
                    class="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white text-xs font-semibold py-2 px-3 min-h-[40px]"
                  >
                    <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">payments</mat-icon>
                    <span>Rembourser espèces</span>
                  </button>
                  @if (d.customer_id) {
                    <button
                      type="button"
                      (click)="askProcessReturn(d, 'deduct_debt')"
                      class="flex-1 inline-flex items-center justify-center gap-1 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold py-2 px-3 min-h-[40px]"
                    >
                      <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">account_balance_wallet</mat-icon>
                      <span>Déduire de sa dette</span>
                    </button>
                  }
                  <button
                    type="button"
                    (click)="askProcessReturn(d, 'return_only')"
                    class="w-full sm:w-auto inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium py-2 px-3 min-h-[40px] text-slate-600 dark:text-slate-300"
                  >
                    <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">assignment_return</mat-icon>
                    <span>Retour simple</span>
                  </button>
                </div>
              }
            </div>
          }
        </div>
      }

      <app-confirm-dialog
        [open]="!!pendingAction()"
        [title]="confirmTitle()"
        [message]="confirmMessage()"
        confirmLabel="Confirmer"
        [danger]="false"
        [busy]="processing()"
        (cancelled)="pendingAction.set(null)"
        (confirmed)="confirmProcessReturn()"
      />
    </div>
  `,
})
export class DepositsPage implements OnInit {
  private readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);

  protected readonly String = String;

  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly deposits = signal<DepositRecord[]>([]);
  readonly filterStatus = signal<'held' | 'closed'>('held');
  readonly searchQuery = signal('');
  readonly pendingAction = signal<{deposit: DepositRecord; mode: DepositMode} | null>(null);
  readonly processing = signal(false);

  readonly searchCtrl = new FormControl('', {nonNullable: true});

  readonly heldTotal = computed(() =>
    this.deposits()
      .filter((d) => d.status === 'held')
      .reduce((acc, d) => acc + d.amount, 0),
  );
  readonly heldUnits = computed(() =>
    this.deposits()
      .filter((d) => d.status === 'held')
      .reduce((acc, d) => acc + d.quantity, 0),
  );
  readonly heldCount = computed(() => this.deposits().filter((d) => d.status === 'held').length);
  readonly closedCount = computed(() => this.deposits().filter((d) => d.status !== 'held').length);
  readonly closedTotal = computed(() =>
    this.deposits()
      .filter((d) => d.status !== 'held')
      .reduce((acc, d) => acc + d.amount, 0),
  );

  readonly visibleDeposits = computed(() => {
    const f = this.filterStatus();
    const q = this.searchQuery().trim().toLowerCase();
    return this.deposits().filter((d) => {
      if (f === 'held' ? d.status !== 'held' : d.status === 'held') return false;
      if (q) {
        const hay = `${d.customer_name ?? ''} ${d.product_name ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  readonly confirmTitle = computed(() => {
    const p = this.pendingAction();
    if (!p) return '';
    switch (p.mode) {
      case 'refund_cash':
        return 'Rembourser la consigne en espèces';
      case 'deduct_debt':
        return 'Déduire la consigne de la dette client';
      case 'return_only':
        return 'Enregistrer un retour simple';
    }
  });

  readonly confirmMessage = computed(() => {
    const p = this.pendingAction();
    if (!p) return '';
    const d = p.deposit;
    const base = `${d.quantity}× ${d.product_name} (${formatFCFA(d.amount)}) pour ${d.customer_name || 'Client comptoir'}. Le stock vide sera augmenté de +${d.quantity}.`;
    if (p.mode === 'refund_cash') {
      return `${base} ${formatFCFA(d.amount)} seront sortis de la caisse.`;
    }
    if (p.mode === 'deduct_debt') {
      return `${base} Le montant sera imputé sur la dette en cours du client.`;
    }
    return `${base} Aucun mouvement d'espèces en caisse.`;
  });

  constructor() {
    this.searchCtrl.valueChanges.subscribe((v) => this.searchQuery.set(v));
  }

  ngOnInit(): void {
    void this.loadDeposits();
  }

  async loadDeposits(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const res = await this.api.get<{items: DepositRecord[]}>('/deposits');
      this.deposits.set(res.items);
    } catch (err) {
      this.errorMsg.set(
        err instanceof AppApiError ? err.message : 'Erreur lors du chargement des consignes.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  askProcessReturn(deposit: DepositRecord, mode: DepositMode): void {
    this.pendingAction.set({deposit, mode});
  }

  async confirmProcessReturn(): Promise<void> {
    const pending = this.pendingAction();
    if (!pending) return;
    this.processing.set(true);
    try {
      await this.api.post(`/deposits/${pending.deposit.id}/refund`, {mode: pending.mode});
      this.toast.success('Retour de consigne enregistré', 'Stock vide et caisse/dette mis à jour.');
      this.pendingAction.set(null);
      void this.loadDeposits();
    } catch (err) {
      this.toast.error('Erreur', err instanceof Error ? err.message : 'Impossible de traiter la consigne.');
    } finally {
      this.processing.set(false);
    }
  }

  fcfa(v: number): string {
    return formatFCFA(v);
  }

  formatDate(iso: string): string {
    return formatDateCI(iso);
  }
}
