import {ChangeDetectionStrategy, Component, OnInit, computed, inject, signal} from '@angular/core';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {RouterLink} from '@angular/router';
import {debounceTime, distinctUntilChanged} from 'rxjs';
import {formatDateTimeCI, formatFCFA} from '../../core/domain/format';
import {Sale} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';
import {AuthService} from '../../core/services/auth';
import {ExportService} from '../../core/services/export';
import {OfflineService} from '../../core/services/offline';
import {ToastService} from '../../core/services/toast';
import {ConfirmDialog} from '../../shared/components/confirm-dialog';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {MoneyText} from '../../shared/components/money-text';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatusBadge, StatusTone} from '../../shared/components/status-badge';

interface SalesResponse {
  items: Sale[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

@Component({
  selector: 'app-sales-page',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    MatIconModule,
    SkeletonLoader,
    ErrorState,
    EmptyState,
    StatusBadge,
    MoneyText,
    ConfirmDialog,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Historique des ventes
          </h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            {{ total() }} vente(s) enregistrée(s) · Triées par date décroissante
          </p>
        </div>
        @if (auth.can('create_sale')) {
          <a
            routerLink="/new-sale"
            class="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white text-sm font-semibold px-4 py-2.5 min-h-[44px] whitespace-nowrap"
          >
            <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">add</mat-icon>
            <span>Nouvelle vente</span>
          </a>
        }
      </div>

      <!-- Offline Queued Sales Section -->
      @if (offline.pendingCount() > 0) {
        <div class="rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-4 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <div class="text-sm font-semibold text-[#B45309] dark:text-[#FBBF24]">
              {{ offline.pendingCount() }} vente(s) en attente de synchronisation
            </div>
            <button
              type="button"
              [disabled]="offline.isSyncing()"
              (click)="syncOfflineSales()"
              class="rounded-lg bg-[#0B5FFF] text-white text-xs font-semibold px-3 py-1.5 min-h-[34px]"
            >
              {{ offline.isSyncing() ? 'Synchronisation...' : 'Synchroniser maintenant' }}
            </button>
          </div>
          @for (q of offline.queuedSales(); track q.client_uuid) {
            <div class="flex items-center justify-between text-xs bg-white/80 dark:bg-slate-900/80 rounded-lg px-3 py-2">
              <div>
                <span class="font-semibold">{{ q.customer_label }}</span> · {{ formatDateTime(q.created_at) }}
                @if (q.sync_error) {
                  <div class="text-[#DC2626] mt-0.5">{{ q.sync_error }}</div>
                }
              </div>
              <div class="flex items-center gap-2">
                <app-money-text [amount]="q.total_due" size="xs" [bold]="true" />
                @if (q.sync_error) {
                  <button type="button" (click)="offline.removeFromQueue(q.client_uuid)" class="text-[#DC2626] underline">
                    Supprimer
                  </button>
                }
              </div>
            </div>
          }
        </div>
      }

      <!-- Search & Filter Bar -->
      <div class="space-y-2.5">
        <div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <div class="sm:col-span-5 relative">
            <mat-icon class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 !text-[19px] !w-[19px] !h-[19px]">search</mat-icon>
            <input
              id="sales-search-input"
              type="text"
              [formControl]="searchCtrl"
              aria-label="Rechercher par numéro de vente, client ou caissier"
              placeholder="N° vente (V-2026...), client, caissier..."
              class="w-full pl-10 pr-3 py-2.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
            />
          </div>
          <div class="sm:col-span-3">
            <label for="sales-payment-filter" class="sr-only">Statut paiement</label>
            <select
              id="sales-payment-filter"
              [formControl]="paymentFilterCtrl"
              class="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
            >
              <option value="">Tous paiements</option>
              <option value="paid">Payé intégralement</option>
              <option value="partial">Paiement partiel</option>
              <option value="unpaid">Impayé (crédit)</option>
            </select>
          </div>
          <div class="sm:col-span-2">
            <label for="sales-channel-filter" class="sr-only">Canal de vente</label>
            <select
              id="sales-channel-filter"
              [formControl]="channelFilterCtrl"
              class="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
            >
              <option value="">Tous canaux</option>
              <option value="counter">Comptoir</option>
              <option value="delivery">Livraison</option>
            </select>
          </div>
          <div class="sm:col-span-2">
            <label for="sales-status-filter" class="sr-only">Statut de la vente</label>
            <select
              id="sales-status-filter"
              [formControl]="statusFilterCtrl"
              class="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
            >
              <option value="">Tous statuts</option>
              <option value="completed">Validées</option>
              <option value="cancelled">Annulées</option>
            </select>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2.5">
          <div class="flex items-center gap-2">
            <label for="sales-date-from" class="text-xs font-medium text-slate-500">Du</label>
            <input
              id="sales-date-from"
              type="date"
              [formControl]="dateFromCtrl"
              class="px-3 py-2 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs"
            />
          </div>
          <div class="flex items-center gap-2">
            <label for="sales-date-to" class="text-xs font-medium text-slate-500">Au</label>
            <input
              id="sales-date-to"
              type="date"
              [formControl]="dateToCtrl"
              class="px-3 py-2 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs"
            />
          </div>
          @if (hasActiveFilters()) {
            <button
              type="button"
              (click)="resetFilters()"
              class="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 min-h-[40px] text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">filter_alt_off</mat-icon>
              <span>Réinitialiser</span>
            </button>
          }
        </div>
      </div>

      @if (loading()) {
        <app-skeleton-loader mode="list" [count]="6" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadSales()" />
      } @else if (sales().length === 0) {
        <app-empty-state
          icon="receipt_long"
          title="Aucune vente trouvée"
          description="Aucune vente ne correspond aux filtres sélectionnés."
        />
      } @else {
        <!-- Mobile Cards (Phones <640px) -->
        <div class="sm:hidden space-y-2.5">
          @for (sale of sales(); track sale.id) {
            <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <button
                    type="button"
                    (click)="selectedSale.set(sale)"
                    class="text-left font-mono font-semibold text-sm text-[#0B5FFF] hover:underline"
                  >
                    {{ sale.number }}
                  </button>
                  <div class="text-xs text-slate-500">{{ formatDateTime(sale.date) }}</div>
                </div>
                @if (sale.status === 'cancelled') {
                  <app-status-badge label="Annulée" tone="danger" />
                } @else {
                  <app-status-badge [label]="paymentLabel(sale.payment_status)" [tone]="paymentTone(sale.payment_status)" />
                }
              </div>

              <div class="flex items-center justify-between gap-2 text-sm">
                <div class="min-w-0">
                  <div class="font-medium text-slate-900 dark:text-slate-100 truncate">
                    {{ sale.customer_name || 'Client comptoir' }}
                  </div>
                  <div class="text-xs text-slate-500">
                    {{ sale.channel === 'delivery' ? 'Livraison' : 'Comptoir' }} · Payé {{ fcfa(sale.paid_amount) }}
                  </div>
                </div>
                <app-money-text [amount]="sale.total_due" size="md" [bold]="true" />
              </div>

              <div class="flex items-center gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  (click)="selectedSale.set(sale)"
                  class="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 py-2 px-3 min-h-[44px] text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">visibility</mat-icon>
                  <span>Détails</span>
                </button>
                <button
                  type="button"
                  (click)="downloadReceipt(sale)"
                  aria-label="Télécharger le reçu PDF"
                  class="rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 min-h-[44px] text-xs font-semibold flex items-center justify-center gap-1"
                >
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">picture_as_pdf</mat-icon>
                  <span>PDF</span>
                </button>
                @if (sale.status === 'completed' && auth.can('cancel_sale')) {
                  <button
                    type="button"
                    (click)="askCancel(sale)"
                    aria-label="Annuler la vente"
                    class="rounded-xl border border-[#DC2626]/30 text-[#DC2626] px-3 min-h-[44px] flex items-center justify-center"
                  >
                    <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">cancel</mat-icon>
                  </button>
                }
              </div>
            </div>
          }
        </div>

        <!-- Sales Table (Tablets & Desktop >=640px) -->
        <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div class="hidden sm:block overflow-x-auto touch-scroll">
            <table class="w-full text-left border-collapse">
              <thead>
                <tr class="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-800/40">
                  <th class="py-3 px-4">N° & Date</th>
                  <th class="py-3 px-4">Client</th>
                  <th class="py-3 px-4 hidden md:table-cell">Canal</th>
                  <th class="py-3 px-4 text-right">Total dû</th>
                  <th class="py-3 px-4 text-right hidden sm:table-cell">Payé</th>
                  <th class="py-3 px-4">Statut</th>
                  <th class="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                @for (sale of sales(); track sale.id) {
                  <tr class="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td class="py-3 px-4">
                      <button
                        type="button"
                        (click)="selectedSale.set(sale)"
                        class="text-left font-mono font-semibold text-[#0B5FFF] hover:underline"
                      >
                        {{ sale.number }}
                      </button>
                      <div class="text-xs text-slate-500">{{ formatDateTime(sale.date) }}</div>
                    </td>
                    <td class="py-3 px-4">
                      <div class="font-medium text-slate-900 dark:text-slate-100">{{ sale.customer_name || 'Client comptoir' }}</div>
                      <div class="text-xs text-slate-500 truncate max-w-[160px]">{{ sale.cashier_email }}</div>
                    </td>
                    <td class="py-3 px-4 hidden md:table-cell text-xs text-slate-600 dark:text-slate-300">
                      {{ sale.channel === 'delivery' ? 'Livraison' : 'Comptoir' }}
                    </td>
                    <td class="py-3 px-4 text-right">
                      <app-money-text [amount]="sale.total_due" size="sm" [bold]="true" />
                    </td>
                    <td class="py-3 px-4 text-right hidden sm:table-cell">
                      <app-money-text [amount]="sale.paid_amount" size="sm" tone="muted" />
                    </td>
                    <td class="py-3 px-4">
                      @if (sale.status === 'cancelled') {
                        <app-status-badge label="Annulée" tone="danger" />
                      } @else {
                        <app-status-badge [label]="paymentLabel(sale.payment_status)" [tone]="paymentTone(sale.payment_status)" />
                      }
                    </td>
                    <td class="py-3 px-4 text-right">
                      <div class="inline-flex items-center gap-1">
                        <button
                          type="button"
                          (click)="selectedSale.set(sale)"
                          aria-label="Voir le détail de la vente"
                          class="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">visibility</mat-icon>
                        </button>
                        <button
                          type="button"
                          (click)="downloadReceipt(sale)"
                          aria-label="Télécharger le reçu PDF"
                          class="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">picture_as_pdf</mat-icon>
                        </button>
                        @if (sale.status === 'completed' && auth.can('cancel_sale')) {
                          <button
                            type="button"
                            (click)="askCancel(sale)"
                            aria-label="Annuler la vente"
                            class="p-2 rounded-lg text-[#DC2626] hover:bg-[#DC2626]/10"
                          >
                            <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">cancel</mat-icon>
                          </button>
                        }
                      </div>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>

          <!-- Pagination -->
          <div class="flex items-center justify-between px-4 py-3 sm:border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
            <span>Page {{ page() }} sur {{ totalPages() }} · {{ total() }} résultat(s)</span>
            <div class="flex items-center gap-2">
              <button
                type="button"
                [disabled]="page() <= 1"
                (click)="goPage(page() - 1)"
                class="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 min-h-[42px] disabled:opacity-40"
              >
                Précédent
              </button>
              <button
                type="button"
                [disabled]="page() >= totalPages()"
                (click)="goPage(page() + 1)"
                class="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 min-h-[42px] disabled:opacity-40"
              >
                Suivant
              </button>
            </div>
          </div>
        </div>
      }

      <!-- Sale Detail Drawer -->
      @if (selectedSale()) {
        <div class="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <button
            type="button"
            aria-label="Fermer le détail de la vente"
            (click)="selectedSale.set(null)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <div class="relative z-10 w-full max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] space-y-4 max-h-[90dvh] overflow-y-auto touch-scroll">
            <div class="flex items-start justify-between gap-3">
              <div>
                <h3 class="text-lg font-bold font-mono text-slate-900 dark:text-white">{{ selectedSale()!.number }}</h3>
                <p class="text-xs text-slate-500">{{ formatDateTime(selectedSale()!.date) }} · {{ selectedSale()!.customer_name }}</p>
              </div>
              <button type="button" (click)="selectedSale.set(null)" aria-label="Fermer" class="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <mat-icon>close</mat-icon>
              </button>
            </div>

            @if (selectedSale()!.status === 'cancelled') {
              <div class="rounded-xl bg-[#DC2626]/10 border border-[#DC2626]/30 p-3 text-xs text-[#B91C1C] dark:text-[#F87171]">
                <strong>Vente annulée</strong> — Motif : {{ selectedSale()!.cancel_reason }}
              </div>
            }

            <div class="divide-y divide-slate-100 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
              @for (item of selectedSale()!.items ?? []; track item.id) {
                <div class="py-2.5 flex items-center justify-between gap-2 text-sm">
                  <div>
                    <div class="font-medium">{{ item.quantity }}× {{ item.product_name }}</div>
                    <div class="text-xs text-slate-500">
                      PU {{ fcfa(item.unit_price) }} · Vides rendues : {{ item.empties_returned }} · Consigne : {{ fcfa(item.deposits_charged) }}
                    </div>
                  </div>
                  <app-money-text [amount]="item.line_total" size="sm" [bold]="true" />
                </div>
              }
            </div>

            <div class="space-y-1.5 text-sm">
              <div class="flex justify-between">
                <span class="text-slate-500">Sous-total</span>
                <app-money-text [amount]="selectedSale()!.subtotal" size="sm" />
              </div>
              @if (selectedSale()!.discount > 0) {
                <div class="flex justify-between text-[#16A34A]">
                  <span>Remise</span>
                  <app-money-text [amount]="-selectedSale()!.discount" size="sm" tone="success" />
                </div>
              }
              @if (selectedSale()!.deposit_total > 0) {
                <div class="flex justify-between text-[#D95B00]">
                  <span>Consignes</span>
                  <app-money-text [amount]="selectedSale()!.deposit_total" [signed]="true" size="sm" tone="warning" />
                </div>
              }
              <div class="flex justify-between font-bold text-base pt-1">
                <span>Total dû</span>
                <app-money-text [amount]="selectedSale()!.total_due" size="md" [bold]="true" />
              </div>
              <div class="flex justify-between">
                <span class="text-slate-500">Payé</span>
                <app-money-text [amount]="selectedSale()!.paid_amount" size="sm" tone="success" [bold]="true" />
              </div>
              @if (auth.can('view_costs_profits') && selectedSale()!.status === 'completed') {
                <div class="flex justify-between text-xs text-slate-500 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <span>Marge brute (hors consigne)</span>
                  <app-money-text [amount]="selectedSale()!.gross_margin" size="xs" tone="primary" [bold]="true" />
                </div>
              }
            </div>

            <div class="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                (click)="downloadReceipt(selectedSale()!)"
                class="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 py-2.5 px-3 min-h-[44px] text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">picture_as_pdf</mat-icon>
                <span>PDF</span>
              </button>
              <button
                type="button"
                (click)="shareReceipt(selectedSale()!)"
                class="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 py-2.5 px-3 min-h-[44px] text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">content_copy</mat-icon>
                <span>Partager</span>
              </button>
              <a
                [href]="whatsAppReceiptLink(selectedSale()!)"
                target="_blank"
                rel="noopener"
                class="flex-1 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white py-2.5 px-3 min-h-[44px] text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">share</mat-icon>
                <span>WhatsApp</span>
              </a>
              @if (selectedSale()!.status === 'completed' && auth.can('cancel_sale')) {
                <button
                  type="button"
                  (click)="askCancel(selectedSale()!)"
                  class="w-full sm:w-auto rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-white px-4 py-2.5 min-h-[44px] text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">cancel</mat-icon>
                  <span>Annuler la vente</span>
                </button>
              }
            </div>
          </div>
        </div>
      }

      <app-confirm-dialog
        [open]="!!saleToCancel()"
        title="Annuler la vente"
        [message]="'L’annulation de ' + (saleToCancel()?.number || '') + ' remettra les produits en stock et ajustera le solde client.'"
        confirmLabel="Confirmer l'annulation"
        [requireReason]="true"
        reasonLabel="Motif d'annulation (obligatoire)"
        [busy]="cancelling()"
        (cancelled)="saleToCancel.set(null)"
        (confirmed)="confirmCancel($event)"
      />
    </div>
  `,
})
export class SalesPage implements OnInit {
  private readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  readonly offline = inject(OfflineService);
  private readonly toast = inject(ToastService);
  private readonly exportSvc = inject(ExportService);

  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly sales = signal<Sale[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly totalPages = signal(1);
  readonly selectedSale = signal<Sale | null>(null);
  readonly saleToCancel = signal<Sale | null>(null);
  readonly cancelling = signal(false);

  readonly searchCtrl = new FormControl('', {nonNullable: true});
  readonly paymentFilterCtrl = new FormControl('', {nonNullable: true});
  readonly channelFilterCtrl = new FormControl('', {nonNullable: true});
  readonly statusFilterCtrl = new FormControl('', {nonNullable: true});
  readonly dateFromCtrl = new FormControl('', {nonNullable: true});
  readonly dateToCtrl = new FormControl('', {nonNullable: true});

  readonly filterTrigger = signal(0);
  readonly hasActiveFilters = computed(() => {
    this.filterTrigger();
    return Boolean(
      this.searchCtrl.value.trim() ||
        this.paymentFilterCtrl.value ||
        this.channelFilterCtrl.value ||
        this.statusFilterCtrl.value ||
        this.dateFromCtrl.value ||
        this.dateToCtrl.value,
    );
  });

  constructor() {
    this.searchCtrl.valueChanges.pipe(debounceTime(300), distinctUntilChanged()).subscribe(() => {
      this.filterTrigger.update((n) => n + 1);
      this.page.set(1);
      void this.loadSales();
    });
    for (const ctrl of [
      this.paymentFilterCtrl,
      this.channelFilterCtrl,
      this.statusFilterCtrl,
      this.dateFromCtrl,
      this.dateToCtrl,
    ]) {
      ctrl.valueChanges.subscribe(() => {
        this.filterTrigger.update((n) => n + 1);
        this.page.set(1);
        void this.loadSales();
      });
    }
  }

  ngOnInit(): void {
    void this.loadSales();
  }

  resetFilters(): void {
    this.searchCtrl.setValue('', {emitEvent: false});
    this.paymentFilterCtrl.setValue('', {emitEvent: false});
    this.channelFilterCtrl.setValue('', {emitEvent: false});
    this.statusFilterCtrl.setValue('', {emitEvent: false});
    this.dateFromCtrl.setValue('', {emitEvent: false});
    this.dateToCtrl.setValue('', {emitEvent: false});
    this.filterTrigger.update((n) => n + 1);
    this.page.set(1);
    void this.loadSales();
  }

  async loadSales(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const params = new URLSearchParams({
        page: String(this.page()),
        page_size: '20',
      });
      if (this.searchCtrl.value.trim()) params.set('q', this.searchCtrl.value.trim());
      if (this.paymentFilterCtrl.value) params.set('payment_status', this.paymentFilterCtrl.value);
      if (this.channelFilterCtrl.value) params.set('channel', this.channelFilterCtrl.value);
      if (this.statusFilterCtrl.value) params.set('status', this.statusFilterCtrl.value);
      if (this.dateFromCtrl.value) params.set('date_from', this.dateFromCtrl.value);
      if (this.dateToCtrl.value) params.set('date_to', this.dateToCtrl.value);

      const res = await this.api.get<SalesResponse>(`/sales?${params.toString()}`);
      this.sales.set(res.items);
      this.total.set(res.total);
      this.totalPages.set(res.total_pages);
    } catch (err) {
      this.errorMsg.set(
        err instanceof AppApiError ? err.message : 'Erreur lors du chargement des ventes.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  goPage(p: number): void {
    this.page.set(p);
    void this.loadSales();
  }

  async syncOfflineSales(): Promise<void> {
    await this.offline.syncPendingSales();
    await this.loadSales();
  }

  askCancel(sale: Sale): void {
    this.selectedSale.set(null);
    this.saleToCancel.set(sale);
  }

  async confirmCancel(reason: string): Promise<void> {
    const sale = this.saleToCancel();
    if (!sale) return;
    this.cancelling.set(true);
    try {
      await this.api.post(`/sales/${sale.id}/cancel`, {reason});
      this.toast.success(`Vente ${sale.number} annulée`, 'Stock et solde client mis à jour.');
      this.saleToCancel.set(null);
      void this.loadSales();
    } catch (err) {
      this.toast.error('Annulation impossible', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.cancelling.set(false);
    }
  }

  async downloadReceipt(sale: Sale): Promise<void> {
    await this.exportSvc.downloadSaleReceiptPdf(sale, this.auth.depot());
  }

  buildReceiptText(sale: Sale): string {
    const depotName = this.auth.depot()?.name || 'DepotFlow';
    const lines = [
      `${depotName} — Reçu ${sale.number}`,
      `Date : ${formatDateTimeCI(sale.date)}`,
      `Client : ${sale.customer_name || 'Client comptoir'}`,
      '---',
      ...(sale.items ?? []).map(
        (i) =>
          `${i.quantity}x ${i.product_name} : ${formatFCFA(i.line_total)}${i.deposits_charged > 0 ? ` (dont consigne ${formatFCFA(i.deposits_charged)})` : ''}`,
      ),
      '---',
      `Total dû : ${formatFCFA(sale.total_due)}`,
      `Payé : ${formatFCFA(sale.paid_amount)}`,
    ];
    const rest = Math.max(0, sale.total_due - sale.paid_amount);
    if (rest > 0) lines.push(`Reste dû : ${formatFCFA(rest)}`);
    lines.push('Merci pour votre confiance !');
    return lines.join('\n');
  }

  async shareReceipt(sale: Sale): Promise<void> {
    const text = this.buildReceiptText(sale);
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({title: `Reçu ${sale.number}`, text});
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        this.toast.success('Reçu copié');
        return;
      }
      this.toast.info('Partage', 'Utilisez WhatsApp ou Télécharger PDF.');
    } catch {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        this.toast.success('Reçu copié');
      }
    }
  }

  whatsAppReceiptLink(sale: Sale): string {
    const msg = this.buildReceiptText(sale);
    return `https://wa.me/?text=${encodeURIComponent(msg)}`;
  }

  paymentLabel(status: Sale['payment_status']): string {
    switch (status) {
      case 'paid':
        return 'Payé';
      case 'partial':
        return 'Partiel';
      case 'unpaid':
        return 'Crédit';
    }
  }

  paymentTone(status: Sale['payment_status']): StatusTone {
    switch (status) {
      case 'paid':
        return 'success';
      case 'partial':
        return 'warning';
      case 'unpaid':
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
