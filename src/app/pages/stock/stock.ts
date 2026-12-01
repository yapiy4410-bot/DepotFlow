import {ChangeDetectionStrategy, Component, OnInit, computed, inject, signal} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {Router} from '@angular/router';
import {formatDateTimeCI, formatFCFA} from '../../core/domain/format';
import {Product, ProductCategory, StockMovement, StockMovementType} from '../../core/domain/models';
import {ApiService, AppApiError} from '../../core/services/api';
import {AuthService} from '../../core/services/auth';
import {OfflineService} from '../../core/services/offline';
import {ToastService} from '../../core/services/toast';
import {EmptyState} from '../../shared/components/empty-state';
import {ErrorState} from '../../shared/components/error-state';
import {ProductPictogram} from '../../shared/components/product-pictogram';
import {SkeletonLoader} from '../../shared/components/skeleton-loader';
import {StatCard} from '../../shared/components/stat-card';
import {StatusBadge} from '../../shared/components/status-badge';

@Component({
  selector: 'app-stock-page',
  imports: [
    ReactiveFormsModule,
    MatIconModule,
    ProductPictogram,
    StatCard,
    StatusBadge,
    SkeletonLoader,
    ErrorState,
    EmptyState,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Stock & inventaire
          </h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            Bouteilles pleines, vides et mouvements immuables
          </p>
        </div>
        <div class="flex items-center gap-2">
          <button
            type="button"
            (click)="loadStock()"
            aria-label="Actualiser le stock"
            class="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 min-h-[44px] text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">refresh</mat-icon>
            <span class="hidden sm:inline">Actualiser</span>
          </button>
          @if (auth.can('adjust_stock')) {
            <button
              type="button"
              (click)="startInventory()"
              class="inline-flex items-center gap-1.5 rounded-xl bg-[#0B5FFF] hover:bg-[#094ED4] text-white px-3.5 py-2 min-h-[44px] text-xs sm:text-sm font-semibold"
            >
              <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">fact_check</mat-icon>
              <span>Inventaire guidé</span>
            </button>
          }
        </div>
      </div>

      <!-- KPI Summary Cards -->
      @if (!loading() && !errorMsg() && products().length > 0) {
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <app-stat-card
            label="Stock plein total"
            [value]="totalFull() + ' unités'"
            [subtext]="products().length + ' références actives'"
            icon="propane_tank"
          />
          <app-stat-card
            label="Bouteilles / bidons vides"
            [value]="totalEmpty() + ' unités'"
            [subtext]="returnableCount() + ' produits consignés'"
            icon="sync_alt"
          />
          <app-stat-card
            label="Alertes stock"
            [value]="String(lowStockCount())"
            [subtext]="outOfStockCount() + ' en rupture totale'"
            icon="warning_amber"
            [valueClass]="lowStockCount() > 0 ? 'text-[#DC2626] dark:text-[#F87171]' : 'text-[#16A34A] dark:text-[#4ADE80]'"
          />
          @if (auth.can('view_costs_profits')) {
            <app-stat-card
              label="Valeur stock plein"
              [value]="fcfa(stockValue())"
              subtext="Coût d'achat pondéré"
              icon="payments"
              valueClass="text-[#0B5FFF] dark:text-[#60A5FA]"
            />
          }
        </div>
      }

      <!-- View Switch Tabs -->
      <div class="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
        <button
          type="button"
          (click)="tab.set('levels')"
          class="px-3.5 py-1.5 rounded-lg text-xs font-semibold min-h-[36px]"
          [class]="tab() === 'levels' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'"
        >
          Niveaux actuels ({{ filteredProducts().length }})
        </button>
        <button
          type="button"
          (click)="tab.set('movements')"
          class="px-3.5 py-1.5 rounded-lg text-xs font-semibold min-h-[36px]"
          [class]="tab() === 'movements' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'"
        >
          Journal des mouvements ({{ filteredMovements().length }})
        </button>
      </div>

      @if (loading()) {
        <app-skeleton-loader mode="list" [count]="6" />
      } @else if (errorMsg()) {
        <app-error-state [message]="errorMsg()" (retry)="loadStock()" />
      } @else if (products().length === 0) {
        <app-empty-state
          icon="inventory_2"
          title="Aucun produit en stock"
          description="Ajoutez d'abord vos bouteilles de gaz, packs d'eau ou accessoires dans le catalogue produits."
          actionLabel="Gérer les produits"
          (action)="goToProducts()"
        />
      } @else if (tab() === 'levels') {
        <!-- Filter Bar for Stock Levels -->
        <div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <div class="sm:col-span-6 relative">
            <mat-icon class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 !text-[18px] !w-[18px] !h-[18px]">search</mat-icon>
            <input
              id="stock-search-input"
              type="text"
              [formControl]="searchCtrl"
              aria-label="Rechercher un produit en stock"
              placeholder="Rechercher produit, marque ou format..."
              class="w-full pl-9 pr-3 py-2.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
            />
          </div>
          <div class="sm:col-span-3">
            <label for="stock-category-select" class="sr-only">Catégorie</label>
            <select
              id="stock-category-select"
              [formControl]="categoryFilterCtrl"
              class="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
            >
              <option value="all">Toutes catégories</option>
              <option value="gas">Gaz</option>
              <option value="water">Eau</option>
              <option value="accessory">Accessoires</option>
            </select>
          </div>
          <div class="sm:col-span-3">
            <label for="stock-alert-select" class="sr-only">État du stock</label>
            <select
              id="stock-alert-select"
              [formControl]="alertFilterCtrl"
              class="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
            >
              <option value="all">Tous niveaux</option>
              <option value="low">Alertes / Ruptures</option>
              <option value="ok">Stock suffisant</option>
            </select>
          </div>
        </div>

        @if (filteredProducts().length === 0) {
          <app-empty-state
            icon="filter_alt_off"
            title="Aucun produit correspondant"
            description="Modifiez vos filtres pour afficher les produits du dépôt."
          />
        } @else {
          <!-- Stock Product Grid -->
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            @for (p of filteredProducts(); track p.id) {
              <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3">
                <div class="flex items-start justify-between gap-3">
                  <div class="flex items-start gap-3 min-w-0">
                    <app-product-pictogram [category]="p.category" />
                    <div class="min-w-0">
                      <div class="text-sm font-semibold text-slate-900 dark:text-slate-100">{{ p.name }}</div>
                      <div class="text-xs text-slate-500">
                        {{ p.brand }} · {{ p.size }} · Prix {{ fcfa(p.sale_price) }}
                      </div>
                    </div>
                  </div>
                  @if (p.qty_full === 0) {
                    <app-status-badge label="Rupture" tone="danger" />
                  } @else if (p.qty_full <= p.low_stock_threshold) {
                    <app-status-badge label="Stock faible" tone="warning" />
                  } @else {
                    <app-status-badge label="Disponible" tone="success" />
                  }
                </div>

                <div class="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-center">
                  <div class="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2">
                    <div class="text-[11px] text-slate-500">Pleines</div>
                    <div class="text-base font-mono font-bold tabular-nums">{{ p.qty_full }}</div>
                  </div>
                  <div class="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2">
                    <div class="text-[11px] text-slate-500">Vides</div>
                    <div class="text-base font-mono font-bold tabular-nums">{{ p.is_returnable ? p.qty_empty : '—' }}</div>
                  </div>
                  <div class="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2">
                    <div class="text-[11px] text-slate-500">Seuil alerte</div>
                    <div class="text-base font-mono font-semibold tabular-nums">{{ p.low_stock_threshold }}</div>
                  </div>
                </div>

                @if (auth.can('adjust_stock')) {
                  <button
                    type="button"
                    (click)="openAdjust(p)"
                    class="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 py-2 min-h-[42px] text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">tune</mat-icon>
                    <span>Ajuster / Déclarer une perte</span>
                  </button>
                }
              </div>
            }
          </div>
        }
      } @else {
        <!-- Filters for Stock Movements Ledger -->
        <div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <div class="sm:col-span-4">
            <label for="mov-product-select" class="sr-only">Produit</label>
            <select
              id="mov-product-select"
              [formControl]="movementProductCtrl"
              class="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
            >
              <option value="">Tous les produits</option>
              @for (p of products(); track p.id) {
                <option [value]="p.id">{{ p.name }}</option>
              }
            </select>
          </div>
          <div class="sm:col-span-4">
            <label for="mov-type-select" class="sr-only">Type de mouvement</label>
            <select
              id="mov-type-select"
              [formControl]="movementTypeCtrl"
              class="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
            >
              <option value="">Tous types de mouvement</option>
              <option value="sale_out">Sortie vente</option>
              <option value="empty_in">Retour vide</option>
              <option value="empty_out">Sortie vide</option>
              <option value="cancel_reversal">Annulation vente</option>
              <option value="purchase_in">Entrée appro.</option>
              <option value="restock_send">Envoi fournisseur</option>
              <option value="adjustment">Ajustement inventaire</option>
              <option value="loss">Perte / Casse</option>
            </select>
          </div>
          <div class="sm:col-span-4">
            <label for="mov-state-select" class="sr-only">État plein ou vide</label>
            <select
              id="mov-state-select"
              [formControl]="movementStateCtrl"
              class="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
            >
              <option value="">Pleins & Vides</option>
              <option value="full">Pleins uniquement</option>
              <option value="empty">Vides uniquement</option>
            </select>
          </div>
        </div>

        @if (filteredMovements().length === 0) {
          <app-empty-state
            icon="history"
            title="Aucun mouvement enregistré"
            description="Les entrées, sorties de vente, retours vides et ajustements s'affichent ici."
          />
        } @else {
          <!-- Mobile Movements Cards -->
          <div class="sm:hidden space-y-2.5">
            @for (m of filteredMovements(); track m.id) {
              <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-1.5">
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0">
                    <div class="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">{{ m.product_name }}</div>
                    <div class="text-xs text-slate-500">
                      {{ movementLabel(m.type) }} ({{ m.state === 'full' ? 'Plein' : 'Vide' }})
                    </div>
                  </div>
                  <span class="font-mono font-bold text-sm tabular-nums shrink-0" [class]="m.quantity >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'">
                    {{ m.quantity > 0 ? '+' + m.quantity : m.quantity }}
                  </span>
                </div>
                <div class="text-xs text-slate-600 dark:text-slate-300">{{ m.reason }}</div>
                <div class="flex items-center justify-between text-[11px] text-slate-400">
                  <span class="truncate">{{ m.performed_by }}</span>
                  <span class="font-mono shrink-0">{{ formatDateTime(m.date) }}</span>
                </div>
              </div>
            }
          </div>

          <!-- Movements Ledger (Tablets & Desktop >=640px) -->
          <div class="hidden sm:block rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto touch-scroll">
            <table class="w-full text-left border-collapse text-sm">
              <thead>
                <tr class="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 bg-slate-50/70 dark:bg-slate-800/40">
                  <th class="py-3 px-4">Date</th>
                  <th class="py-3 px-4">Produit</th>
                  <th class="py-3 px-4">Type</th>
                  <th class="py-3 px-4 text-right">Variation</th>
                  <th class="py-3 px-4">Motif & auteur</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
                @for (m of filteredMovements(); track m.id) {
                  <tr>
                    <td class="py-2.5 px-4 text-xs font-mono text-slate-500 whitespace-nowrap">{{ formatDateTime(m.date) }}</td>
                    <td class="py-2.5 px-4 font-medium">{{ m.product_name }}</td>
                    <td class="py-2.5 px-4 text-xs">
                      {{ movementLabel(m.type) }} ({{ m.state === 'full' ? 'Plein' : 'Vide' }})
                    </td>
                    <td class="py-2.5 px-4 text-right font-mono font-bold tabular-nums" [class]="m.quantity >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'">
                      {{ m.quantity > 0 ? '+' + m.quantity : m.quantity }}
                    </td>
                    <td class="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                      {{ m.reason }} · <span class="text-slate-400">{{ m.performed_by }}</span>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      }

      <!-- Adjust Stock Modal -->
      @if (adjustTarget()) {
        <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Fermer l'ajustement de stock"
            (click)="adjustTarget.set(null)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <form
            [formGroup]="adjustForm"
            (ngSubmit)="submitAdjust()"
            class="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
          >
            <h3 class="text-base font-bold">Ajustement : {{ adjustTarget()!.name }}</h3>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label for="adj-state-select" class="block text-xs font-medium mb-1">État</label>
                <select id="adj-state-select" formControlName="state" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 min-h-[44px] text-sm">
                  <option value="full">Pleines (actuel : {{ adjustTarget()!.qty_full }})</option>
                  @if (adjustTarget()!.is_returnable) {
                    <option value="empty">Vides (actuel : {{ adjustTarget()!.qty_empty }})</option>
                  }
                </select>
              </div>
              <div>
                <label for="adj-type-select" class="block text-xs font-medium mb-1">Nature</label>
                <select id="adj-type-select" formControlName="type" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 min-h-[44px] text-sm">
                  <option value="adjustment">Correction inventaire</option>
                  <option value="loss">Perte / Fuite / Casse</option>
                </select>
              </div>
            </div>
            <div>
              <label for="adj-delta-input" class="block text-xs font-medium mb-1">Variation (+ pour ajout, − pour retrait)</label>
              <input id="adj-delta-input" type="number" formControlName="delta" class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 min-h-[44px] text-sm font-mono" />
              <div class="mt-1.5 text-xs flex items-center justify-between">
                <span class="text-slate-500">Nouveau solde prévu :</span>
                <span
                  class="font-mono font-bold"
                  [class]="adjustProjectedQty() < 0 ? 'text-[#DC2626]' : 'text-[#0B5FFF]'"
                >
                  {{ adjustProjectedQty() }} unité(s)
                </span>
              </div>
              @if (adjustProjectedQty() < 0) {
                <p class="text-xs text-[#DC2626] font-medium mt-1">
                  Impossible : le stock ne peut jamais être négatif.
                </p>
              }
            </div>
            <div>
              <label for="adj-reason-input" class="block text-xs font-medium mb-1">Motif obligatoire *</label>
              <input id="adj-reason-input" type="text" formControlName="reason" placeholder="Ex. bouteille percée, erreur comptage..." class="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 min-h-[44px] text-sm" />
            </div>
            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="adjustTarget.set(null)" class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm">Annuler</button>
              <button
                type="submit"
                [disabled]="saving() || adjustForm.invalid || adjustProjectedQty() < 0 || adjustDeltaSignal() === 0"
                class="rounded-xl bg-[#0B5FFF] text-white font-semibold px-4 py-2.5 min-h-[44px] text-sm disabled:opacity-50"
              >
                {{ saving() ? 'Validation...' : 'Enregistrer' }}
              </button>
            </div>
          </form>
        </div>
      }

      <!-- Guided Inventory Modal -->
      @if (inventoryOpen()) {
        <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Fermer l'inventaire guidé"
            (click)="inventoryOpen.set(false)"
            class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-default"
          ></button>
          <div class="relative z-10 w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 max-h-[88vh] overflow-y-auto">
            <div class="flex items-center justify-between">
              <div>
                <h3 class="text-base font-bold">Inventaire physique guidé</h3>
                <p class="text-xs text-slate-500">Saisissez les quantités réellement comptées dans le dépôt.</p>
              </div>
              <button type="button" (click)="inventoryOpen.set(false)" aria-label="Fermer" class="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <mat-icon>close</mat-icon>
              </button>
            </div>

            <div class="divide-y divide-slate-100 dark:divide-slate-800">
              @for (row of inventoryRows(); track row.product_id) {
                <div class="py-3 grid grid-cols-12 gap-2 items-center">
                  <div class="col-span-6 text-xs font-semibold">{{ row.name }}</div>
                  <div class="col-span-3">
                    <label [for]="'inv-full-' + $index" class="block text-[10px] text-slate-500">Pleines (théorique {{ row.expected_full }})</label>
                    <input
                      [id]="'inv-full-' + $index"
                      type="number"
                      min="0"
                      [value]="row.counted_full"
                      (input)="updateInvCount(row.product_id, 'full', $any($event.target).value)"
                      class="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-sm font-mono bg-transparent"
                    />
                  </div>
                  <div class="col-span-3">
                    @if (row.is_returnable) {
                      <label [for]="'inv-empty-' + $index" class="block text-[10px] text-slate-500">Vides (théorique {{ row.expected_empty }})</label>
                      <input
                        [id]="'inv-empty-' + $index"
                        type="number"
                        min="0"
                        [value]="row.counted_empty"
                        (input)="updateInvCount(row.product_id, 'empty', $any($event.target).value)"
                        class="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-sm font-mono bg-transparent"
                      />
                    } @else {
                      <span class="text-xs text-slate-400">Non consigné</span>
                    }
                  </div>
                </div>
              }
            </div>

            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="inventoryOpen.set(false)" class="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 min-h-[44px] text-sm">Annuler</button>
              <button type="button" [disabled]="saving()" (click)="submitInventory()" class="rounded-xl bg-[#16A34A] text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm">
                {{ saving() ? 'Validation...' : 'Valider l’inventaire' }}
              </button>
            </div>
          </div>
        </div>
      }
    </div>
  `,
})
export class StockPage implements OnInit {
  private readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  private readonly offline = inject(OfflineService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  protected readonly String = String;

  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly saving = signal(false);
  readonly tab = signal<'levels' | 'movements'>('levels');
  readonly products = signal<Product[]>([]);
  readonly movements = signal<StockMovement[]>([]);
  readonly adjustTarget = signal<Product | null>(null);
  readonly inventoryOpen = signal(false);
  readonly inventoryRows = signal<
    {
      product_id: string;
      name: string;
      is_returnable: boolean;
      expected_full: number;
      expected_empty: number;
      counted_full: number;
      counted_empty: number;
    }[]
  >([]);

  readonly searchCtrl = new FormControl('', {nonNullable: true});
  readonly categoryFilterCtrl = new FormControl<'all' | ProductCategory>('all', {nonNullable: true});
  readonly alertFilterCtrl = new FormControl<'all' | 'low' | 'ok'>('all', {nonNullable: true});
  readonly movementProductCtrl = new FormControl('', {nonNullable: true});
  readonly movementTypeCtrl = new FormControl<'' | StockMovementType>('', {nonNullable: true});
  readonly movementStateCtrl = new FormControl<'' | 'full' | 'empty'>('', {nonNullable: true});

  readonly searchQuery = signal('');
  readonly categoryFilter = signal<'all' | ProductCategory>('all');
  readonly alertFilter = signal<'all' | 'low' | 'ok'>('all');
  readonly movementProduct = signal('');
  readonly movementType = signal<'' | StockMovementType>('');
  readonly movementState = signal<'' | 'full' | 'empty'>('');

  readonly adjustForm = new FormGroup({
    state: new FormControl<'full' | 'empty'>('full', {nonNullable: true}),
    type: new FormControl<'adjustment' | 'loss'>('adjustment', {nonNullable: true}),
    delta: new FormControl(-1, {nonNullable: true, validators: [Validators.required]}),
    reason: new FormControl('', {nonNullable: true, validators: [Validators.required, Validators.minLength(3)]}),
  });

  readonly adjustStateSignal = signal<'full' | 'empty'>('full');
  readonly adjustDeltaSignal = signal(-1);

  readonly totalFull = computed(() =>
    this.products().reduce((acc, p) => acc + p.qty_full, 0),
  );
  readonly totalEmpty = computed(() =>
    this.products().reduce((acc, p) => acc + (p.is_returnable ? p.qty_empty : 0), 0),
  );
  readonly returnableCount = computed(() =>
    this.products().filter((p) => p.is_returnable).length,
  );
  readonly lowStockCount = computed(() =>
    this.products().filter((p) => p.qty_full <= p.low_stock_threshold).length,
  );
  readonly outOfStockCount = computed(() =>
    this.products().filter((p) => p.qty_full === 0).length,
  );
  readonly stockValue = computed(() =>
    this.products().reduce((acc, p) => acc + p.qty_full * p.cost_price, 0),
  );

  readonly filteredProducts = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const cat = this.categoryFilter();
    const alert = this.alertFilter();
    return this.products().filter((p) => {
      if (cat !== 'all' && p.category !== cat) return false;
      if (alert === 'low' && p.qty_full > p.low_stock_threshold) return false;
      if (alert === 'ok' && p.qty_full <= p.low_stock_threshold) return false;
      if (q) {
        const hay = `${p.name} ${p.brand} ${p.size}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  readonly filteredMovements = computed(() => {
    const prodId = this.movementProduct();
    const type = this.movementType();
    const state = this.movementState();
    return this.movements().filter((m) => {
      if (prodId && m.product_id !== prodId) return false;
      if (type && m.type !== type) return false;
      if (state && m.state !== state) return false;
      return true;
    });
  });

  readonly adjustProjectedQty = computed(() => {
    const target = this.adjustTarget();
    if (!target) return 0;
    const base = this.adjustStateSignal() === 'full' ? target.qty_full : target.qty_empty;
    return base + this.adjustDeltaSignal();
  });

  constructor() {
    this.searchCtrl.valueChanges.subscribe((v) => this.searchQuery.set(v));
    this.categoryFilterCtrl.valueChanges.subscribe((v) => this.categoryFilter.set(v));
    this.alertFilterCtrl.valueChanges.subscribe((v) => this.alertFilter.set(v));
    this.movementProductCtrl.valueChanges.subscribe((v) => this.movementProduct.set(v));
    this.movementTypeCtrl.valueChanges.subscribe((v) => this.movementType.set(v));
    this.movementStateCtrl.valueChanges.subscribe((v) => this.movementState.set(v));
    this.adjustForm.controls.state.valueChanges.subscribe((v) => this.adjustStateSignal.set(v));
    this.adjustForm.controls.delta.valueChanges.subscribe((v) =>
      this.adjustDeltaSignal.set(Math.round(Number(v) || 0)),
    );
  }

  ngOnInit(): void {
    void this.loadStock();
  }

  goToProducts(): void {
    void this.router.navigateByUrl('/products');
  }

  async loadStock(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const [prodRes, movRes] = await Promise.all([
        this.api.get<{items: Product[]}>('/products'),
        this.api.get<{items: StockMovement[]}>('/stock/movements?limit=120'),
      ]);
      this.products.set(prodRes.items);
      this.movements.set(movRes.items);
      this.offline.cacheProducts(prodRes.items);
    } catch (err) {
      const cached = this.offline.getCachedProducts();
      if (cached.length > 0) {
        this.products.set(cached);
        this.toast.warning('Stock consulté hors ligne', 'Dernières données en cache affichées.');
      } else {
        this.errorMsg.set(
          err instanceof AppApiError ? err.message : 'Erreur lors du chargement du stock.',
        );
      }
    } finally {
      this.loading.set(false);
    }
  }

  openAdjust(p: Product): void {
    this.adjustTarget.set(p);
    this.adjustStateSignal.set('full');
    this.adjustDeltaSignal.set(-1);
    this.adjustForm.reset({state: 'full', type: 'adjustment', delta: -1, reason: ''});
  }

  async submitAdjust(): Promise<void> {
    const prod = this.adjustTarget();
    if (!prod || this.adjustForm.invalid || this.adjustProjectedQty() < 0 || this.adjustDeltaSignal() === 0) {
      return;
    }
    this.saving.set(true);
    try {
      await this.api.post('/stock/adjust', {
        product_id: prod.id,
        ...this.adjustForm.getRawValue(),
      });
      this.toast.success('Stock mis à jour');
      this.adjustTarget.set(null);
      void this.loadStock();
    } catch (err) {
      this.toast.error('Ajustement refusé', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.saving.set(false);
    }
  }

  startInventory(): void {
    this.inventoryRows.set(
      this.products().map((p) => ({
        product_id: p.id,
        name: p.name,
        is_returnable: p.is_returnable,
        expected_full: p.qty_full,
        expected_empty: p.qty_empty,
        counted_full: p.qty_full,
        counted_empty: p.qty_empty,
      })),
    );
    this.inventoryOpen.set(true);
  }

  updateInvCount(productId: string, field: 'full' | 'empty', rawVal: string): void {
    const val = Math.max(0, Math.round(Number(rawVal) || 0));
    this.inventoryRows.update((rows) =>
      rows.map((r) =>
        r.product_id === productId
          ? {
              ...r,
              counted_full: field === 'full' ? val : r.counted_full,
              counted_empty: field === 'empty' ? val : r.counted_empty,
            }
          : r,
      ),
    );
  }

  async submitInventory(): Promise<void> {
    this.saving.set(true);
    try {
      const res = await this.api.post<{adjusted_count: number}>('/stock/inventory', {
        counts: this.inventoryRows().map((r) => ({
          product_id: r.product_id,
          counted_full: r.counted_full,
          counted_empty: r.counted_empty,
        })),
      });
      this.toast.success('Inventaire validé', `${res.adjusted_count} écart(s) régularisé(s).`);
      this.inventoryOpen.set(false);
      void this.loadStock();
    } catch (err) {
      this.toast.error('Erreur inventaire', err instanceof Error ? err.message : 'Erreur');
    } finally {
      this.saving.set(false);
    }
  }

  movementLabel(type: StockMovement['type']): string {
    switch (type) {
      case 'purchase_in':
        return 'Entrée appro.';
      case 'sale_out':
        return 'Sortie vente';
      case 'empty_in':
        return 'Retour vide';
      case 'empty_out':
        return 'Sortie vide';
      case 'adjustment':
        return 'Ajustement';
      case 'loss':
        return 'Perte / Casse';
      case 'cancel_reversal':
        return 'Annulation vente';
      case 'restock_send':
        return 'Envoi fournisseur';
    }
  }

  fcfa(v: number): string {
    return formatFCFA(v);
  }

  formatDateTime(iso: string): string {
    return formatDateTimeCI(iso);
  }
}
