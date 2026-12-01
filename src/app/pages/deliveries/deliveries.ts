import {ChangeDetectionStrategy, Component, OnInit, computed, inject, signal} from '@angular/core';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {formatDateTimeCI, formatFCFA} from '../../core/domain/format';
import {Delivery, DeliveryStatus, Driver} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';
import {AuthService} from '../../core/services/auth';
import {ToastService} from '../../core/services/toast';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {MoneyText} from '../../shared/components/money-text';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatCard} from '../../shared/components/stat-card';
import {StatusBadge, StatusTone} from '../../shared/components/status-badge';

interface DriverWithStats extends Driver {
  stats?: {
    total_assigned: number;
    delivered_count: number;
    total_commission: number;
    cash_collected: number;
  };
}

@Component({
  selector: 'app-deliveries-page',
  imports: [
    ReactiveFormsModule,
    MatIconModule,
    SkeletonLoader,
    ErrorState,
    EmptyState,
    StatusBadge,
    StatCard,
    MoneyText,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {{ isDriver() ? 'Mes livraisons' : 'Livraisons' }}
          </h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            {{
              isDriver()
                ? 'Vos courses assignées, validation et encaissement sur le terrain'
                : 'Suivi Kanban en temps réel, assignation livreurs et commissions'
            }}
          </p>
        </div>

        <div class="flex items-center gap-2 self-start sm:self-auto">
          @if (!isDriver()) {
            <div class="inline-flex items-center rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
              <button
                type="button"
                (click)="viewMode.set('kanban')"
                class="px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors min-h-[40px] inline-flex items-center gap-1"
                [class]="viewMode() === 'kanban' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'"
              >
                <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">view_kanban</mat-icon>
                <span>Kanban</span>
              </button>
              <button
                type="button"
                (click)="viewMode.set('list')"
                class="px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors min-h-[40px] inline-flex items-center gap-1"
                [class]="viewMode() === 'list' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'"
              >
                <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">view_agenda</mat-icon>
                <span>Liste</span>
              </button>
            </div>
          }

          <button
            type="button"
            (click)="loadData()"
            class="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2 min-h-[42px] text-xs font-semibold"
          >
            <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">refresh</mat-icon>
            <span>Actualiser</span>
          </button>
        </div>
      </div>

      <!-- KPI Strip -->
      @if (!loading() && !errorMsg()) {
        @if (isDriver()) {
          <div class="grid grid-cols-1 min-[380px]:grid-cols-2 lg:grid-cols-4 gap-3">
            <app-stat-card
              label="Courses en cours"
              [value]="String(countByStatus('assigned') + countByStatus('in_transit'))"
              [subtext]="countByStatus('in_transit') + ' en route'"
              icon="two_wheeler"
              valueClass="text-[#0B5FFF] dark:text-[#60A5FA]"
            />
            <app-stat-card
              label="Livrées"
              [value]="String(countByStatus('delivered'))"
              [subtext]="'Sur ' + deliveries().length + ' course(s)'"
              icon="task_alt"
              valueClass="text-[#16A34A] dark:text-[#4ADE80]"
            />
            <app-stat-card
              label="Espèces encaissées"
              [value]="fcfa(driverSummary().cash)"
              subtext="À reverser à la caisse"
              icon="payments"
            />
            <app-stat-card
              label="Mes commissions"
              [value]="fcfa(driverSummary().commission)"
              subtext="Sur livraisons validées"
              icon="workspace_premium"
              valueClass="text-[#16A34A] dark:text-[#4ADE80]"
            />
          </div>
        } @else {
          <div class="grid grid-cols-1 min-[380px]:grid-cols-2 lg:grid-cols-4 gap-3">
            <app-stat-card
              label="À assigner"
              [value]="String(countByStatus('pending'))"
              subtext="En attente de livreur"
              icon="pending_actions"
              [valueClass]="countByStatus('pending') > 0 ? 'text-[#D95B00] dark:text-[#FF9248]' : 'text-slate-900 dark:text-slate-100'"
            />
            <app-stat-card
              label="En livraison"
              [value]="String(countByStatus('assigned') + countByStatus('in_transit'))"
              [subtext]="countByStatus('in_transit') + ' en route'"
              icon="local_shipping"
              valueClass="text-[#0B5FFF] dark:text-[#60A5FA]"
            />
            <app-stat-card
              label="Livrées"
              [value]="String(countByStatus('delivered'))"
              [subtext]="countByStatus('failed') + ' échouée(s)'"
              icon="check_circle"
              valueClass="text-[#16A34A] dark:text-[#4ADE80]"
            />
            <app-stat-card
              label="Commissions cumulées"
              [value]="fcfa(totalCommissions())"
              subtext="Déduites du bénéfice net"
              icon="payments"
            />
          </div>
        }
      }

      <!-- Status Filter Tabs (in list view or driver view) -->
      @if (isDriver() || viewMode() === 'list') {
        <div class="flex items-center gap-1.5 overflow-x-auto touch-scroll pb-1 max-w-full">
          @for (tab of visibleTabs(); track tab.key) {
            <button
              type="button"
              (click)="statusFilter.set(tab.key)"
              class="px-3.5 py-2 rounded-xl text-xs font-semibold min-h-[40px] border transition-colors whitespace-nowrap shrink-0"
              [class]="statusFilter() === tab.key ? 'bg-[#0B5FFF] text-white border-[#0B5FFF]' : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'"
            >
              {{ tab.label }} ({{ countByStatus(tab.key) }})
            </button>
          }
        </div>
      }

      @if (loading()) {
        <app-skeleton-loader mode="list" [count]="5" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadData()" />
      } @else if (deliveries().length === 0) {
        <app-empty-state
          icon="local_shipping"
          [title]="isDriver() ? 'Aucune livraison ne vous est assignée' : 'Aucune livraison enregistrée'"
          [description]="
            isDriver()
              ? 'Les courses qui vous sont attribuées par le gérant apparaîtront ici.'
              : 'Les ventes enregistrées en mode livraison apparaîtront ici.'
          "
        />
      } @else if (!isDriver() && viewMode() === 'kanban') {
        <!-- Kanban Board -->
        <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5 items-start">
          @for (col of kanbanColumns(); track col.key) {
            <section class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-3">
              <header class="flex items-center justify-between px-1">
                <div class="flex items-center gap-2">
                  <span class="w-2.5 h-2.5 rounded-full" [class]="col.dotClass"></span>
                  <h2 class="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    {{ col.label }}
                  </h2>
                </div>
                <span class="text-xs font-mono font-bold px-2 py-0.5 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  {{ col.items.length }}
                </span>
              </header>

              @if (col.items.length === 0) {
                <div class="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-4 text-center text-xs text-slate-400">
                  Aucune course
                </div>
              } @else {
                <div class="space-y-2.5">
                  @for (del of col.items; track del.id) {
                    <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2.5 shadow-2xs">
                      <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                          <div class="text-[11px] font-mono font-semibold text-slate-500">{{ del.sale_number }}</div>
                          <h3 class="text-sm font-bold text-slate-900 dark:text-white truncate">{{ del.customer_name }}</h3>
                        </div>
                        <app-status-badge [label]="statusLabel(del.status)" [tone]="statusTone(del.status)" />
                      </div>

                      <div class="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                        <div class="flex items-start gap-1.5">
                          <mat-icon class="!text-[14px] !w-[14px] !h-[14px] text-slate-400 mt-0.5 shrink-0">place</mat-icon>
                          <span class="line-clamp-2">{{ del.address }}</span>
                        </div>
                        <div class="flex items-center justify-between pt-1 text-[11px]">
                          <span>Total : <app-money-text [amount]="del.sale_total ?? 0" size="xs" [bold]="true" /></span>
                          <span class="text-slate-500">
                            Reste :
                            <app-money-text
                              [amount]="Math.max(0, (del.sale_total ?? 0) - (del.sale_paid ?? 0))"
                              size="xs"
                              [tone]="(del.sale_total ?? 0) - (del.sale_paid ?? 0) > 0 ? 'warning' : 'success'"
                            />
                          </span>
                        </div>
                        @if (del.driver_name) {
                          <div class="text-[11px] text-slate-500 flex items-center gap-1">
                            <mat-icon class="!text-[13px] !w-[13px] !h-[13px]">two_wheeler</mat-icon>
                            <strong class="text-slate-700 dark:text-slate-200">{{ del.driver_name }}</strong>
                          </div>
                        }
                        @if (del.failure_reason) {
                          <div class="text-[11px] text-[#DC2626] font-medium">Motif : {{ del.failure_reason }}</div>
                        }
                      </div>

                      <!-- Column Card Actions -->
                      <div class="border-t border-slate-100 dark:border-slate-800 pt-2.5 space-y-2">
                        @if (del.status === 'pending' && auth.can('assign_deliveries')) {
                          <div class="flex gap-1.5">
                            <select
                              #kanbanDriverSel
                              [attr.aria-label]="'Choisir un livreur pour ' + del.sale_number"
                              class="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 min-h-[42px] text-xs"
                            >
                              <option value="">Livreur...</option>
                              @for (dr of activeDrivers(); track dr.id) {
                                <option [value]="dr.id">{{ dr.name }}</option>
                              }
                            </select>
                            <button
                              type="button"
                              (click)="assignDriver(del.id, kanbanDriverSel.value)"
                              class="rounded-lg bg-[#0B5FFF] text-white text-xs font-semibold px-3 min-h-[42px] shrink-0"
                            >
                              Assigner
                            </button>
                          </div>
                        }

                        @if (del.status === 'assigned') {
                          <button
                            type="button"
                            (click)="setStatus(del, 'in_transit')"
                            class="w-full rounded-lg bg-[#0B5FFF] text-white text-xs font-semibold py-2 min-h-[42px]"
                          >
                            Démarrer
                          </button>
                        }

                        @if (del.status === 'in_transit' || del.status === 'assigned') {
                          <div class="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              (click)="openCompleteModal(del)"
                              class="rounded-lg bg-[#16A34A] text-white text-xs font-semibold py-2 min-h-[42px]"
                            >
                              Livrée
                            </button>
                            <button
                              type="button"
                              (click)="openFailModal(del)"
                              class="rounded-lg border border-[#DC2626]/40 text-[#DC2626] text-xs font-semibold py-2 min-h-[42px]"
                            >
                              Échec
                            </button>
                          </div>
                        }

                        @if (del.status === 'delivered') {
                          <div class="text-[11px] text-slate-500 flex items-center justify-between gap-2">
                            <span>{{ formatDateTime(del.delivered_at) }}</span>
                            <span>
                              Com. <app-money-text [amount]="del.driver_commission" size="xs" tone="success" [bold]="true" />
                            </span>
                          </div>
                        }
                      </div>
                    </div>
                  }
                </div>
              }
            </section>
          }
        </div>
      } @else if (filteredDeliveries().length === 0) {
        <app-empty-state
          icon="filter_list_off"
          title="Aucune livraison pour ce filtre"
          description="Sélectionnez un autre statut pour afficher vos livraisons."
          actionLabel="Voir toutes"
          (action)="statusFilter.set('all')"
        />
      } @else {
        <!-- List View (Default for Driver & Toggleable for Manager/Owner) -->
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          @for (del of filteredDeliveries(); track del.id) {
            <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3">
              <div class="space-y-2">
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <div class="text-xs font-mono font-semibold text-slate-500">{{ del.sale_number }}</div>
                    <h3 class="text-sm font-bold text-slate-900 dark:text-white">{{ del.customer_name }}</h3>
                  </div>
                  <app-status-badge [label]="statusLabel(del.status)" [tone]="statusTone(del.status)" />
                </div>

                <div class="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                  <div class="flex items-start gap-1.5">
                    <mat-icon class="!text-[15px] !w-[15px] !h-[15px] text-slate-400 mt-0.5">place</mat-icon>
                    <span>{{ del.address }}</span>
                  </div>
                  @if (del.customer_phone) {
                    <div class="flex items-center gap-1.5">
                      <mat-icon class="!text-[15px] !w-[15px] !h-[15px] text-slate-400">phone</mat-icon>
                      <a [href]="'tel:' + del.customer_phone" class="text-[#0B5FFF] font-medium">{{ del.customer_phone }}</a>
                    </div>
                  }
                  <div class="flex items-center justify-between pt-1">
                    <span>Montant vente : <app-money-text [amount]="del.sale_total ?? 0" size="xs" [bold]="true" /></span>
                    <span class="text-slate-500">
                      Reste : <app-money-text [amount]="Math.max(0, (del.sale_total ?? 0) - (del.sale_paid ?? 0))" size="xs" [tone]="(del.sale_total ?? 0) - (del.sale_paid ?? 0) > 0 ? 'warning' : 'success'" />
                    </span>
                  </div>
                  @if (del.driver_name) {
                    <div class="text-xs text-slate-500">Livreur : <strong>{{ del.driver_name }}</strong></div>
                  }
                  @if (del.failure_reason) {
                    <div class="text-xs text-[#DC2626]">Motif échec : {{ del.failure_reason }}</div>
                  }
                </div>
              </div>

              <!-- Actions -->
              <div class="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2">
                @if (del.status === 'pending' && auth.can('assign_deliveries')) {
                  <div class="flex gap-2">
                    <select
                      #driverSel
                      [attr.aria-label]="'Choisir un livreur pour ' + del.sale_number"
                      class="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 min-h-[42px] text-xs"
                    >
                      <option value="">Choisir un livreur...</option>
                      @for (dr of activeDrivers(); track dr.id) {
                        <option [value]="dr.id">{{ dr.name }}</option>
                      }
                    </select>
                    <button
                      type="button"
                      (click)="assignDriver(del.id, driverSel.value)"
                      class="rounded-xl bg-[#0B5FFF] text-white text-xs font-semibold px-3 min-h-[42px]"
                    >
                      Assigner
                    </button>
                  </div>
                }

                @if (del.status === 'assigned') {
                  <button
                    type="button"
                    (click)="setStatus(del, 'in_transit')"
                    class="w-full rounded-xl bg-[#0B5FFF] text-white text-xs font-semibold py-2.5 min-h-[44px]"
                  >
                    Démarrer la livraison
                  </button>
                }

                @if (del.status === 'in_transit' || del.status === 'assigned') {
                  <div class="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      (click)="openCompleteModal(del)"
                      class="rounded-xl bg-[#16A34A] text-white text-xs font-semibold py-2.5 min-h-[44px]"
                    >
                      Livrée
                    </button>
                    <button
                      type="button"
                      (click)="openFailModal(del)"
                      class="rounded-xl border border-[#DC2626]/40 text-[#DC2626] text-xs font-semibold py-2.5 min-h-[44px]"
                    >
                      Échec
                    </button>
                  </div>
                }

                @if (del.status === 'delivered') {
                  <div class="text-xs text-slate-500 flex justify-between items-center">
                    <span>Livrée le {{ formatDateTime(del.delivered_at) }}</span>
                    <span>Com. <app-money-text [amount]="del.driver_commission" size="xs" tone="success" [bold]="true" /></span>
                  </div>
                }
              </div>
            </div>
          }
        </div>
      }

      <!-- Complete Delivery Modal -->
      @if (completeTarget()) {
        <div class="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-y-auto touch-scroll p-4 px-safe py-safe">
          <button
            type="button"
            aria-label="Fermer la fenêtre"
            (click)="completeTarget.set(null)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <div class="my-auto relative z-10 w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <h3 class="text-base font-bold">Valider la livraison {{ completeTarget()!.sale_number }}</h3>
            <div>
              <label for="delivery-cash-collected" class="block text-xs font-medium mb-1">Montant encaissé à la livraison (FCFA)</label>
              <input
                id="delivery-cash-collected"
                type="number"
                min="0"
                [formControl]="cashCollectedCtrl"
                class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm font-mono font-bold bg-transparent"
              />
            </div>
            <div class="flex justify-end gap-2">
              <button type="button" (click)="completeTarget.set(null)" class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm">Annuler</button>
              <button type="button" [disabled]="submitting()" (click)="confirmComplete()" class="rounded-xl bg-[#16A34A] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm disabled:opacity-50">
                {{ submitting() ? 'Validation...' : 'Confirmer livraison' }}
              </button>
            </div>
          </div>
        </div>
      }

      <!-- Fail Delivery Modal -->
      @if (failTarget()) {
        <div class="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-y-auto touch-scroll p-4 px-safe py-safe">
          <button
            type="button"
            aria-label="Fermer la fenêtre"
            (click)="failTarget.set(null)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <div class="my-auto relative z-10 w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <h3 class="text-base font-bold">Signaler un échec — {{ failTarget()!.sale_number }}</h3>
            <div>
              <label for="delivery-fail-reason" class="block text-xs font-medium mb-1">Motif obligatoire *</label>
              <input
                id="delivery-fail-reason"
                type="text"
                [formControl]="failReasonCtrl"
                placeholder="Ex. client absent, adresse introuvable..."
                class="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 min-h-[44px] text-sm bg-transparent"
              />
            </div>
            <div class="flex justify-end gap-2">
              <button type="button" (click)="failTarget.set(null)" class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm">Annuler</button>
              <button type="button" [disabled]="submitting()" (click)="confirmFail()" class="rounded-xl bg-[#DC2626] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm disabled:opacity-50">
                {{ submitting() ? 'Enregistrement...' : "Enregistrer l'échec" }}
              </button>
            </div>
          </div>
        </div>
      }
    </div>
  `,
})
export class DeliveriesPage implements OnInit {
  private readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);

  readonly Math = Math;
  readonly String = String;
  readonly loading = signal(true);
  readonly submitting = signal(false);
  readonly errorMsg = signal('');
  readonly deliveries = signal<Delivery[]>([]);
  readonly drivers = signal<DriverWithStats[]>([]);
  readonly statusFilter = signal<'all' | DeliveryStatus>('all');
  readonly viewMode = signal<'kanban' | 'list'>('kanban');

  readonly isDriver = computed(() => this.auth.role() === 'driver');
  readonly activeDrivers = computed(() => this.drivers().filter((d) => d.is_active));

  readonly completeTarget = signal<Delivery | null>(null);
  readonly failTarget = signal<Delivery | null>(null);
  readonly cashCollectedCtrl = new FormControl(0, {nonNullable: true});
  readonly failReasonCtrl = new FormControl('', {nonNullable: true});

  readonly statusTabs: {key: 'all' | DeliveryStatus; label: string}[] = [
    {key: 'all', label: 'Toutes'},
    {key: 'pending', label: 'À assigner'},
    {key: 'assigned', label: 'Assignées'},
    {key: 'in_transit', label: 'En route'},
    {key: 'delivered', label: 'Livrées'},
    {key: 'failed', label: 'Échouées'},
  ];

  readonly visibleTabs = computed(() =>
    this.isDriver() ? this.statusTabs.filter((t) => t.key !== 'pending') : this.statusTabs,
  );

  readonly filteredDeliveries = computed(() => {
    const f = this.statusFilter();
    return this.deliveries().filter((d) => f === 'all' || d.status === f);
  });

  readonly kanbanColumns = computed(() => {
    const all = this.deliveries();
    return [
      {
        key: 'pending',
        label: 'À assigner',
        dotClass: 'bg-[#F59E0B]',
        items: all.filter((d) => d.status === 'pending'),
      },
      {
        key: 'assigned',
        label: 'Assignées',
        dotClass: 'bg-[#0B5FFF]',
        items: all.filter((d) => d.status === 'assigned'),
      },
      {
        key: 'in_transit',
        label: 'En route',
        dotClass: 'bg-[#06B6D4]',
        items: all.filter((d) => d.status === 'in_transit'),
      },
      {
        key: 'done',
        label: 'Livrées & Échouées',
        dotClass: 'bg-[#16A34A]',
        items: all.filter((d) => d.status === 'delivered' || d.status === 'failed' || d.status === 'cancelled'),
      },
    ];
  });

  readonly totalCommissions = computed(() =>
    this.deliveries()
      .filter((d) => d.status === 'delivered')
      .reduce((acc, d) => acc + d.driver_commission, 0),
  );

  readonly driverSummary = computed(() => {
    const me = this.drivers()[0];
    if (me?.stats) {
      return {cash: me.stats.cash_collected, commission: me.stats.total_commission};
    }
    return this.deliveries().reduce(
      (acc, d) => ({
        cash: acc.cash + d.cash_collected,
        commission: acc.commission + d.driver_commission,
      }),
      {cash: 0, commission: 0},
    );
  });

  ngOnInit(): void {
    void this.loadData();
  }

  async loadData(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const [delRes, drvRes] = await Promise.all([
        this.api.get<{items: Delivery[]}>('/deliveries'),
        this.api.get<{items: DriverWithStats[]}>('/drivers'),
      ]);
      this.deliveries.set(delRes.items);
      this.drivers.set(drvRes.items);
    } catch (err) {
      this.errorMsg.set(
        err instanceof AppApiError ? err.message : 'Erreur lors du chargement des livraisons.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  countByStatus(key: 'all' | DeliveryStatus): number {
    if (key === 'all') return this.deliveries().length;
    return this.deliveries().filter((d) => d.status === key).length;
  }

  async assignDriver(deliveryId: string, driverId: string): Promise<void> {
    if (!driverId) {
      this.toast.warning('Sélectionnez un livreur');
      return;
    }
    try {
      await this.api.post(`/deliveries/${deliveryId}/assign`, {driver_id: driverId});
      this.toast.success('Livreur assigné');
      void this.loadData();
    } catch (err) {
      this.toast.error('Erreur', err instanceof Error ? err.message : 'Erreur');
    }
  }

  async setStatus(del: Delivery, status: DeliveryStatus): Promise<void> {
    try {
      await this.api.post(`/deliveries/${del.id}/status`, {status});
      this.toast.success('Statut mis à jour');
      void this.loadData();
    } catch (err) {
      this.toast.error('Erreur', err instanceof Error ? err.message : 'Erreur');
    }
  }

  openCompleteModal(del: Delivery): void {
    const due = Math.max(0, (del.sale_total ?? 0) - (del.sale_paid ?? 0));
    this.cashCollectedCtrl.setValue(due);
    this.completeTarget.set(del);
  }

  async confirmComplete(): Promise<void> {
    const del = this.completeTarget();
    if (!del || this.submitting()) return;
    this.submitting.set(true);
    try {
      await this.api.post(`/deliveries/${del.id}/status`, {
        status: 'delivered',
        cash_collected: this.cashCollectedCtrl.value,
      });
      this.toast.success('Livraison validée');
      this.completeTarget.set(null);
      void this.loadData();
    } catch (err) {
      this.toast.error('Erreur', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.submitting.set(false);
    }
  }

  openFailModal(del: Delivery): void {
    this.failReasonCtrl.setValue('');
    this.failTarget.set(del);
  }

  async confirmFail(): Promise<void> {
    const del = this.failTarget();
    if (!del || this.submitting()) return;
    if (this.failReasonCtrl.value.trim().length < 3) {
      this.toast.warning("Précisez le motif de l'échec");
      return;
    }
    this.submitting.set(true);
    try {
      await this.api.post(`/deliveries/${del.id}/status`, {
        status: 'failed',
        failure_reason: this.failReasonCtrl.value.trim(),
      });
      this.toast.info('Échec enregistré');
      this.failTarget.set(null);
      void this.loadData();
    } catch (err) {
      this.toast.error('Erreur', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.submitting.set(false);
    }
  }

  statusLabel(s: DeliveryStatus): string {
    switch (s) {
      case 'pending':
        return 'À assigner';
      case 'assigned':
        return 'Assignée';
      case 'in_transit':
        return 'En route';
      case 'delivered':
        return 'Livrée';
      case 'failed':
        return 'Échouée';
      case 'cancelled':
        return 'Annulée';
    }
  }

  statusTone(s: DeliveryStatus): StatusTone {
    switch (s) {
      case 'delivered':
        return 'success';
      case 'in_transit':
      case 'assigned':
        return 'info';
      case 'pending':
        return 'warning';
      default:
        return 'danger';
    }
  }

  fcfa(v: number): string {
    return formatFCFA(v);
  }

  formatDateTime(iso: string | null): string {
    return formatDateTimeCI(iso);
  }
}
